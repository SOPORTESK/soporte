"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  FolderOpen,
  HardDrive,
  Loader2,
  MailOpen,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

interface StorageFolderStat {
  path: string;
  label: string;
  role: string;
  messages: number;
  unseen: number;
  bytes: number;
}

interface StorageLargestMessage {
  folder: string;
  folderLabel: string;
  uid: number;
  subject: string;
  from: string;
  date: string | null;
  size: number;
}

interface StorageReport {
  quota: { usage: number; limit: number } | null;
  totalCalculatedBytes: number;
  folders: StorageFolderStat[];
  largestMessages: StorageLargestMessage[];
}

interface MailStorageModalProps {
  open: boolean;
  onClose: () => void;
  onOpenFolder: (folderPath: string) => void;
  onEmptyFolder: (folderPath: string, folderLabel: string, messageCount: number) => Promise<void>;
  onOpenMessage: (folderPath: string, uid: number) => void;
  onDeleteMessage: (folderPath: string, uid: number) => Promise<void>;
}

const SEGMENT_COLORS = [
  "#0f6cbd",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4",
];

function fmtSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function fmtShortDate(iso: string | null): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleDateString("es-CR", { day: "2-digit", month: "short", year: "numeric" });
}

export function MailStorageModal({
  open,
  onClose,
  onOpenFolder,
  onEmptyFolder,
  onOpenMessage,
  onDeleteMessage,
}: MailStorageModalProps) {
  const [tab, setTab] = useState<"folders" | "messages">("folders");
  const [report, setReport] = useState<StorageReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/mail/storage", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error || "No se pudo analizar el almacenamiento.");
        return;
      }
      setReport(data as StorageReport);
    } catch {
      toast.error("Error al consultar la distribución de almacenamiento.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) loadReport();
  }, [open, loadReport]);

  const segments = useMemo(() => {
    if (!report) return [];
    const limit = report.quota?.limit || Math.max(report.totalCalculatedBytes, 1);
    const nonEmpty = report.folders.filter((f) => f.bytes > 0);
    const top = nonEmpty.slice(0, 6);
    const restBytes = nonEmpty.slice(6).reduce((s, f) => s + f.bytes, 0);
    const out = top.map((f, i) => ({
      key: f.path,
      label: f.label,
      bytes: f.bytes,
      color: SEGMENT_COLORS[i % SEGMENT_COLORS.length],
      pct: Math.max(0.5, (f.bytes / limit) * 100),
    }));
    if (restBytes > 0) {
      out.push({
        key: "__others__",
        label: "Otras carpetas",
        bytes: restBytes,
        color: "#64748b",
        pct: Math.max(0.5, (restBytes / limit) * 100),
      });
    }
    return out;
  }, [report]);

  if (!open) return null;

  const usageBytes = report?.quota?.usage ?? report?.totalCalculatedBytes ?? 0;
  const limitBytes = report?.quota?.limit ?? 0;
  const freeBytes = limitBytes > 0 ? Math.max(0, limitBytes - usageBytes) : 0;
  const usagePct =
    limitBytes > 0 ? Math.min(100, Math.round((usageBytes / limitBytes) * 100)) : 0;

  return (
    <div
      className="fixed inset-0 z-[95] bg-black/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] rounded-2xl border border-border bg-card text-foreground shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-border bg-muted/30 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-[#0f6cbd]/12 text-[#0f6cbd] grid place-items-center shrink-0">
              <HardDrive className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold truncate">
                Distribución de almacenamiento
              </h2>
              <p className="text-[11px] text-muted-foreground truncate">
                Desglose real por carpeta y mensajes más pesados en el servidor IMAP
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={loading}
              onClick={loadReport}
              className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
              title="Actualizar análisis"
            >
              <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
              title="Cerrar"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Overview bar */}
        <div className="shrink-0 px-5 py-4 border-b border-border bg-background space-y-3">
          <div className="flex items-baseline justify-between gap-3 flex-wrap">
            <div className="flex items-baseline gap-2">
              <span className="text-xl font-bold tabular-nums">{fmtSize(usageBytes)}</span>
              {limitBytes > 0 && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  de {fmtSize(limitBytes)} usados · {fmtSize(freeBytes)} libres
                </span>
              )}
            </div>
            {limitBytes > 0 && (
              <span
                className={cn(
                  "px-2 py-0.5 rounded-full text-xs font-bold tabular-nums",
                  usagePct >= 92
                    ? "bg-rose-500/15 text-rose-500"
                    : usagePct >= 80
                    ? "bg-amber-500/15 text-amber-500"
                    : "bg-[#0f6cbd]/15 text-[#0f6cbd]"
                )}
              >
                {usagePct}% ocupado
              </span>
            )}
          </div>

          <div className="h-3.5 w-full rounded-full bg-muted overflow-hidden flex">
            {segments.map((seg) => (
              <div
                key={seg.key}
                style={{ width: `${seg.pct}%`, backgroundColor: seg.color }}
                title={`${seg.label}: ${fmtSize(seg.bytes)}`}
                className="h-full transition-all border-r border-background/40 last:border-r-0"
              />
            ))}
          </div>

          {segments.length > 0 && (
            <div className="flex items-center gap-x-3 gap-y-1.5 flex-wrap text-[11px]">
              {segments.map((seg) => (
                <span key={seg.key} className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <span
                    className="h-2.5 w-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: seg.color }}
                  />
                  <span className="font-medium text-foreground">{seg.label}</span>
                  <span className="tabular-nums">{fmtSize(seg.bytes)}</span>
                </span>
              ))}
              {limitBytes > 0 && (
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <span className="h-2.5 w-2.5 rounded-sm shrink-0 bg-muted border border-border" />
                  <span>Libre</span>
                  <span className="tabular-nums">{fmtSize(freeBytes)}</span>
                </span>
              )}
            </div>
          )}
        </div>

        {/* Tabs */}
        <div className="shrink-0 px-4 pt-2 border-b border-border flex items-center gap-1 bg-card">
          <button
            type="button"
            onClick={() => setTab("folders")}
            className={cn(
              "px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer",
              tab === "folders"
                ? "border-[#0f6cbd] text-[#0f6cbd]"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            Por carpeta ({report?.folders.length || 0})
          </button>
          <button
            type="button"
            onClick={() => setTab("messages")}
            className={cn(
              "px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer",
              tab === "messages"
                ? "border-[#0f6cbd] text-[#0f6cbd]"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            Correos más pesados ({report?.largestMessages.length || 0})
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {loading && !report ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin text-[#0f6cbd]" />
              Calculando distribución real en el servidor IMAP...
            </div>
          ) : !report ? (
            <p className="text-center text-xs text-muted-foreground py-12">
              Sin datos disponibles.
            </p>
          ) : tab === "folders" ? (
            <div className="space-y-2">
              {report.folders.map((f, idx) => {
                const denom = report.totalCalculatedBytes || 1;
                const pctOfTotal = Math.round((f.bytes / denom) * 1000) / 10;
                const color =
                  f.bytes > 0 && idx < 6
                    ? SEGMENT_COLORS[idx % SEGMENT_COLORS.length]
                    : "#64748b";
                return (
                  <div
                    key={f.path}
                    className="rounded-xl border border-border bg-background px-3.5 py-2.5 flex items-center gap-3"
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: color }}
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex items-baseline gap-2">
                          <span className="text-xs font-bold truncate">{f.label}</span>
                          <span className="text-[10.5px] text-muted-foreground tabular-nums shrink-0">
                            {f.messages.toLocaleString("es-CR")} msg
                          </span>
                        </div>
                        <div className="flex items-baseline gap-2 shrink-0">
                          <span className="text-xs font-bold tabular-nums">
                            {fmtSize(f.bytes)}
                          </span>
                          <span className="text-[10px] text-muted-foreground tabular-nums w-10 text-right">
                            {pctOfTotal}%
                          </span>
                        </div>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${f.bytes > 0 ? Math.max(1, pctOfTotal) : 0}%`,
                            backgroundColor: color,
                          }}
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onOpenFolder(f.path);
                          onClose();
                        }}
                        className="p-1.5 rounded-lg border border-border hover:bg-muted text-muted-foreground hover:text-[#0f6cbd] cursor-pointer"
                        title={`Abrir ${f.label}`}
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                      </button>
                      {f.messages > 0 && (
                        <button
                          type="button"
                          disabled={busyKey === f.path}
                          onClick={async () => {
                            setBusyKey(f.path);
                            try {
                              await onEmptyFolder(f.path, f.label, f.messages);
                              await loadReport();
                            } finally {
                              setBusyKey(null);
                            }
                          }}
                          className="p-1.5 rounded-lg border border-border hover:bg-rose-500/10 text-muted-foreground hover:text-rose-500 cursor-pointer disabled:opacity-50"
                          title={`Vaciar ${f.label} definitivamente`}
                        >
                          {busyKey === f.path ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2">
              {report.largestMessages.length === 0 ? (
                <p className="text-center text-xs text-muted-foreground py-12">
                  No se detectaron correos mayores a 200 KB.
                </p>
              ) : (
                report.largestMessages.map((m) => {
                  const mk = `${m.folder}:${m.uid}`;
                  return (
                    <div
                      key={mk}
                      className="rounded-xl border border-border bg-background px-3.5 py-2.5 flex items-center gap-3"
                    >
                      <span className="px-2 py-1 rounded-lg bg-[#0f6cbd]/12 text-[#0f6cbd] text-[11px] font-bold tabular-nums shrink-0 min-w-[68px] text-center">
                        {fmtSize(m.size)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold truncate">{m.subject}</p>
                        <div className="flex items-center gap-2 text-[11px] text-muted-foreground mt-0.5">
                          <span className="truncate">{m.from}</span>
                          <span className="shrink-0 px-1.5 rounded bg-muted text-[10px] font-medium">
                            {m.folderLabel}
                          </span>
                          <span className="shrink-0 tabular-nums">{fmtShortDate(m.date)}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onOpenMessage(m.folder, m.uid);
                            onClose();
                          }}
                          className="p-1.5 rounded-lg border border-border hover:bg-muted text-muted-foreground hover:text-[#0f6cbd] cursor-pointer"
                          title="Abrir correo"
                        >
                          <MailOpen className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === mk}
                          onClick={async () => {
                            if (!confirm(`¿Eliminar "${m.subject}" (${fmtSize(m.size)})?`)) return;
                            setBusyKey(mk);
                            try {
                              await onDeleteMessage(m.folder, m.uid);
                              await loadReport();
                            } finally {
                              setBusyKey(null);
                            }
                          }}
                          className="p-1.5 rounded-lg border border-border hover:bg-rose-500/10 text-muted-foreground hover:text-rose-500 cursor-pointer disabled:opacity-50"
                          title="Eliminar correo"
                        >
                          {busyKey === mk ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
