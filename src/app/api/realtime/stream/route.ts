import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { subscribeOracleRealtime, getOracleEventsSince } from "@/lib/oracle-realtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const OPEN_PAD = ": " + " ".repeat(2048) + "\n\n";
const EVENT_PAD = ": " + " ".repeat(1024) + "\n\n";
const PING_PAD = ": " + " ".repeat(512) + "\n\n";

export async function GET(req: NextRequest) {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sinceSeq = Number(req.nextUrl.searchParams.get("since") || "0") || 0;
  const sinceTs = Number(req.nextUrl.searchParams.get("sinceTs") || "0") || 0;
  const clientBootId = req.nextUrl.searchParams.get("bootId") || undefined;

  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
        try {
          controller.close();
        } catch {}
      };

      const { events: missed, latestSeq, bootId, serverTs } = getOracleEventsSince(
        sinceSeq,
        sinceTs,
        clientBootId
      );

      try {
        controller.enqueue(
          encoder.encode(
            `${OPEN_PAD}event: ready\ndata: ${JSON.stringify({ ok: true, seq: latestSeq, bootId, ts: serverTs })}\n\n`
          )
        );
        for (const ev of missed) {
          controller.enqueue(
            encoder.encode(`id: ${ev.seq || 0}\ndata: ${JSON.stringify(ev)}\n\n${EVENT_PAD}`)
          );
        }
      } catch {
        cleanup();
        return;
      }

      unsubscribe = subscribeOracleRealtime((ev) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`id: ${ev.seq || 0}\ndata: ${JSON.stringify(ev)}\n\n${EVENT_PAD}`)
          );
        } catch {
          cleanup();
        }
      });

      pingTimer = setInterval(() => {
        if (closed) return;
        try {
          const { latestSeq: curSeq, bootId: curBootId, serverTs: curTs } = getOracleEventsSince();
          controller.enqueue(
            encoder.encode(
              `event: ping\ndata: ${JSON.stringify({ ts: curTs, seq: curSeq, bootId: curBootId })}\n\n${PING_PAD}`
            )
          );
        } catch {
          cleanup();
        }
      }, 15000);

      req.signal.addEventListener("abort", cleanup, { once: true });
    },
    cancel() {
      closed = true;
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-store, no-transform, must-revalidate",
      "Content-Encoding": "identity",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
