"use client";

import React, { useState } from "react";
import {
  Ban,
  Forward,
  Loader2,
  Play,
  Plus,
  Save,
  Shield,
  Trash2,
  Type,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { MailFolderItem } from "@/lib/mail-client";
import type {
  MailContactGroup,
  MailRule,
  MailRuleActionType,
  MailRuleConditionField,
  MailUserPreferences,
} from "@/lib/mail-settings-shared";

interface MailSettingsModalProps {
  open: boolean;
  onClose: () => void;
  preferences: MailUserPreferences;
  folders: MailFolderItem[];
  onSave: (next: MailUserPreferences) => Promise<void>;
  onRunRulesNow: () => Promise<void>;
}

const FONT_FAMILIES = [
  "Segoe UI",
  "Calibri",
  "Arial",
  "Verdana",
  "Tahoma",
  "Georgia",
  "Times New Roman",
  "Consolas",
];

const FONT_SIZES = ["12px", "13px", "14px", "15px", "16px", "18px", "20px"];

export function MailSettingsModal({
  open,
  onClose,
  preferences,
  folders,
  onSave,
  onRunRulesNow,
}: MailSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<
    "rules" | "blocked" | "forwarding" | "groups" | "typography"
  >("rules");
  const [draft, setDraft] = useState<MailUserPreferences>(preferences);
  const [saving, setSaving] = useState(false);
  const [runningRules, setRunningRules] = useState(false);

  const movableFolders = React.useMemo(
    () => folders.filter((f) => f.role !== "inbox"),
    [folders]
  );

  // Inputs temporales
  const [newBlocked, setNewBlocked] = useState("");
  const [newRuleName, setNewRuleName] = useState("");
  const [newRuleField, setNewRuleField] = useState<MailRuleConditionField>("from");
  const [newRuleMatch, setNewRuleMatch] = useState("");
  const [newRuleAction, setNewRuleAction] = useState<MailRuleActionType>("move");
  const [newRuleTarget, setNewRuleTarget] = useState(
    folders.find((f) => f.role !== "inbox")?.path || ""
  );
  const [newRuleForward, setNewRuleForward] = useState("");

  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupEmails, setNewGroupEmails] = useState("");
  const sigImgInputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (open) {
      setDraft(preferences);
      setNewRuleTarget((prev) => {
        if (prev && movableFolders.some((f) => f.path === prev)) return prev;
        return movableFolders[0]?.path || "";
      });
    }
  }, [open, preferences, movableFolders]);

  if (!open) return null;

  const handleSaveClick = async () => {
    setSaving(true);
    try {
      await onSave(draft);
      toast.success("Ajustes de correo guardados");
    } catch {
      toast.error("No se pudieron guardar los ajustes.");
    } finally {
      setSaving(false);
    }
  };

  const handleAddRule = () => {
    if (!newRuleMatch.trim()) {
      toast.error("Indica el texto o correo que activará la regla.");
      return;
    }
    if (newRuleAction === "move" && !newRuleTarget) {
      toast.error("Selecciona una carpeta destino distinta a Bandeja de entrada.");
      return;
    }
    const rule: MailRule = {
      id: `rule-${Date.now()}`,
      name: newRuleName.trim() || `${newRuleField}: ${newRuleMatch.trim()}`,
      enabled: true,
      field: newRuleField,
      match: newRuleMatch.trim(),
      action: newRuleAction,
      ...(newRuleAction === "move" ? { targetFolder: newRuleTarget } : {}),
      ...(newRuleAction === "forward" ? { forwardTo: newRuleForward.trim() } : {}),
    };
    setDraft((prev) => ({ ...prev, rules: [...prev.rules, rule] }));
    setNewRuleName("");
    setNewRuleMatch("");
    setNewRuleForward("");
  };

  const handleAddBlocked = () => {
    const val = newBlocked.trim().toLowerCase();
    if (!val) return;
    if (draft.blockedSenders.includes(val)) {
      setNewBlocked("");
      return;
    }
    setDraft((prev) => ({
      ...prev,
      blockedSenders: [...prev.blockedSenders, val],
    }));
    setNewBlocked("");
  };

  const handleAddGroup = () => {
    const name = newGroupName.trim();
    const emails = newGroupEmails
      .split(/[,;\s\n]+/)
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.includes("@"));
    if (!name || emails.length === 0) {
      toast.error("Indica nombre del grupo y al menos un correo válido.");
      return;
    }
    const group: MailContactGroup = {
      id: `grp-${Date.now()}`,
      name,
      emails: Array.from(new Set(emails)),
    };
    setDraft((prev) => ({ ...prev, groups: [...prev.groups, group] }));
    setNewGroupName("");
    setNewGroupEmails("");
  };

  const tabs = [
    { id: "rules" as const, label: "Reglas", icon: Shield },
    { id: "blocked" as const, label: "Bloqueados", icon: Ban },
    { id: "forwarding" as const, label: "Desvío", icon: Forward },
    { id: "groups" as const, label: "Grupos", icon: Users },
    { id: "typography" as const, label: "Tipografía y Firma", icon: Type },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] rounded-2xl border border-border bg-card shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-border flex items-center justify-between bg-muted/30">
          <div>
            <h2 className="text-sm sm:text-base font-bold">
              Reglas, Bloqueo, Desvío, Grupos y Tipografía
            </h2>
            <p className="text-[11px] text-muted-foreground">
              Automatización estilo Outlook aplicada a tu buzón corporativo
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-muted cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-3 pt-2 border-b border-border flex items-center gap-1 overflow-x-auto bg-background">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 whitespace-nowrap transition-colors cursor-pointer",
                  active
                    ? "border-[#0f6cbd] text-[#0f6cbd]"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {activeTab === "rules" && (
            <div className="space-y-4">
              <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold">Nueva regla automática</p>
                  <button
                    type="button"
                    disabled={runningRules}
                    onClick={async () => {
                      setRunningRules(true);
                      try {
                        await onSave(draft);
                        await onRunRulesNow();
                      } catch {
                        toast.error("No se pudieron guardar las reglas antes de ejecutar.");
                      } finally {
                        setRunningRules(false);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted text-[11px] font-semibold cursor-pointer"
                  >
                    {runningRules ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Play className="h-3 w-3 text-emerald-500" />
                    )}
                    Ejecutar ahora
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    placeholder="Nombre de la regla (ej. Facturas)"
                    value={newRuleName}
                    onChange={(e) => setNewRuleName(e.target.value)}
                    className="px-3 py-1.5 rounded-lg border border-border bg-background text-xs"
                  />
                  <div className="flex gap-2">
                    <select
                      value={newRuleField}
                      onChange={(e) => setNewRuleField(e.target.value as MailRuleConditionField)}
                      className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                    >
                      <option value="from">De contiene</option>
                      <option value="subject">Asunto contiene</option>
                      <option value="to">Para contiene</option>
                      <option value="any">Cualquier campo</option>
                    </select>
                    <input
                      type="text"
                      placeholder="texto o @dominio"
                      value={newRuleMatch}
                      onChange={(e) => setNewRuleMatch(e.target.value)}
                      className="flex-1 min-w-0 px-3 py-1.5 rounded-lg border border-border bg-background text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <select
                    value={newRuleAction}
                    onChange={(e) => setNewRuleAction(e.target.value as MailRuleActionType)}
                    className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                  >
                    <option value="move">Mover a carpeta</option>
                    <option value="forward">Reenviar a correo</option>
                    <option value="markRead">Marcar como leído</option>
                    <option value="flag">Marcar / Destacar</option>
                    <option value="delete">Mover a Papelera</option>
                  </select>

                  {newRuleAction === "move" && (
                    <select
                      value={newRuleTarget}
                      onChange={(e) => setNewRuleTarget(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                    >
                      {movableFolders.length === 0 ? (
                        <option value="">Crea una carpeta primero</option>
                      ) : (
                        movableFolders.map((f) => (
                          <option key={f.path} value={f.path}>
                            {f.label}
                          </option>
                        ))
                      )}
                    </select>
                  )}

                  {newRuleAction === "forward" && (
                    <input
                      type="email"
                      placeholder="destino@sekunet.com"
                      value={newRuleForward}
                      onChange={(e) => setNewRuleForward(e.target.value)}
                      className="px-3 py-1.5 rounded-lg border border-border bg-background text-xs"
                    />
                  )}

                  <button
                    type="button"
                    onClick={handleAddRule}
                    className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-[#0f6cbd] hover:bg-[#115ea3] text-white text-xs font-semibold cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" /> Agregar regla
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {draft.rules.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-6">
                    No tienes reglas configuradas todavía.
                  </p>
                ) : (
                  draft.rules.map((r, idx) => {
                    const normKey = `${r.field}|${String(r.match || "")
                      .normalize("NFD")
                      .replace(/[\u0300-\u036f]/g, "")
                      .trim()
                      .toLowerCase()}`;
                    const targetsInbox =
                      r.action === "move" &&
                      String(r.targetFolder || "").trim().toUpperCase() === "INBOX";
                    const hasPriorConflict =
                      r.enabled &&
                      draft.rules.slice(0, idx).some((prev) => {
                        if (!prev.enabled) return false;
                        const pk = `${prev.field}|${String(prev.match || "")
                          .normalize("NFD")
                          .replace(/[\u0300-\u036f]/g, "")
                          .trim()
                          .toLowerCase()}`;
                        return pk === normKey;
                      });
                    const warningText = targetsInbox
                      ? "Destino es Bandeja de entrada — no moverá correos; elimínala o crea otra."
                      : hasPriorConflict
                      ? "Conflicto con regla anterior con el mismo criterio."
                      : null;

                    return (
                    <div
                      key={r.id}
                      className={cn(
                        "rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3 bg-background",
                        warningText ? "border-amber-500/50 bg-amber-500/[0.04]" : "border-border"
                      )}
                    >
                      <label className="flex items-start gap-2.5 min-w-0 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={r.enabled}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              rules: prev.rules.map((item) =>
                                item.id === r.id ? { ...item, enabled: e.target.checked } : item
                              ),
                            }))
                          }
                          className="mt-0.5"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-bold truncate">{r.name}</p>
                          <p className="text-[11px] text-muted-foreground truncate">
                            Si <span className="font-mono">{r.field}</span> contiene &quot;{r.match}&quot; →{" "}
                            <span className="font-semibold text-[#0f6cbd]">
                              {r.action === "move"
                                ? `Mover a ${r.targetFolder}`
                                : r.action === "forward"
                                ? `Reenviar a ${r.forwardTo}`
                                : r.action === "markRead"
                                ? "Marcar leído"
                                : r.action === "flag"
                                ? "Destacar"
                                : "Eliminar"}
                            </span>
                          </p>
                          {warningText && (
                            <p className="text-[10.5px] font-semibold text-amber-600 dark:text-amber-400 mt-1">
                              {warningText}
                            </p>
                          )}
                        </div>
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            rules: prev.rules.filter((item) => item.id !== r.id),
                          }))
                        }
                        className="p-1.5 rounded-lg hover:bg-rose-500/10 text-muted-foreground hover:text-rose-500 cursor-pointer shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {activeTab === "blocked" && (
            <div className="space-y-4">
              <p className="text-xs text-muted-foreground">
                Los correos de estos remitentes o dominios (ej. <span className="font-mono">@spam.com</span>) se moverán automáticamente a Correo no deseado.
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newBlocked}
                  onChange={(e) => setNewBlocked(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleAddBlocked()}
                  placeholder="remitente@dominio.com o @dominio.com"
                  className="flex-1 px-3 py-2 rounded-xl border border-border bg-background text-xs"
                />
                <button
                  type="button"
                  onClick={handleAddBlocked}
                  className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" /> Bloquear
                </button>
              </div>
              <div className="space-y-1.5">
                {draft.blockedSenders.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-6">
                    No hay remitentes bloqueados.
                  </p>
                ) : (
                  draft.blockedSenders.map((item) => (
                    <div
                      key={item}
                      className="flex items-center justify-between px-3 py-2 rounded-xl border border-border bg-background text-xs"
                    >
                      <span className="font-mono">{item}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            blockedSenders: prev.blockedSenders.filter((x) => x !== item),
                          }))
                        }
                        className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {activeTab === "forwarding" && (
            <div className="space-y-4">
              <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-3">
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.forwarding.enabled}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        forwarding: { ...prev.forwarding, enabled: e.target.checked },
                      }))
                    }
                  />
                  <span className="text-sm font-bold">
                    Habilitar desvío automático de correos entrantes
                  </span>
                </label>

                <div className="space-y-1">
                  <label className="text-[11px] font-bold uppercase text-muted-foreground">
                    Reenviar correos nuevos a:
                  </label>
                  <input
                    type="email"
                    value={draft.forwarding.forwardTo}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        forwarding: { ...prev.forwarding, forwardTo: e.target.value },
                      }))
                    }
                    placeholder="otro-correo@sekunet.com"
                    className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs"
                  />
                </div>

                <label className="flex items-center gap-2.5 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={draft.forwarding.keepCopy}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        forwarding: { ...prev.forwarding, keepCopy: e.target.checked },
                      }))
                    }
                  />
                  <span className="text-xs text-muted-foreground">
                    Conservar una copia de los correos reenviados en mi Bandeja de entrada
                  </span>
                </label>
              </div>
            </div>
          )}

          {activeTab === "groups" && (
            <div className="space-y-4">
              <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2.5">
                <p className="text-xs font-bold">Crear grupo de correos</p>
                <input
                  type="text"
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="Nombre del grupo (ej. Soporte Técnico)"
                  className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-xs"
                />
                <textarea
                  value={newGroupEmails}
                  onChange={(e) => setNewGroupEmails(e.target.value)}
                  rows={2}
                  placeholder="Correos separados por coma o espacio..."
                  className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-xs resize-none"
                />
                <button
                  type="button"
                  onClick={handleAddGroup}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0f6cbd] hover:bg-[#115ea3] text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" /> Crear grupo
                </button>
              </div>

              <div className="space-y-2">
                {draft.groups.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-6">
                    No has creado grupos de distribución todavía.
                  </p>
                ) : (
                  draft.groups.map((g) => (
                    <div
                      key={g.id}
                      className="rounded-xl border border-border bg-background p-3 flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold">{g.name}</p>
                        <p className="text-[11px] text-muted-foreground break-all mt-0.5">
                          {g.emails.join(", ")}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            groups: prev.groups.filter((x) => x.id !== g.id),
                          }))
                        }
                        className="p-1.5 rounded-lg hover:bg-rose-500/10 text-muted-foreground hover:text-rose-500 cursor-pointer shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {activeTab === "typography" && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-[11px] font-bold uppercase text-muted-foreground block mb-1">
                    Fuente predeterminada
                  </label>
                  <select
                    value={draft.typography.fontFamily}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        typography: { ...prev.typography, fontFamily: e.target.value },
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs"
                  >
                    {FONT_FAMILIES.map((f) => (
                      <option key={f} value={f} style={{ fontFamily: f }}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-bold uppercase text-muted-foreground block mb-1">
                    Tamaño
                  </label>
                  <select
                    value={draft.typography.fontSize}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        typography: { ...prev.typography, fontSize: e.target.value },
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs"
                  >
                    {FONT_SIZES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-bold uppercase text-muted-foreground block mb-1">
                    Color de texto
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={draft.typography.textColor}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          typography: { ...prev.typography, textColor: e.target.value },
                        }))
                      }
                      className="h-9 w-12 rounded-lg border border-border bg-background cursor-pointer"
                    />
                    <span className="text-xs font-mono text-muted-foreground">
                      {draft.typography.textColor}
                    </span>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-white p-3 text-black">
                <p
                  style={{
                    fontFamily: draft.typography.fontFamily,
                    fontSize: draft.typography.fontSize,
                    color: draft.typography.textColor,
                  }}
                >
                  Vista previa: Estimado cliente, gracias por comunicarse con Soporte Sekunet.
                </p>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.typography.autoAppendSignature}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          typography: {
                            ...prev.typography,
                            autoAppendSignature: e.target.checked,
                          },
                        }))
                      }
                    />
                    <span className="text-xs font-semibold">
                      Insertar firma automáticamente en correos nuevos y respuestas
                    </span>
                  </label>
                  <div>
                    <input
                      ref={sigImgInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file) return;
                        if (file.size > 2 * 1024 * 1024) {
                          toast.error("La imagen de firma no debe superar 2 MB.");
                          return;
                        }
                        const reader = new FileReader();
                        reader.onload = () => {
                          const dataUri = String(reader.result || "");
                          if (!dataUri.startsWith("data:image/")) return;
                          setDraft((prev) => {
                            const cur = prev.typography.signatureHtml || "";
                            const brokenRe =
                              /(<img[^>]+src=["'])(?!https?:|data:|cid:)[^"']+(["'])/i;
                            const nextHtml = brokenRe.test(cur)
                              ? cur.replace(brokenRe, `$1${dataUri}$2`)
                              : `${cur}${cur.trim() ? "\n" : ""}<p><img src="${dataUri}" alt="Firma" style="max-width:100%;height:auto;" /></p>`;
                            return {
                              ...prev,
                              typography: {
                                ...prev.typography,
                                signatureHtml: nextHtml,
                                autoAppendSignature: true,
                              },
                            };
                          });
                          toast.success("Imagen aplicada a la firma. Pulsa Guardar ajustes.");
                        };
                        reader.readAsDataURL(file);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => sigImgInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted text-[11px] font-semibold cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5 text-[#0f6cbd]" />
                      Insertar / reemplazar imagen en firma
                    </button>
                  </div>
                </div>
                <textarea
                  value={draft.typography.signatureHtml}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      typography: { ...prev.typography, signatureHtml: e.target.value },
                    }))
                  }
                  rows={4}
                  placeholder="Firma corporativa (texto o HTML simple, ej: Saludos, César Batista — Sekunet)"
                  className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs font-mono"
                />
                <div className="space-y-1">
                  <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
                    Vista previa de firma
                  </p>
                  <div className="rounded-xl border border-border bg-white p-3 text-slate-900 min-h-[64px] max-h-60 overflow-auto">
                    {draft.typography.signatureHtml.trim() ? (
                      <div
                        className="[&_img]:max-w-full [&_img]:h-auto"
                        dangerouslySetInnerHTML={{
                          __html: draft.typography.signatureHtml,
                        }}
                      />
                    ) : (
                      <p className="text-xs text-slate-400">
                        Sin firma configurada.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-border bg-muted/20 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-xl border border-border bg-background hover:bg-muted text-xs font-semibold cursor-pointer"
          >
            Cerrar
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSaveClick}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#0f6cbd] hover:bg-[#115ea3] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            Guardar ajustes
          </button>
        </div>
      </div>
    </div>
  );
}
