"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  FolderPlus,
  Loader2,
  Play,
  Shield,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { MailFolderItem } from "@/lib/mail-client";
import type {
  MailRule,
  MailRuleActionType,
  MailRuleConditionField,
} from "@/lib/mail-settings-shared";

export interface QuickRuleSeedEmail {
  uid: number;
  subject: string;
  fromAddress: string;
  fromName: string;
}

interface QuickRuleModalProps {
  open: boolean;
  onClose: () => void;
  seedEmails: QuickRuleSeedEmail[];
  folders: MailFolderItem[];
  onCreateFolder: (name: string, parentPath?: string) => Promise<string | null>;
  onSaveRules: (newRules: MailRule[], runNow: boolean) => Promise<void>;
}

export function QuickRuleModal({
  open,
  onClose,
  seedEmails,
  folders,
  onCreateFolder,
  onSaveRules,
}: QuickRuleModalProps) {
  const isGroup = seedEmails.length > 1;
  const first = seedEmails[0] || {
    uid: 0,
    subject: "",
    fromAddress: "",
    fromName: "",
  };

  const uniqueSenders = useMemo(() => {
    const map = new Map<string, { address: string; name: string; count: number }>();
    for (const s of seedEmails) {
      const addr = String(s.fromAddress || "").trim().toLowerCase();
      if (!addr) continue;
      const prev = map.get(addr);
      if (prev) {
        prev.count++;
      } else {
        map.set(addr, { address: addr, name: s.fromName || addr, count: 1 });
      }
    }
    return Array.from(map.values());
  }, [seedEmails]);

  const firstDomain = useMemo(() => {
    const parts = String(first.fromAddress || "").toLowerCase().split("@");
    return parts.length === 2 ? `@${parts[1]}` : "";
  }, [first.fromAddress]);

  const [singleMode, setSingleMode] = useState<"sender" | "domain" | "subject">("sender");
  const [selectedSenders, setSelectedSenders] = useState<string[]>([]);
  const [groupMatchBy, setGroupMatchBy] = useState<"sender" | "domain">("sender");
  const [ruleName, setRuleName] = useState("");
  const [customMatch, setCustomMatch] = useState("");
  const [action, setAction] = useState<MailRuleActionType>("move");
  const [targetFolder, setTargetFolder] = useState("");
  const [forwardTo, setForwardTo] = useState("");
  const [runNow, setRunNow] = useState(true);
  const [saving, setSaving] = useState(false);

  // Crear carpeta inline
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderParent, setNewFolderParent] = useState("");
  const [folderBusy, setFolderBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelectedSenders(uniqueSenders.map((u) => u.address));
    setSingleMode("sender");
    setGroupMatchBy("sender");
    setCustomMatch(first.fromAddress.toLowerCase());
    setRuleName(
      isGroup
        ? `Regla grupal (${uniqueSenders.length} remitentes)`
        : `Regla: ${first.fromName || first.fromAddress || "Correo"}`
    );
    setAction("move");
    const defaultTarget =
      folders.find((f) => f.role === "custom")?.path ||
      folders.find((f) => f.role === "archive")?.path ||
      folders[0]?.path ||
      "INBOX";
    setTargetFolder(defaultTarget);
    setForwardTo("");
    setRunNow(true);
    setCreatingFolder(false);
    setNewFolderName("");
    setNewFolderParent("");
  }, [open, first.fromAddress, first.fromName, first.subject, isGroup, uniqueSenders, folders]);

  useEffect(() => {
    if (!open || isGroup) return;
    if (singleMode === "sender") {
      setCustomMatch(first.fromAddress.toLowerCase());
      setRuleName(`De ${first.fromName || first.fromAddress}`);
    } else if (singleMode === "domain") {
      setCustomMatch(firstDomain);
      setRuleName(`Dominio ${firstDomain}`);
    } else {
      setCustomMatch(first.subject);
      setRuleName(`Asunto: ${first.subject.slice(0, 32)}`);
    }
  }, [singleMode, open, isGroup, first.fromAddress, first.fromName, first.subject, firstDomain]);

  if (!open) return null;

  const handleInlineCreateFolder = async () => {
    const clean = newFolderName.trim();
    if (!clean) return;
    setFolderBusy(true);
    try {
      const createdPath = await onCreateFolder(clean, newFolderParent || undefined);
      if (createdPath) {
        setTargetFolder(createdPath);
        setCreatingFolder(false);
        setNewFolderName("");
      }
    } finally {
      setFolderBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (action === "move" && !targetFolder) {
      toast.error("Selecciona o crea una carpeta destino.");
      return;
    }
    if (action === "forward" && !forwardTo.trim()) {
      toast.error("Indica el correo destino para reenviar.");
      return;
    }

    let rulesToAdd: MailRule[] = [];
    const ts = Date.now();

    if (isGroup) {
      const activeList =
        groupMatchBy === "domain"
          ? Array.from(
              new Set(
                selectedSenders
                  .map((addr) => {
                    const p = addr.split("@");
                    return p.length === 2 ? `@${p[1]}` : addr;
                  })
                  .filter(Boolean)
              )
            )
          : selectedSenders;

      if (activeList.length === 0) {
        toast.error("Marca al menos un remitente para crear la regla grupal.");
        return;
      }

      rulesToAdd = activeList.map((matchVal, idx) => ({
        id: `rule-${ts}-${idx}`,
        name: `${ruleName.trim() || "Grupal"} · ${matchVal}`,
        enabled: true,
        field: "from" as MailRuleConditionField,
        match: matchVal,
        action,
        ...(action === "move" ? { targetFolder } : {}),
        ...(action === "forward" ? { forwardTo: forwardTo.trim() } : {}),
      }));
    } else {
      const matchVal = customMatch.trim();
      if (!matchVal) {
        toast.error("Indica el criterio de coincidencia.");
        return;
      }
      const field: MailRuleConditionField =
        singleMode === "subject" ? "subject" : "from";
      rulesToAdd = [
        {
          id: `rule-${ts}`,
          name: ruleName.trim() || `${field}: ${matchVal}`,
          enabled: true,
          field,
          match: matchVal,
          action,
          ...(action === "move" ? { targetFolder } : {}),
          ...(action === "forward" ? { forwardTo: forwardTo.trim() } : {}),
        },
      ];
    }

    setSaving(true);
    try {
      await onSaveRules(rulesToAdd, runNow);
      onClose();
    } catch {
      toast.error("No se pudieron guardar las reglas.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl border border-border bg-card shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
      >
        <div className="px-4 py-3 border-b border-border flex items-center justify-between bg-muted/30">
          <div className="flex items-center gap-2 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-[#0f6cbd]/12 text-[#0f6cbd] grid place-items-center shrink-0">
              {isGroup ? <Users className="h-4 w-4" /> : <Shield className="h-4 w-4" />}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold truncate">
                {isGroup
                  ? `Crear regla grupal (${uniqueSenders.length} remitentes)`
                  : "Crear regla para este correo"}
              </h3>
              <p className="text-[11px] text-muted-foreground truncate">
                Se aplica automáticamente a futuros correos y opcionalmente ahora
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-muted cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3.5 text-xs">
          {/* Nombre de la regla */}
          <div className="space-y-1">
            <label className="text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
              Nombre
            </label>
            <input
              type="text"
              value={ruleName}
              onChange={(e) => setRuleName(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-xs focus:outline-none focus:ring-2 focus:ring-[#0f6cbd]/30"
            />
          </div>

          {/* Condición */}
          {isGroup ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
                  Remitentes incluidos
                </span>
                <div className="flex items-center gap-1 bg-muted/60 p-0.5 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setGroupMatchBy("sender")}
                    className={cn(
                      "px-2 py-0.5 rounded text-[10.5px] font-semibold cursor-pointer",
                      groupMatchBy === "sender"
                        ? "bg-background text-[#0f6cbd] shadow-xs"
                        : "text-muted-foreground"
                    )}
                  >
                    Por correo
                  </button>
                  <button
                    type="button"
                    onClick={() => setGroupMatchBy("domain")}
                    className={cn(
                      "px-2 py-0.5 rounded text-[10.5px] font-semibold cursor-pointer",
                      groupMatchBy === "domain"
                        ? "bg-background text-[#0f6cbd] shadow-xs"
                        : "text-muted-foreground"
                    )}
                  >
                    Por dominio
                  </button>
                </div>
              </div>
              <div className="max-h-36 overflow-y-auto rounded-xl border border-border divide-y divide-border/60 bg-background">
                {uniqueSenders.map((u) => {
                  const checked = selectedSenders.includes(u.address);
                  return (
                    <label
                      key={u.address}
                      className="flex items-center gap-2.5 px-3 py-1.5 hover:bg-muted/40 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedSenders((prev) => [...prev, u.address]);
                          } else {
                            setSelectedSenders((prev) =>
                              prev.filter((x) => x !== u.address)
                            );
                          }
                        }}
                      />
                      <span className="font-medium truncate flex-1">{u.name}</span>
                      <span className="font-mono text-[10.5px] text-muted-foreground truncate max-w-[180px]">
                        {u.address}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground block">
                Cuando el correo cumpla:
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: "sender", label: "Mismo remitente" },
                    { id: "domain", label: "Mismo dominio" },
                    { id: "subject", label: "Asunto contiene" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSingleMode(opt.id)}
                    className={cn(
                      "px-2 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer",
                      singleMode === opt.id
                        ? "border-[#0f6cbd] bg-[#0f6cbd]/10 text-[#0f6cbd]"
                        : "border-border bg-background text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={customMatch}
                onChange={(e) => setCustomMatch(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#0f6cbd]/30"
              />
            </div>
          )}

          {/* Acción */}
          <div className="space-y-2">
            <label className="text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground block">
              Hacer lo siguiente:
            </label>
            <select
              value={action}
              onChange={(e) => setAction(e.target.value as MailRuleActionType)}
              className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-xs"
            >
              <option value="move">Mover a la carpeta</option>
              <option value="markRead">Marcar como leído</option>
              <option value="flag">Marcar / Destacar</option>
              <option value="forward">Reenviar a otro correo</option>
              <option value="delete">Eliminar (Papelera)</option>
            </select>

            {action === "move" && (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <select
                    value={targetFolder}
                    onChange={(e) => setTargetFolder(e.target.value)}
                    className="flex-1 min-w-0 px-3 py-1.5 rounded-lg border border-border bg-background text-xs"
                  >
                    {folders.map((f) => (
                      <option key={f.path} value={f.path}>
                        {f.label} ({f.path})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setCreatingFolder((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border bg-muted/40 hover:bg-muted text-[11px] font-semibold cursor-pointer shrink-0"
                  >
                    <FolderPlus className="h-3.5 w-3.5 text-[#0f6cbd]" />
                    Nueva
                  </button>
                </div>

                {creatingFolder && (
                  <div className="rounded-xl border border-[#0f6cbd]/30 bg-[#0f6cbd]/5 p-2.5 space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={newFolderName}
                        onChange={(e) => setNewFolderName(e.target.value)}
                        placeholder="Nombre de carpeta"
                        className="px-2.5 py-1 rounded-lg border border-border bg-background text-xs"
                      />
                      <select
                        value={newFolderParent}
                        onChange={(e) => setNewFolderParent(e.target.value)}
                        className="px-2.5 py-1 rounded-lg border border-border bg-background text-xs"
                      >
                        <option value="">Carpeta principal (raíz)</option>
                        {folders.map((f) => (
                          <option key={f.path} value={f.path}>
                            Dentro de: {f.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setCreatingFolder(false)}
                        className="px-2 py-1 rounded text-[11px] text-muted-foreground hover:bg-muted cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={folderBusy || !newFolderName.trim()}
                        onClick={handleInlineCreateFolder}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0f6cbd] text-white text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                      >
                        {folderBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                        Crear carpeta
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {action === "forward" && (
              <input
                type="email"
                value={forwardTo}
                onChange={(e) => setForwardTo(e.target.value)}
                placeholder="destino@sekunet.com"
                className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-xs"
              />
            )}
          </div>

          <label className="flex items-center gap-2 pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={runNow}
              onChange={(e) => setRunNow(e.target.checked)}
            />
            <span className="text-xs font-medium inline-flex items-center gap-1">
              <Play className="h-3 w-3 text-emerald-500" />
              Ejecutar esta regla ahora en Bandeja de entrada
            </span>
          </label>
        </div>

        <div className="px-4 py-3 border-t border-border bg-muted/20 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-muted text-xs font-semibold cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#0f6cbd] hover:bg-[#115ea3] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {isGroup ? "Guardar regla grupal" : "Guardar regla"}
          </button>
        </div>
      </form>
    </div>
  );
}
