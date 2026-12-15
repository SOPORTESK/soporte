"use client";

import {
  GarantiaRecord,
  CAT_LABELS,
  MOT_LABELS,
  KPI_ESTATUS_LABELS,
} from "./garantias-types";

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const clean = String(text || "—").trim() || "—";
  const paragraphs = clean.split(/\r?\n/);
  const lines: string[] = [];
  for (const p of paragraphs) {
    const words = p.split(/\s+/);
    let current = "";
    for (const w of words) {
      const candidate = current ? `${current} ${w}` : w;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = w;
      }
    }
    if (current) lines.push(current);
  }
  return lines.length > 0 ? lines : ["—"];
}

/**
 * Genera el comprobante oficial de una boleta de garantía como PNG nítido (2x)
 * y lo copia al portapapeles (con descarga de respaldo si el navegador bloquea ClipboardItem).
 */
export async function copyGarantiaComprobantePng(
  record: Partial<GarantiaRecord>,
  fallbackAgentName = "Técnico"
): Promise<{ mode: "clipboard" | "download"; boleta: string }> {
  const boletaStr = String(record.boleta || "—");
  const fechaActual = new Date().toLocaleDateString("es-CR", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const fechaComp = record.fecha_compra
    ? new Date(`${String(record.fecha_compra).slice(0, 10)}T12:00:00`).toLocaleDateString("es-CR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      })
    : "—";

  const hasResolutionRow = Boolean(
    record.dev || record.ticket_rma || record.estatus
  );

  const width = 920;
  const padX = 44;
  const contentWidth = width - padX * 2;
  const probe = document.createElement("canvas").getContext("2d");
  if (!probe) throw new Error("Canvas no disponible en este navegador");

  probe.font = "600 14px 'Plus Jakarta Sans', 'Segoe UI', sans-serif";
  const descLines = wrapCanvasText(probe, record.descripcion || "—", contentWidth - 24);
  const fallaLines = wrapCanvasText(probe, record.falla || "—", contentWidth - 24);

  const boxDescH = Math.max(58, 30 + descLines.length * 22);
  const boxFallaH = Math.max(58, 30 + fallaLines.length * 22);
  const resolutionOffset = hasResolutionRow ? 84 : 0;
  const height = 540 + resolutionOffset + boxDescH + boxFallaH;

  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No se pudo inicializar el lienzo PNG");
  ctx.scale(scale, scale);

  // Fondo blanco limpio
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  // Banda superior corporativa
  ctx.fillStyle = "#D1411E";
  ctx.fillRect(0, 0, width, 6);

  // Cabecera
  let y = 42;
  ctx.fillStyle = "#D1411E";
  ctx.font = "800 24px 'Plus Jakarta Sans', 'Segoe UI', sans-serif";
  ctx.fillText("Garantías · Sekunet", padX, y);

  ctx.fillStyle = "#7A6E62";
  ctx.font = "500 13px 'Plus Jakarta Sans', 'Segoe UI', sans-serif";
  ctx.fillText("Comprobante Oficial de Salida", padX, y + 22);

  ctx.textAlign = "right";
  ctx.fillStyle = "#1A1108";
  ctx.font = "800 19px 'Plus Jakarta Sans', 'Segoe UI', sans-serif";
  ctx.fillText(`Boleta ${boletaStr}`, width - padX, y - 2);

  ctx.fillStyle = "#7A6E62";
  ctx.font = "500 12px 'Plus Jakarta Sans', 'Segoe UI', sans-serif";
  ctx.fillText(fechaActual, width - padX, y + 18);
  ctx.fillText(`Registrado por: ${record.registrado_por || fallbackAgentName}`, width - padX, y + 36);
  ctx.textAlign = "left";

  y += 52;
  ctx.strokeStyle = "#D1411E";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(width - padX, y);
  ctx.stroke();

  const drawSectionTitle = (title: string, topY: number) => {
    ctx.fillStyle = "#D1411E";
    ctx.font = "800 11px 'Plus Jakarta Sans', 'Segoe UI', sans-serif";
    ctx.fillText(title.toUpperCase(), padX, topY);
    ctx.strokeStyle = "#EFECE7";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, topY + 6);
    ctx.lineTo(width - padX, topY + 6);
    ctx.stroke();
    return topY + 24;
  };

  const drawFieldCell = (label: string, val: string, x: number, topY: number, cellW: number) => {
    ctx.fillStyle = "#8C8275";
    ctx.font = "700 10px 'Plus Jakarta Sans', 'Segoe UI', sans-serif";
    ctx.fillText(label.toUpperCase(), x, topY);

    ctx.fillStyle = "#1A1108";
    ctx.font = "600 14px 'Plus Jakarta Sans', 'Segoe UI', sans-serif";
    let txt = String(val || "—");
    while (txt.length > 3 && ctx.measureText(txt).width > cellW - 14) {
      txt = `${txt.slice(0, -2)}…`;
    }
    ctx.fillText(txt, x, topY + 20);

    ctx.strokeStyle = "#E8E5E0";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, topY + 28);
    ctx.lineTo(x + cellW - 14, topY + 28);
    ctx.stroke();
  };

  const col3 = contentWidth / 3;

  // Sección 1: Clasificación
  y += 28;
  y = drawSectionTitle("Clasificación", y);
  drawFieldCell("Tipo de Salida", record.tipo === "salida_definitiva" ? "Salida Definitiva" : "Salida Temporal", padX, y, col3);
  drawFieldCell("Categoría", CAT_LABELS[record.categoria || ""] || record.categoria || "—", padX + col3, y, col3);
  drawFieldCell("Motivo", MOT_LABELS[record.motivo || ""] || record.motivo || "—", padX + col3 * 2, y, col3);

  // Sección 2: Información del Cliente
  y += 56;
  y = drawSectionTitle("Información del Cliente", y);
  drawFieldCell("Ticket Nº", record.ticket || "—", padX, y, col3);
  drawFieldCell("Sede", record.sede || "—", padX + col3, y, col3);
  drawFieldCell("Factura Nº", record.factura || "—", padX + col3 * 2, y, col3);
  y += 46;
  drawFieldCell("Nombre del Cliente", record.nombre || "—", padX, y, contentWidth);

  // Sección 3: Información del Producto
  y += 56;
  y = drawSectionTitle("Información del Producto", y);
  drawFieldCell("Marca", record.marca || "—", padX, y, col3);
  drawFieldCell("Artículo / Modelo", record.serie || "—", padX + col3, y, col3);
  drawFieldCell("Número de Serie", record.numero_serie || "—", padX + col3 * 2, y, col3);
  y += 46;
  drawFieldCell("Cantidad", String(record.cantidad || 1), padX, y, col3);
  drawFieldCell("Fecha de Compra", fechaComp, padX + col3, y, col3);
  drawFieldCell("Consecutivo Central", `#${record.numero_consecutivo || "—"}`, padX + col3 * 2, y, col3);

  if (hasResolutionRow) {
    y += 56;
    y = drawSectionTitle("Resolución / RMA", y);
    const estLabel = record.estatus ? (KPI_ESTATUS_LABELS[record.estatus] || record.estatus) : "—";
    drawFieldCell("Nota de Crédito / Dev", record.dev || "—", padX, y, col3);
    drawFieldCell("Ticket RMA / Factura Marca", record.ticket_rma || "—", padX + col3, y, col3);
    drawFieldCell("Estatus", estLabel, padX + col3 * 2, y, col3);
  }

  // Sección 4: Detalle de Operación
  y += 56;
  y = drawSectionTitle("Detalle de Operación", y);

  const drawMultilineBox = (label: string, lines: string[], topY: number, boxH: number) => {
    ctx.fillStyle = "#FAF9F7";
    ctx.strokeStyle = "#E8E5E0";
    ctx.lineWidth = 1;
    ctx.fillRect(padX, topY, contentWidth, boxH);
    ctx.strokeRect(padX, topY, contentWidth, boxH);

    ctx.fillStyle = "#8C8275";
    ctx.font = "700 10px 'Plus Jakarta Sans', 'Segoe UI', sans-serif";
    ctx.fillText(label.toUpperCase(), padX + 12, topY + 18);

    ctx.fillStyle = "#1A1108";
    ctx.font = "600 14px 'Plus Jakarta Sans', 'Segoe UI', sans-serif";
    lines.forEach((line, idx) => {
      ctx.fillText(line, padX + 12, topY + 40 + idx * 22);
    });
  };

  drawMultilineBox("Descripción del Artículo", descLines, y - 6, boxDescH);
  y += boxDescH + 10;
  drawMultilineBox("Descripción de la Falla", fallaLines, y - 6, boxFallaH);
  y += boxFallaH + 22;

  ctx.strokeStyle = "#E8E5E0";
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(width - padX, y);
  ctx.stroke();

  ctx.fillStyle = "#8C8275";
  ctx.font = "500 11px 'Plus Jakarta Sans', 'Segoe UI', sans-serif";
  ctx.fillText("Documento oficial generado en Sekunet Garantías · Sincronizado con BD Central", padX, y + 20);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png")
  );
  if (!blob) throw new Error("No se pudo generar la imagen PNG");

  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      return { mode: "clipboard", boleta: boletaStr };
    }
  } catch {}

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `Garantia_${boletaStr}.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { mode: "download", boleta: boletaStr };
}
