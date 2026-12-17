const crypto = require("crypto");

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const STATE_KEY = "__sekOracleRealtimeState";
const TICKETS_KEY = "__sekOracleWsTickets";
const HISTORY_TTL_MS = 120_000;
const HISTORY_MAX_LEN = 80;
const MAX_FRAME_BYTES = 64 * 1024;

function getRealtimeState() {
  const g = globalThis;
  if (!g[STATE_KEY]) {
    g[STATE_KEY] = {
      bootId: `boot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      nextSeq: 1,
      history: [],
      listeners: new Set(),
    };
  }
  return g[STATE_KEY];
}

function getTicketsMap() {
  const g = globalThis;
  if (!g[TICKETS_KEY]) {
    g[TICKETS_KEY] = new Map();
  }
  return g[TICKETS_KEY];
}

function consumeWsTicket(ticket) {
  if (!ticket || typeof ticket !== "string") return null;
  const map = getTicketsMap();
  const now = Date.now();
  for (const [k, v] of map.entries()) {
    if (!v || v.expiresAt < now) map.delete(k);
  }
  const entry = map.get(ticket);
  if (!entry || entry.expiresAt < now) return null;
  map.delete(ticket);
  return entry;
}

function getEventsSince(sinceSeq = 0, sinceTs = 0, clientBootId = "") {
  const state = getRealtimeState();
  const now = Date.now();
  const cutoff = now - HISTORY_TTL_MS;
  while (state.history.length > 0 && state.history[0].ts < cutoff) {
    state.history.shift();
  }
  const latestSeq = state.nextSeq - 1;

  if (clientBootId && clientBootId !== state.bootId) {
    const bootCutoff = now - 30_000;
    return {
      events: state.history.filter((e) => e.ts >= bootCutoff),
      latestSeq,
      bootId: state.bootId,
      serverTs: now,
    };
  }

  if (sinceSeq > 0) {
    if (sinceSeq > latestSeq) {
      const tsCut = sinceTs > 0 ? sinceTs : now - 15_000;
      return {
        events: state.history.filter((e) => e.ts > tsCut),
        latestSeq,
        bootId: state.bootId,
        serverTs: now,
      };
    }
    return {
      events: state.history.filter((e) => (e.seq || 0) > sinceSeq),
      latestSeq,
      bootId: state.bootId,
      serverTs: now,
    };
  }

  if (sinceTs > 0) {
    return {
      events: state.history.filter((e) => e.ts > sinceTs),
      latestSeq,
      bootId: state.bootId,
      serverTs: now,
    };
  }

  return { events: [], latestSeq, bootId: state.bootId, serverTs: now };
}

function publishFromSocket(event) {
  const state = getRealtimeState();
  const seq = state.nextSeq++;
  const stamped = { ...event, seq };
  const cutoff = Date.now() - HISTORY_TTL_MS;
  while (state.history.length > 0 && state.history[0].ts < cutoff) {
    state.history.shift();
  }
  state.history.push(stamped);
  if (state.history.length > HISTORY_MAX_LEN) {
    state.history.splice(0, state.history.length - HISTORY_MAX_LEN);
  }
  for (const listener of Array.from(state.listeners)) {
    try {
      listener(stamped);
    } catch {
      state.listeners.delete(listener);
    }
  }
}

function encodeFrame(opcode, payloadBuf) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(String(payloadBuf || ""), "utf8");
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendJson(socket, obj) {
  if (!socket || socket.destroyed || !socket.writable) return false;
  if (socket.writableLength > 512 * 1024) return false;
  try {
    socket.write(encodeFrame(0x1, Buffer.from(JSON.stringify(obj), "utf8")));
    return true;
  } catch {
    return false;
  }
}

function handleRealtimeUpgrade(req, socket, parsedUrl, head) {
  if (String(req.headers.upgrade || "").toLowerCase() !== "websocket") {
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }

  const wsKey = req.headers["sec-websocket-key"];
  if (!wsKey || typeof wsKey !== "string") {
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }

  const query = parsedUrl.query || {};
  const ticketEntry = consumeWsTicket(String(query.ticket || ""));
  if (!ticketEntry || !ticketEntry.email) {
    socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }

  const acceptKey = crypto.createHash("sha1").update(wsKey + WS_GUID).digest("base64");
  socket.setNoDelay(true);
  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${acceptKey}`,
      "",
      "",
    ].join("\r\n")
  );

  const state = getRealtimeState();
  const sinceSeq = Number(query.since || "0") || 0;
  const sinceTs = Number(query.sinceTs || "0") || 0;
  const clientBootId = String(query.bootId || "");

  let cleaned = false;
  let pingTimer = null;
  let buffer = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
  let fragChunks = [];

  const listener = (ev) => {
    if (!sendJson(socket, { type: "event", event: ev })) {
      cleanup();
    }
  };

  function cleanup() {
    if (cleaned) return;
    cleaned = true;
    state.listeners.delete(listener);
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    try {
      if (!socket.destroyed) socket.destroy();
    } catch {}
  }

  state.listeners.add(listener);

  const initial = getEventsSince(sinceSeq, sinceTs, clientBootId);
  sendJson(socket, {
    type: "ready",
    seq: initial.latestSeq,
    bootId: initial.bootId,
    ts: initial.serverTs,
  });
  for (const ev of initial.events) {
    sendJson(socket, { type: "event", event: ev });
  }

  pingTimer = setInterval(() => {
    if (cleaned || socket.destroyed || !socket.writable) {
      cleanup();
      return;
    }
    try {
      socket.write(encodeFrame(0x9, Buffer.alloc(0)));
    } catch {
      cleanup();
    }
  }, 25_000);

  function handleClientMessage(text) {
    try {
      const msg = JSON.parse(text);
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "ping") {
        sendJson(socket, { type: "pong", ts: Date.now() });
        return;
      }
      if (msg.type !== "publish" || !msg.event || typeof msg.event !== "object") return;
      const ev = msg.event;
      const now = Date.now();
      if (ev.kind === "internal_nudge") {
        const channelId = String(ev.channelId || "").trim();
        if (!channelId) return;
        publishFromSocket({
          kind: "internal_nudge",
          channelId,
          senderEmail: ticketEntry.email,
          senderName: String(ev.senderName || ticketEntry.email.split("@")[0]).trim(),
          ts: now,
        });
      } else if (ev.kind === "internal_typing") {
        const channelId = String(ev.channelId || "").trim();
        if (!channelId) return;
        publishFromSocket({
          kind: "internal_typing",
          channelId,
          senderEmail: ticketEntry.email,
          senderName: String(ev.senderName || ticketEntry.email.split("@")[0]).trim(),
          typing: Boolean(ev.typing),
          ts: now,
        });
      } else if (ev.kind === "typing") {
        const rawState = String(ev.state || "composing").toLowerCase();
        const allowed = new Set(["composing", "recording", "available", "paused", "unavailable"]);
        const safeState = allowed.has(rawState) ? rawState : "composing";
        const phone = ev.phone ? String(ev.phone).replace(/[^0-9]/g, "") : undefined;
        const lid = ev.lid ? String(ev.lid).replace(/[^0-9]/g, "") : undefined;
        const caseId = ev.caseId ? String(ev.caseId).trim() : undefined;
        if (!phone && !lid && !caseId) return;
        publishFromSocket({
          kind: "typing",
          ...(phone ? { phone } : {}),
          ...(lid ? { lid } : {}),
          ...(caseId ? { caseId } : {}),
          state: safeState,
          role: ev.role === "cliente" ? "cliente" : "agente",
          ts: now,
        });
      }
    } catch {}
  }

  socket.on("data", (chunk) => {
    if (cleaned) return;
    buffer = Buffer.concat([buffer, chunk]);
    if (buffer.length > MAX_FRAME_BYTES * 2) {
      cleanup();
      return;
    }

    while (buffer.length >= 2) {
      const b0 = buffer[0];
      const b1 = buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buffer.length < 4) break;
        payloadLen = buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buffer.length < 10) break;
        const bigLen = buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_FRAME_BYTES)) {
          cleanup();
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_FRAME_BYTES) {
        cleanup();
        return;
      }

      const totalNeeded = offset + (masked ? 4 : 0) + payloadLen;
      if (buffer.length < totalNeeded) break;

      let maskKey = null;
      if (masked) {
        maskKey = buffer.subarray(offset, offset + 4);
        offset += 4;
      }

      const rawPayload = Buffer.from(buffer.subarray(offset, offset + payloadLen));
      buffer = buffer.subarray(offset + payloadLen);

      if (masked && maskKey) {
        for (let i = 0; i < rawPayload.length; i++) {
          rawPayload[i] ^= maskKey[i & 3];
        }
      }

      if (opcode === 0x8) {
        try {
          socket.write(encodeFrame(0x8, Buffer.alloc(0)));
        } catch {}
        cleanup();
        return;
      }
      if (opcode === 0x9) {
        try {
          socket.write(encodeFrame(0xA, rawPayload));
        } catch {}
        continue;
      }
      if (opcode === 0xA) continue;

      if (opcode === 0x1 || opcode === 0x0) {
        fragChunks.push(rawPayload);
        if (fin) {
          const fullText = Buffer.concat(fragChunks).toString("utf8");
          fragChunks = [];
          handleClientMessage(fullText);
        }
      }
    }
  });

  socket.on("error", cleanup);
  socket.on("close", cleanup);
  socket.on("end", cleanup);
}

module.exports = {
  handleRealtimeUpgrade,
};
