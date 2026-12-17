import * as XLSX from "xlsx";

const HTML_ENTITY_MAP: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: "\"",
  apos: "'",
  "#39": "'",
  aacute: "á",
  eacute: "é",
  iacute: "í",
  oacute: "ó",
  uacute: "ú",
  ntilde: "ñ",
  uuml: "ü",
  Aacute: "Á",
  Eacute: "É",
  Iacute: "Í",
  Oacute: "Ó",
  Uacute: "Ú",
  Ntilde: "Ñ",
  Uuml: "Ü",
  iquest: "¿",
  iexcl: "¡",
  ndash: "–",
  mdash: "—",
  laquo: "«",
  raquo: "»",
};

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&([a-zA-Z0-9#]+);/g, (m, key) => HTML_ENTITY_MAP[key] ?? m);
}

function extractTextFromHtmlOrXml(raw: string): string {
  // Handle MHTML Word exports by taking the main HTML part if present
  let body = raw;
  const htmlStart = raw.search(/<!doctype\s+html|<html[\s>]/i);
  if (htmlStart > 0 && /MIME-Version:/i.test(raw.slice(0, Math.min(raw.length, 600)))) {
    body = raw.slice(htmlStart);
    // Decode quoted-printable soft line breaks and hex escapes if present
    if (/Content-Transfer-Encoding:\s*quoted-printable/i.test(raw.slice(0, htmlStart))) {
      body = body
        .replace(/=\r?\n/g, "")
        .replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
    }
  }

  return decodeHtmlEntities(
    body
      .replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(style|script|head|xml|title)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|tr|h[1-6]|section|article|blockquote)>/gi, "\n")
      .replace(/<\/(td|th)>/gi, " | ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractTextFromRtf(rtf: string): string {
  const skipGroups = new Set([
    "fonttbl",
    "colortbl",
    "stylesheet",
    "info",
    "pict",
    "object",
    "header",
    "footer",
    "headerl",
    "headerr",
    "headerf",
    "footerl",
    "footerr",
    "footerf",
    "footnote",
    "listtable",
    "listoverridetable",
    "revtbl",
    "rsidtbl",
    "pgdsctbl",
    "xmlnstbl",
    "themedata",
    "colorschememapping",
    "latentstyles",
    "datastore",
  ]);

  let out = "";
  let depth = 0;
  let skipDepth: number | null = null;
  let ucSkip = 1;
  const ucStack: number[] = [];

  for (let i = 0; i < rtf.length; i++) {
    const ch = rtf[i];
    if (ch === "{") {
      depth++;
      ucStack.push(ucSkip);
      if (skipDepth === null) {
        const ahead = rtf.slice(i + 1, i + 40);
        if (ahead.startsWith("\\*")) {
          skipDepth = depth;
        } else {
          const m = ahead.match(/^\\([a-z]+)/i);
          if (m && skipGroups.has(m[1].toLowerCase())) {
            skipDepth = depth;
          }
        }
      }
      continue;
    }
    if (ch === "}") {
      if (skipDepth === depth) skipDepth = null;
      depth = Math.max(0, depth - 1);
      ucSkip = ucStack.pop() ?? 1;
      continue;
    }
    if (skipDepth !== null) continue;
    if (ch === "\r" || ch === "\n") continue;

    if (ch === "\\") {
      const next = rtf[i + 1];
      if (!next) break;
      if (next === "\\" || next === "{" || next === "}") {
        out += next;
        i++;
        continue;
      }
      if (next === "~") {
        out += " ";
        i++;
        continue;
      }
      if (next === "-" || next === "_") {
        if (next === "_") out += "-";
        i++;
        continue;
      }
      if (next === "'") {
        const hex = rtf.slice(i + 2, i + 4);
        if (/^[0-9a-f]{2}$/i.test(hex)) {
          out += Buffer.from([parseInt(hex, 16)]).toString("latin1");
          i += 3;
          continue;
        }
      }
      const ctrlMatch = rtf.slice(i + 1).match(/^([a-z]+)(-?\d+)? ?/i);
      if (ctrlMatch) {
        const word = ctrlMatch[1].toLowerCase();
        const param = ctrlMatch[2] ? parseInt(ctrlMatch[2], 10) : null;
        i += ctrlMatch[0].length;
        if (word === "uc" && param !== null) {
          ucSkip = Math.max(0, param);
        } else if (word === "u" && param !== null) {
          const code = param < 0 ? param + 65536 : param;
          out += String.fromCharCode(code);
          // Skip fallback characters
          let skipped = 0;
          while (skipped < ucSkip && i + 1 < rtf.length && rtf[i + 1] !== "\\" && rtf[i + 1] !== "{" && rtf[i + 1] !== "}") {
            i++;
            skipped++;
          }
        } else if (word === "par" || word === "line") {
          out += "\n";
        } else if (word === "tab" || word === "cell") {
          out += " ";
        } else if (word === "row") {
          out += "\n";
        }
        continue;
      }
    }

    out += ch;
  }

  return out
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function cleanBinaryExtractedText(raw: string): string {
  return raw
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\uFFFD]/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0007]/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractReadableRuns(buf: Buffer): string {
  // Check whether buffer is predominantly UTF-16LE (alternating high zero bytes on ASCII text)
  let zeroHighCount = 0;
  const sampleLen = Math.min(buf.length, 4096);
  for (let i = 1; i < sampleLen; i += 2) {
    if (buf[i] === 0 && buf[i - 1] >= 0x20 && buf[i - 1] <= 0x7e) zeroHighCount++;
  }
  const looksUtf16 = zeroHighCount > sampleLen / 10;

  if (looksUtf16) {
    const raw = buf.toString("utf16le");
    const runs = raw.match(/[\u0020-\u007E\u00A0-\u024F\n\r\t]{6,}/g) || [];
    const cleaned = cleanBinaryExtractedText(runs.join("\n"));
    if (cleaned.length >= 20) return cleaned;
  }

  const latin = buf.toString("latin1");
  const runs = latin.match(/[\x20-\x7E\xA0-\xFF\r\n\t]{8,}/g) || [];
  return cleanBinaryExtractedText(
    runs.filter((r) => !/^(?:Microsoft|Normal\.dotm?|Times New Roman|Calibri|Arial|Cambria|Segoe UI|Hyperlink)$/i.test(r.trim())).join("\n")
  );
}

function extractTextFromOle2Doc(buffer: Buffer): string {
  const cfb = XLSX.CFB.read(buffer, { type: "buffer" });
  const wordEntry = XLSX.CFB.find(cfb, "/WordDocument") || XLSX.CFB.find(cfb, "WordDocument");
  if (!wordEntry || !wordEntry.content) {
    throw new Error("El archivo .doc no contiene un flujo WordDocument válido. Guárdalo como .docx o .pdf.");
  }

  const wordBuf = Buffer.from(wordEntry.content);
  if (wordBuf.length >= 12) {
    const flags = wordBuf.readUInt16LE(10);
    if ((flags & 0x0100) !== 0) {
      throw new Error("El archivo .doc está protegido/cifrado con contraseña. Guárdalo sin contraseña como .docx o .pdf.");
    }
  }

  // Word 97-2003 FIB: fcMin (0x18), fcMac (0x1c) mark text boundaries inside WordDocument for standard docs
  if (wordBuf.length > 0x20) {
    const fcMin = wordBuf.readUInt32LE(0x18);
    const fcMac = wordBuf.readUInt32LE(0x1c);
    if (fcMin >= 0x100 && fcMac > fcMin && fcMac <= wordBuf.length) {
      const slice = wordBuf.subarray(fcMin, fcMac);
      const extracted = extractReadableRuns(slice);
      if (extracted.length >= 20) return extracted;
    }
  }

  const fallback = extractReadableRuns(wordBuf);
  if (fallback.length >= 20) return fallback;

  throw new Error("No se pudo extraer texto legible de este .doc binario. Guárdalo como .docx o .pdf.");
}

export async function extractWordText(buffer: Buffer, fileName: string): Promise<string> {
  if (!buffer || buffer.length === 0) return "";

  const isZip = buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
  if (isZip) {
    const mammoth = (await import("mammoth")).default;
    const result = await mammoth.extractRawText({ buffer });
    return result.value || "";
  }

  const isOle2 =
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0 &&
    buffer[4] === 0xa1 &&
    buffer[5] === 0xb1 &&
    buffer[6] === 0x1a &&
    buffer[7] === 0xe1;
  if (isOle2) {
    return extractTextFromOle2Doc(buffer);
  }

  // Detect UTF-16 BOM
  let textHead: string;
  let fullText: string;
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    fullText = buffer.subarray(2).toString("utf16le");
    textHead = fullText.slice(0, 1200).trimStart();
  } else if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.subarray(2));
    swapped.swap16();
    fullText = swapped.toString("utf16le");
    textHead = fullText.slice(0, 1200).trimStart();
  } else {
    fullText = buffer.toString("utf-8");
    textHead = fullText.slice(0, 1200).trimStart();
  }

  if (textHead.startsWith("{\\rtf")) {
    return extractTextFromRtf(fullText);
  }

  if (/<html[\s>]|<!doctype\s+html|<w:document|<body[\s>]|<p[\s>]|MIME-Version:/i.test(textHead)) {
    return extractTextFromHtmlOrXml(fullText);
  }

  const hasNullBytes = buffer.subarray(0, Math.min(buffer.length, 512)).includes(0);
  if (!hasNullBytes && fullText.trim().length > 0) {
    return fullText.trim();
  }

  if (fileName.toLowerCase().endsWith(".docx")) {
    throw new Error(`El archivo "${fileName}" no tiene estructura .docx válida (ZIP).`);
  }
  throw new Error(`No se pudo leer "${fileName}" como documento de Word válido. Conviértelo a .docx o .pdf.`);
}
