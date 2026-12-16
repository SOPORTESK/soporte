"use client";

import React, { useState } from "react";
import type { Node } from "@xyflow/react";
import {
  Sparkles,
  UserCheck,
  ListOrdered,
  ShieldAlert,
  Flag,
  Plus,
  X,
  Clock,
  CheckCircle2,
} from "lucide-react";

type BlockKey = "saludo" | "datos" | "menu" | "errores" | "cierres";

interface SimpleFlowBuilderProps {
  nodes: Node[];
  settings: { typingDelayMs: number; betweenMessagesDelayMs: number };
  onUpdateNodeIds: (ids: string[], key: string, value: unknown) => void;
  onUpdateSettings: (patch: Partial<{ typingDelayMs: number; betweenMessagesDelayMs: number }>) => void;
}

const TEMA_BRANCHES = [
  { key: "todos", label: "Todos los temas técnicos", marcaIds: ["t1_marca", "t2_marca", "t3_marca", "t4_marca", "t5_marca", "t6_marca"], modeloIds: ["t1_modelo", "t2_modelo", "t3_modelo", "t4_modelo", "t5_modelo", "t6_modelo"], descIds: ["t1_desc", "t5_desc", "t6_desc", "t7_desc"], etiquetaIds: ["t2_etiqueta", "t3_etiqueta", "t4_etiqueta"] },
  { key: "t1", label: "Configuraciones", marcaIds: ["t1_marca"], modeloIds: ["t1_modelo"], descIds: ["t1_desc"], etiquetaIds: [] },
  { key: "t2", label: "Reset", marcaIds: ["t2_marca"], modeloIds: ["t2_modelo"], descIds: [], etiquetaIds: ["t2_etiqueta", "t2_etiqueta_xml"] },
  { key: "t3", label: "Desvinculación", marcaIds: ["t3_marca"], modeloIds: ["t3_modelo"], descIds: [], etiquetaIds: ["t3_etiqueta"] },
  { key: "t4", label: "Firmware", marcaIds: ["t4_marca"], modeloIds: ["t4_modelo"], descIds: [], etiquetaIds: ["t4_etiqueta"] },
  { key: "t5", label: "Software", marcaIds: ["t5_marca"], modeloIds: ["t5_modelo"], descIds: ["t5_desc"], etiquetaIds: [] },
  { key: "t6", label: "Licencias", marcaIds: ["t6_marca"], modeloIds: ["t6_modelo"], descIds: ["t6_desc"], etiquetaIds: [] },
  { key: "t7", label: "Otro", marcaIds: [], modeloIds: [], descIds: ["t7_desc"], etiquetaIds: [] },
] as const;

function MessageBox({
  label,
  hint,
  value,
  onChange,
  rows = 3,
  preview = false,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (val: string) => void;
  rows?: number;
  preview?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 flex-wrap">
        <label className="text-xs font-bold text-foreground">{label}</label>
        {hint && <span className="text-[11px] text-muted-foreground">{hint}</span>}
      </div>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={rows}
        placeholder="Escribe aquí el mensaje..."
        className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-brand-500/30 resize-y"
      />
      {preview && value.trim().length > 0 && (
        <div className="rounded-xl bg-emerald-500/[0.06] border border-emerald-500/20 px-3 py-2">
          <span className="text-[9px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 block mb-0.5">
            Así lo verá el cliente en WhatsApp
          </span>
          <p className="text-[11px] text-foreground whitespace-pre-wrap leading-relaxed">{value}</p>
        </div>
      )}
    </div>
  );
}

export function SimpleFlowBuilder({
  nodes,
  settings,
  onUpdateNodeIds,
  onUpdateSettings,
}: SimpleFlowBuilderProps) {
  const [activeBlock, setActiveBlock] = useState<BlockKey>("saludo");
  const [selectedTemaBranch, setSelectedTemaBranch] = useState<string>("todos");

  const getMsg = (ids: string[], fallback = ""): string => {
    for (const id of ids) {
      const found = nodes.find((n) => n.id === id);
      if (found && typeof (found.data as any)?.message === "string") {
        return (found.data as any).message;
      }
    }
    return fallback;
  };

  const getField = <T,>(id: string, key: string, fallback: T): T => {
    const found = nodes.find((n) => n.id === id);
    const val = (found?.data as any)?.[key];
    return val !== undefined ? (val as T) : fallback;
  };

  const hasAnyNode = (ids: string[]) => ids.some((id) => nodes.some((n) => n.id === id));

  const menuOptions = getField<string[]>("menu_temas", "menuOptions", [
    "Configuraciones",
    "Consultas Técnicas",
    "Garantías",
    "Soporte de Equipos",
    "Ventas",
    "Otro",
  ]);

  const blocks: Array<{
    id: BlockKey;
    step: number;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    accent: string;
  }> = [
    {
      id: "saludo",
      step: 1,
      title: "Saludo y Horario",
      subtitle: "Bienvenida, fuera de horario y velocidad",
      icon: <Sparkles className="h-4 w-4" />,
      accent: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
    },
    {
      id: "datos",
      step: 2,
      title: "Datos del Cliente",
      subtitle: "Nombre, correo y empresa o cuenta",
      icon: <UserCheck className="h-4 w-4" />,
      accent: "bg-violet-500/12 text-violet-600 dark:text-violet-400",
    },
    {
      id: "menu",
      step: 3,
      title: "Menú y Temas",
      subtitle: "Botones de consulta, marca, modelo y foto",
      icon: <ListOrdered className="h-4 w-4" />,
      accent: "bg-cyan-500/12 text-cyan-600 dark:text-cyan-400",
    },
    {
      id: "errores",
      step: 4,
      title: "Errores y Fotos",
      subtitle: "Qué responder si falta un dato o envía imagen",
      icon: <ShieldAlert className="h-4 w-4" />,
      accent: "bg-amber-500/12 text-amber-600 dark:text-amber-400",
    },
    {
      id: "cierres",
      step: 5,
      title: "Cierres y Encuesta",
      subtitle: "Pase a agente humano, despedida y 1–5 estrellas",
      icon: <Flag className="h-4 w-4" />,
      accent: "bg-rose-500/12 text-rose-600 dark:text-rose-400",
    },
  ];

  const activeBranchObj =
    TEMA_BRANCHES.find((b) => b.key === selectedTemaBranch) || TEMA_BRANCHES[0];

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5">
      <div className="max-w-[1360px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* ── COLUMNA IZQUIERDA: 5 BLOQUES CLAROS EN ORDEN ── */}
        <aside className="lg:col-span-4 rounded-2xl border border-border/60 bg-card p-2.5 shadow-xs space-y-1">
          <div className="px-2.5 py-2 border-b border-border/50 mb-1">
            <p className="text-xs font-black text-foreground">Configuración Paso a Paso</p>
            <p className="text-[11px] text-muted-foreground">
              Elige un bloque para editar los textos sin riesgo de romper el flujo.
            </p>
          </div>

          {blocks.map((b) => {
            const isSelected = activeBlock === b.id;
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => setActiveBlock(b.id)}
                className={`w-full flex items-center gap-3 p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                  isSelected
                    ? "bg-brand-500/[0.06] border-brand-500/50 shadow-xs ring-1 ring-brand-500/20"
                    : "bg-transparent border-transparent hover:bg-muted/40"
                }`}
              >
                <div className={`h-8 w-8 rounded-lg grid place-items-center shrink-0 ${b.accent}`}>
                  {b.icon}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-black text-muted-foreground">{b.step}.</span>
                    <span className={`text-xs font-bold truncate ${isSelected ? "text-brand-600 dark:text-brand-400" : "text-foreground"}`}>
                      {b.title}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground truncate">{b.subtitle}</p>
                </div>
              </button>
            );
          })}

          <div className="mt-2 pt-2 border-t border-border/50 px-2.5 py-2 flex items-center gap-2 text-[11px] text-muted-foreground">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
            <span>Las conexiones internas están protegidas automáticamente.</span>
          </div>
        </aside>

        {/* ── COLUMNA DERECHA: FORMULARIO SENCILLO DEL BLOQUE ── */}
        <section className="lg:col-span-8 rounded-2xl border border-border/60 bg-card shadow-xs overflow-hidden">
          {/* ─── BLOQUE 1: SALUDO Y HORARIO ─── */}
          {activeBlock === "saludo" && (
            <div className="p-4 sm:p-5 space-y-5">
              <div className="border-b border-border/50 pb-3">
                <h2 className="text-sm font-black text-foreground">1. Saludo inicial y tiempos</h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Lo primero que lee cualquier persona cuando inicia una conversación.
                </p>
              </div>

              <MessageBox
                label="Mensaje de bienvenida"
                hint="Se envía apenas saluda el cliente"
                value={getMsg(["start"])}
                onChange={(v) => onUpdateNodeIds(["start"], "message", v)}
                rows={4}
                preview
              />

              <MessageBox
                label="Aviso automático de tiempo límite (10 min)"
                hint="Informa al cliente que el chat se cierra si deja de responder"
                value={getMsg(["aviso_autocierre", "aviso_cierre"])}
                onChange={(v) => onUpdateNodeIds(["aviso_autocierre", "aviso_cierre"], "message", v)}
                rows={2}
              />

              {hasAnyNode(["fuera_horario"]) && (
                <MessageBox
                  label="Respuesta fuera de horario laboral"
                  hint="Solo cuando escribe fuera de la jornada configurada"
                  value={getMsg(["fuera_horario"])}
                  onChange={(v) => onUpdateNodeIds(["fuera_horario"], "message", v)}
                  rows={3}
                />
              )}

              <div className="rounded-xl border border-border/60 bg-muted/20 p-3.5 space-y-2.5">
                <div className="flex items-center gap-2">
                  <Clock className="h-3.5 w-3.5 text-brand-500" />
                  <span className="text-xs font-bold text-foreground">Velocidad natural de respuesta</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <label className="flex items-center justify-between gap-2 bg-background border border-border/60 rounded-lg px-3 py-2">
                    <span className="text-muted-foreground">Simular &ldquo;escribiendo...&rdquo; (ms)</span>
                    <input
                      type="number"
                      min={0}
                      max={5000}
                      step={100}
                      value={settings.typingDelayMs}
                      onChange={(e) => onUpdateSettings({ typingDelayMs: Number(e.target.value) })}
                      className="w-20 text-right font-mono font-bold bg-transparent focus:outline-none"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 bg-background border border-border/60 rounded-lg px-3 py-2">
                    <span className="text-muted-foreground">Pausa entre mensajes (ms)</span>
                    <input
                      type="number"
                      min={0}
                      max={5000}
                      step={100}
                      value={settings.betweenMessagesDelayMs}
                      onChange={(e) => onUpdateSettings({ betweenMessagesDelayMs: Number(e.target.value) })}
                      className="w-20 text-right font-mono font-bold bg-transparent focus:outline-none"
                    />
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* ─── BLOQUE 2: DATOS DEL CLIENTE ─── */}
          {activeBlock === "datos" && (
            <div className="p-4 sm:p-5 space-y-4">
              <div className="border-b border-border/50 pb-3">
                <h2 className="text-sm font-black text-foreground">2. Datos que el bot solicita al iniciar</h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  El bot pide en orden el nombre, el correo electrónico y la empresa antes de abrir el caso.
                </p>
              </div>

              {/* Paso 1: Nombre */}
              <div className="rounded-xl border border-border/60 bg-muted/15 p-3.5 space-y-3">
                <p className="text-xs font-black text-violet-600 dark:text-violet-400">Paso A · Pedir Nombre Completo</p>
                <MessageBox
                  label="Pregunta al cliente"
                  value={getMsg(["pedir_nombre"])}
                  onChange={(v) => onUpdateNodeIds(["pedir_nombre"], "message", v)}
                  rows={2}
                />
                {hasAnyNode(["nombre_invalido", "validar_nombre"]) && (
                  <MessageBox
                    label="Si no escribe un nombre válido"
                    value={getMsg(["nombre_invalido"]) || getField("validar_nombre", "errorMessage", "")}
                    onChange={(v) => {
                      onUpdateNodeIds(["nombre_invalido"], "message", v);
                      onUpdateNodeIds(["validar_nombre"], "errorMessage", v);
                    }}
                    rows={2}
                  />
                )}
              </div>

              {/* Paso 2: Correo */}
              <div className="rounded-xl border border-border/60 bg-muted/15 p-3.5 space-y-3">
                <p className="text-xs font-black text-violet-600 dark:text-violet-400">Paso B · Pedir Correo Electrónico</p>
                <MessageBox
                  label="Pregunta al cliente"
                  value={getMsg(["pedir_correo"])}
                  onChange={(v) => onUpdateNodeIds(["pedir_correo"], "message", v)}
                  rows={2}
                />
                {hasAnyNode(["correo_invalido", "validar_correo"]) && (
                  <MessageBox
                    label="Si el correo no es válido"
                    value={getMsg(["correo_invalido"]) || getField("validar_correo", "errorMessage", "")}
                    onChange={(v) => {
                      onUpdateNodeIds(["correo_invalido"], "message", v);
                      onUpdateNodeIds(["validar_correo"], "errorMessage", v);
                    }}
                    rows={2}
                  />
                )}
                {hasAnyNode(["correo_sin"]) && (
                  <MessageBox
                    label="Si responde que no tiene correo"
                    value={getMsg(["correo_sin"])}
                    onChange={(v) => onUpdateNodeIds(["correo_sin"], "message", v)}
                    rows={1}
                  />
                )}
              </div>

              {/* Paso 3: Empresa / Cuenta */}
              <div className="rounded-xl border border-border/60 bg-muted/15 p-3.5 space-y-3">
                <p className="text-xs font-black text-violet-600 dark:text-violet-400">Paso C · Pedir Empresa o Cuenta</p>
                <MessageBox
                  label="Pregunta al cliente"
                  value={getMsg(["pedir_cuenta"])}
                  onChange={(v) => onUpdateNodeIds(["pedir_cuenta"], "message", v)}
                  rows={2}
                />
                {hasAnyNode(["cuenta_invalido"]) && (
                  <MessageBox
                    label="Si no se reconoce la empresa"
                    value={getMsg(["cuenta_invalido"])}
                    onChange={(v) => onUpdateNodeIds(["cuenta_invalido"], "message", v)}
                    rows={2}
                  />
                )}
              </div>
            </div>
          )}

          {/* ─── BLOQUE 3: MENÚ Y TEMAS ─── */}
          {activeBlock === "menu" && (
            <div className="p-4 sm:p-5 space-y-5">
              <div className="border-b border-border/50 pb-3">
                <h2 className="text-sm font-black text-foreground">3. Menú de opciones y preguntas por tema</h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Configura las opciones del menú de WhatsApp y qué pregunta según lo que elija el cliente.
                </p>
              </div>

              <MessageBox
                label="Pregunta principal del menú"
                value={getMsg(["menu_temas"])}
                onChange={(v) => onUpdateNodeIds(["menu_temas"], "message", v)}
                rows={2}
                preview
              />

              {/* Opciones editables */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-foreground">Opciones disponibles en la lista</label>
                  <button
                    type="button"
                    onClick={() => onUpdateNodeIds(["menu_temas"], "menuOptions", [...menuOptions, ""])}
                    className="inline-flex items-center gap-1 text-xs font-bold text-brand-600 dark:text-brand-400 hover:underline cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" /> Agregar opción
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {menuOptions.map((opt, idx) => (
                    <div key={idx} className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-border bg-muted/20">
                      <span className="text-[11px] font-mono font-bold text-muted-foreground w-4">{idx + 1}.</span>
                      <input
                        value={opt}
                        onChange={(e) => {
                          const next = [...menuOptions];
                          next[idx] = e.target.value;
                          onUpdateNodeIds(["menu_temas"], "menuOptions", next);
                        }}
                        placeholder="Ej. Configuraciones"
                        className="flex-1 bg-transparent text-xs font-semibold focus:outline-none min-w-0"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateNodeIds(
                            ["menu_temas"],
                            "menuOptions",
                            menuOptions.filter((_, i) => i !== idx)
                          );
                        }}
                        className="text-muted-foreground hover:text-rose-500 cursor-pointer"
                        title="Quitar opción"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Editor unificado de preguntas técnicas por tema */}
              <div className="rounded-xl border border-border/60 bg-muted/15 p-3.5 space-y-3">
                <div className="space-y-2">
                  <label className="text-xs font-black text-cyan-700 dark:text-cyan-400 block">
                    Preguntas según el tema elegido
                  </label>
                  <div className="flex flex-wrap gap-1">
                    {TEMA_BRANCHES.map((b) => (
                      <button
                        key={b.key}
                        type="button"
                        onClick={() => setSelectedTemaBranch(b.key)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                          selectedTemaBranch === b.key
                            ? "bg-cyan-600 text-white"
                            : "bg-background border border-border/60 text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {b.label}
                      </button>
                    ))}
                  </div>
                </div>

                {activeBranchObj.marcaIds.length > 0 && (
                  <MessageBox
                    label="Al pedir la marca del equipo"
                    value={getMsg([...activeBranchObj.marcaIds])}
                    onChange={(v) => onUpdateNodeIds([...activeBranchObj.marcaIds], "message", v)}
                    rows={2}
                  />
                )}

                {activeBranchObj.modeloIds.length > 0 && (
                  <MessageBox
                    label="Al pedir el modelo del equipo"
                    value={getMsg([...activeBranchObj.modeloIds])}
                    onChange={(v) => onUpdateNodeIds([...activeBranchObj.modeloIds], "message", v)}
                    rows={2}
                  />
                )}

                {activeBranchObj.etiquetaIds.length > 0 && hasAnyNode([...activeBranchObj.etiquetaIds]) && (
                  <MessageBox
                    label="Al pedir fotografía de etiqueta / XML"
                    value={getMsg([...activeBranchObj.etiquetaIds])}
                    onChange={(v) => onUpdateNodeIds([...activeBranchObj.etiquetaIds], "message", v)}
                    rows={2}
                  />
                )}

                {activeBranchObj.descIds.length > 0 && hasAnyNode([...activeBranchObj.descIds]) && (
                  <MessageBox
                    label="Al pedir descripción del problema"
                    value={getMsg([...activeBranchObj.descIds])}
                    onChange={(v) => onUpdateNodeIds([...activeBranchObj.descIds], "message", v)}
                    rows={2}
                  />
                )}
              </div>
            </div>
          )}

          {/* ─── BLOQUE 4: ERRORES Y FOTOS ─── */}
          {activeBlock === "errores" && (
            <div className="p-4 sm:p-5 space-y-4">
              <div className="border-b border-border/50 pb-3">
                <h2 className="text-sm font-black text-foreground">4. Mensajes cuando hay errores o llegan imágenes</h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Respuestas automáticas si un equipo no aparece en el catálogo o si el cliente manda una foto antes de tiempo.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {hasAnyNode(["marca_invalido"]) && (
                  <MessageBox
                    label="Si escribe una marca inválida"
                    value={getMsg(["marca_invalido"])}
                    onChange={(v) => onUpdateNodeIds(["marca_invalido"], "message", v)}
                    rows={2}
                  />
                )}
                {hasAnyNode(["modelo_invalido"]) && (
                  <MessageBox
                    label="Si escribe un modelo inválido"
                    value={getMsg(["modelo_invalido"])}
                    onChange={(v) => onUpdateNodeIds(["modelo_invalido"], "message", v)}
                    rows={2}
                  />
                )}
              </div>

              {hasAnyNode(["marca_no_encontrada"]) && (
                <MessageBox
                  label="Si la marca no es distribuida por Sekunet"
                  value={getMsg(["marca_no_encontrada"])}
                  onChange={(v) => onUpdateNodeIds(["marca_no_encontrada"], "message", v)}
                  rows={3}
                />
              )}

              {hasAnyNode(["verificar_retry_img", "verificar_retry_xml"]) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2 border-t border-border/50">
                  <MessageBox
                    label="Si la foto de etiqueta sale borrosa"
                    value={getMsg(["verificar_retry_img"])}
                    onChange={(v) => onUpdateNodeIds(["verificar_retry_img"], "message", v)}
                    rows={2}
                  />
                  <MessageBox
                    label="Si falta o falla el archivo XML (Hikvision)"
                    value={getMsg(["verificar_retry_xml"])}
                    onChange={(v) => onUpdateNodeIds(["verificar_retry_xml"], "message", v)}
                    rows={2}
                  />
                </div>
              )}

              {hasAnyNode(["ack_img_nombre", "ack_img_correo", "ack_img_cuenta"]) && (
                <div className="rounded-xl border border-border/60 bg-muted/15 p-3.5 space-y-3">
                  <p className="text-xs font-black text-amber-700 dark:text-amber-400">
                    Si el cliente envía una foto cuando el bot aún esperaba texto
                  </p>
                  <MessageBox
                    label="Mientras se le pide el nombre"
                    value={getMsg(["ack_img_nombre"])}
                    onChange={(v) => onUpdateNodeIds(["ack_img_nombre"], "message", v)}
                    rows={1}
                  />
                  <MessageBox
                    label="Mientras se le pide el correo"
                    value={getMsg(["ack_img_correo"])}
                    onChange={(v) => onUpdateNodeIds(["ack_img_correo"], "message", v)}
                    rows={1}
                  />
                  <MessageBox
                    label="Mientras se le pide la empresa"
                    value={getMsg(["ack_img_cuenta"])}
                    onChange={(v) => onUpdateNodeIds(["ack_img_cuenta"], "message", v)}
                    rows={1}
                  />
                </div>
              )}
            </div>
          )}

          {/* ─── BLOQUE 5: CIERRES Y ENCUESTA ─── */}
          {activeBlock === "cierres" && (
            <div className="p-4 sm:p-5 space-y-4">
              <div className="border-b border-border/50 pb-3">
                <h2 className="text-sm font-black text-foreground">5. Transferencia a agente, cierres y encuesta</h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Lo último que envía el bot al pasar la conversación a soporte humano o cerrarla.
                </p>
              </div>

              <MessageBox
                label="Mensaje al transferir con un agente humano"
                hint="Aplica a todos los flujos al terminar la recolección"
                value={getMsg(["t1_escalar", "esc_inm", "escalar"])}
                onChange={(v) =>
                  onUpdateNodeIds(
                    [
                      "esc_inm",
                      "escalar",
                      "t1_escalar",
                      "t2_escalar",
                      "t3_escalar",
                      "t4_escalar",
                      "t5_escalar",
                      "t6_escalar",
                      "t7_escalar",
                      "modelo_escalar",
                      "verificar_escalar_pendiente",
                      "verificar_img_pendiente",
                      "verificar_xml_pendiente",
                    ],
                    "message",
                    v
                  )
                }
                rows={2}
                preview
              />

              <MessageBox
                label="Despedida al cerrar conversación"
                value={getMsg(["cerrar"])}
                onChange={(v) => onUpdateNodeIds(["cerrar"], "message", v)}
                rows={2}
              />

              {hasAnyNode(["ventas"]) && (
                <MessageBox
                  label="Si el cliente elige Ventas"
                  value={getMsg(["ventas"])}
                  onChange={(v) => onUpdateNodeIds(["ventas"], "message", v)}
                  rows={2}
                />
              )}

              {hasAnyNode(["nombre_cierre", "correo_cierre", "cuenta_cierre"]) && (
                <MessageBox
                  label="Si excede los reintentos permitidos (2 errores seguidos)"
                  value={getMsg(["nombre_cierre", "correo_cierre", "cuenta_cierre", "tema_cierre", "marca_cierre"])}
                  onChange={(v) =>
                    onUpdateNodeIds(
                      ["nombre_cierre", "correo_cierre", "cuenta_cierre", "tema_cierre", "marca_cierre"],
                      "message",
                      v
                    )
                  }
                  rows={2}
                />
              )}

              {hasAnyNode(["pedir_calificacion", "agradecer_calificacion"]) && (
                <div className="rounded-xl border border-border/60 bg-muted/15 p-3.5 space-y-3">
                  <p className="text-xs font-black text-rose-600 dark:text-rose-400">
                    Encuesta de satisfacción (1 al 5)
                  </p>
                  <MessageBox
                    label="Pregunta de la encuesta"
                    value={getMsg(["pedir_calificacion"])}
                    onChange={(v) => onUpdateNodeIds(["pedir_calificacion"], "message", v)}
                    rows={2}
                  />
                  <MessageBox
                    label="Agradecimiento tras responder"
                    value={getMsg(["agradecer_calificacion"])}
                    onChange={(v) => onUpdateNodeIds(["agradecer_calificacion"], "message", v)}
                    rows={1}
                  />
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
