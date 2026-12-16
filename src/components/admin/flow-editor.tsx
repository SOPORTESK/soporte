"use client";

import { useCallback, useEffect, useState, useMemo, useRef } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  Handle,
  Position,
  type Node,
  type Edge,
  type Connection,
  type NodeTypes,
  type OnConnect,
  BackgroundVariant,
  ConnectionMode,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  Workflow,
  Save,
  Play,
  Plus,
  Trash2,
  MessageSquare,
  HelpCircle,
  GitBranch,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Settings2,
  ListOrdered,
  Loader2,
  FlaskConical,
  Power,
  Bot,
  X,
  Search,
  ArrowRight,
  LayoutList,
  Network,
  Sparkles,
  Link2,
} from "lucide-react";
import { toast } from "sonner";
import { TestBotChat } from "./test-bot-chat";
import { SimpleFlowBuilder } from "./simple-flow-builder";

// ─── Tipos de nodos del flujo ────────────────────────────────────────────────
type FlowNodeData = {
  label: string;
  nodeType: "start" | "message" | "ask_data" | "condition" | "menu" | "validate" | "escalate" | "close" | "llm";
  message?: string;
  dataType?: "nombre" | "correo" | "cuenta" | "marca" | "modelo" | "tema" | "descripcion" | "etiqueta" | "libre";
  validationType?: "texto" | "email" | "nombre_propio" | "inventario_marca" | "inventario_modelo" | "libre";
  errorMessage?: string;
  maxRetries?: number;
  onMaxRetries?: "close" | "escalate";
  menuOptions?: string[];
  conditionField?: string;
  conditionOperator?: "equals" | "contains" | "not_equals" | "is_empty" | "is_not_empty";
  conditionValue?: string;
  systemPrompt?: string;
  [key: string]: unknown;
};

type PaletteMeta = {
  type: FlowNodeData["nodeType"];
  label: string;
  friendlyLabel: string;
  desc: string;
  category: "mensajes" | "datos" | "decisiones" | "cierre";
  badgeCls: string;
  iconBg: string;
  icon: React.ReactNode;
};

const NODE_META: PaletteMeta[] = [
  {
    type: "start",
    label: "Inicio",
    friendlyLabel: "Bienvenida",
    desc: "Primer mensaje cuando el cliente escribe",
    category: "mensajes",
    badgeCls: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/25",
    iconBg: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
    icon: <Play className="h-3.5 w-3.5" />,
  },
  {
    type: "message",
    label: "Mensaje",
    friendlyLabel: "Mensaje",
    desc: "Envía un aviso o texto informativo",
    category: "mensajes",
    badgeCls: "bg-blue-500/12 text-blue-700 dark:text-blue-400 border-blue-500/25",
    iconBg: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
    icon: <MessageSquare className="h-3.5 w-3.5" />,
  },
  {
    type: "ask_data",
    label: "Pedir dato",
    friendlyLabel: "Preguntar dato",
    desc: "Solicita nombre, correo, marca o problema",
    category: "datos",
    badgeCls: "bg-violet-500/12 text-violet-700 dark:text-violet-400 border-violet-500/25",
    iconBg: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
    icon: <HelpCircle className="h-3.5 w-3.5" />,
  },
  {
    type: "validate",
    label: "Validar",
    friendlyLabel: "Verificar respuesta",
    desc: "Comprueba si el dato es válido antes de seguir",
    category: "datos",
    badgeCls: "bg-teal-500/12 text-teal-700 dark:text-teal-400 border-teal-500/25",
    iconBg: "bg-teal-500/15 text-teal-600 dark:text-teal-400",
    icon: <CheckCircle2 className="h-3.5 w-3.5" />,
  },
  {
    type: "menu",
    label: "Menú opciones",
    friendlyLabel: "Menú de opciones",
    desc: "Muestra botones o lista de temas a elegir",
    category: "decisiones",
    badgeCls: "bg-cyan-500/12 text-cyan-700 dark:text-cyan-400 border-cyan-500/25",
    iconBg: "bg-cyan-500/15 text-cyan-600 dark:text-cyan-400",
    icon: <ListOrdered className="h-3.5 w-3.5" />,
  },
  {
    type: "condition",
    label: "Condición",
    friendlyLabel: "Decisión (Si / No)",
    desc: "Cambia el camino según lo que respondió el cliente",
    category: "decisiones",
    badgeCls: "bg-amber-500/12 text-amber-700 dark:text-amber-400 border-amber-500/25",
    iconBg: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
    icon: <GitBranch className="h-3.5 w-3.5" />,
  },
  {
    type: "llm",
    label: "Supervisor LLM",
    friendlyLabel: "Análisis con IA",
    desc: "La IA decide si resuelve o pasa a humano",
    category: "decisiones",
    badgeCls: "bg-fuchsia-500/12 text-fuchsia-700 dark:text-fuchsia-400 border-fuchsia-500/25",
    iconBg: "bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-400",
    icon: <Sparkles className="h-3.5 w-3.5" />,
  },
  {
    type: "escalate",
    label: "Escalar",
    friendlyLabel: "Pasar a agente",
    desc: "Transfiere el chat a un técnico humano",
    category: "cierre",
    badgeCls: "bg-orange-500/12 text-orange-700 dark:text-orange-400 border-orange-500/25",
    iconBg: "bg-orange-500/15 text-orange-600 dark:text-orange-400",
    icon: <AlertTriangle className="h-3.5 w-3.5" />,
  },
  {
    type: "close",
    label: "Cerrar",
    friendlyLabel: "Finalizar chat",
    desc: "Envía despedida y cierra la conversación",
    category: "cierre",
    badgeCls: "bg-rose-500/12 text-rose-700 dark:text-rose-400 border-rose-500/25",
    iconBg: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
    icon: <XCircle className="h-3.5 w-3.5" />,
  },
];

function getNodeMeta(nodeType: FlowNodeData["nodeType"]): PaletteMeta {
  return NODE_META.find((m) => m.type === nodeType) || NODE_META[1];
}

// ─── Nodo personalizado para Pizarra ─────────────────────────────────────────
function FlowNode({ data, selected }: { id: string; data: FlowNodeData; selected?: boolean }) {
  const meta = getNodeMeta(data.nodeType);
  const colorMap: Record<string, string> = {
    start: "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30",
    message: "border-blue-500 bg-blue-50 dark:bg-blue-950/30",
    ask_data: "border-violet-500 bg-violet-50 dark:bg-violet-950/30",
    condition: "border-amber-500 bg-amber-50 dark:bg-amber-950/30",
    menu: "border-cyan-500 bg-cyan-50 dark:bg-cyan-950/30",
    validate: "border-teal-500 bg-teal-50 dark:bg-teal-950/30",
    escalate: "border-orange-500 bg-orange-50 dark:bg-orange-950/30",
    close: "border-red-500 bg-red-50 dark:bg-red-950/30",
    llm: "border-fuchsia-500 bg-fuchsia-50 dark:bg-fuchsia-950/30",
  };

  return (
    <div
      className={`min-w-[200px] max-w-[250px] rounded-xl border-2 px-3 py-2.5 shadow-sm transition-all ${
        colorMap[data.nodeType] || "border-border bg-card"
      } ${selected ? "ring-2 ring-brand-500 ring-offset-2 shadow-md" : ""}`}
    >
      <div className="flex items-center gap-1.5 mb-1">
        <span className="text-muted-foreground">{meta.icon}</span>
        <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          {meta.friendlyLabel}
        </span>
      </div>
      <p className="text-xs font-bold text-foreground line-clamp-2">{data.label}</p>
      {data.message && (
        <p className="text-[11px] text-muted-foreground mt-1 line-clamp-2 italic">
          &ldquo;{data.message}&rdquo;
        </p>
      )}
      <Handle type="source" position={Position.Bottom} id="source" style={{ bottom: -6 }} />
      <Handle type="target" position={Position.Top} id="target" style={{ top: -6 }} />
    </div>
  );
}

const nodeTypes: NodeTypes = {
  flowNode: FlowNode,
};

// ─── Orden conversacional (BFS desde start + orden Y/X restante) ──────────
function orderFlowNodes(nodes: Node[], edges: Edge[]): Node[] {
  if (nodes.length === 0) return [];
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const adj = new Map<string, string[]>();
  edges.forEach((e) => {
    if (!adj.has(e.source)) adj.set(e.source, []);
    adj.get(e.source)!.push(e.target);
  });

  const visited = new Set<string>();
  const ordered: Node[] = [];
  const startNode =
    nodes.find((n) => (n.data as FlowNodeData)?.nodeType === "start") ||
    [...nodes].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)[0];

  const queue: string[] = startNode ? [startNode.id] : [];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (visited.has(curr)) continue;
    const node = nodeMap.get(curr);
    if (!node) continue;
    visited.add(curr);
    ordered.push(node);
    const nexts = adj.get(curr) || [];
    nexts.forEach((nx) => {
      if (!visited.has(nx)) queue.push(nx);
    });
  }

  const remaining = nodes
    .filter((n) => !visited.has(n.id))
    .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);

  return [...ordered, ...remaining];
}

// ─── Componente principal ────────────────────────────────────────────────────
export function FlowEditor() {
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [flowName, setFlowName] = useState("Flujo WhatsApp por defecto");
  const [flowId, setFlowId] = useState<string | null>(null);

  // Modo principal: "simple" (5 bloques a prueba de errores) vs "guided" / "canvas" (avanzado)
  const [editorMode, setEditorMode] = useState<"simple" | "guided" | "canvas">("simple");
  const [showPalette, setShowPalette] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<"todos" | "mensajes" | "datos" | "decisiones" | "cierre">("todos");
  const [stepSearch, setStepSearch] = useState("");
  const [showTestBot, setShowTestBot] = useState(false);

  const [iaActiva, setIaActiva] = useState(false);
  const [iaLoading, setIaLoading] = useState(false);
  const [settings, setSettings] = useState({
    typingDelayMs: 800,
    betweenMessagesDelayMs: 600,
  });
  const nodeIdCounter = useRef(0);

  // Cargar flujo desde BD
  useEffect(() => {
    async function loadFlow() {
      try {
        fetch("/api/admin/ia-mode")
          .then((r) => r.json())
          .then((d) => setIaActiva(Boolean(d.ia_activa)))
          .catch(() => {});

        const res = await fetch("/api/admin/flow-configs", { cache: "no-store" });
        const data = await res.json();
        if (data.flow) {
          setFlowId(data.flow.id);
          setFlowName(data.flow.nombre);
          if (data.flow.flow_data?.nodes?.length > 0) {
            const loadedNodes: Node[] = data.flow.flow_data.nodes;
            const loadedEdges: Edge[] = data.flow.flow_data.edges || [];
            setNodes(loadedNodes);
            setEdges(loadedEdges);
            const ordered = orderFlowNodes(loadedNodes, loadedEdges);
            if (ordered[0]) setSelectedNodeId(ordered[0].id);
            if (data.flow.flow_data?.settings) {
              setSettings((prev) => ({ ...prev, ...data.flow.flow_data.settings }));
            }
          } else {
            const defaultNodes: Node[] = [
              {
                id: "start",
                type: "flowNode",
                position: { x: 400, y: 0 },
                data: {
                  label: "Bienvenida inicial",
                  nodeType: "start",
                  message:
                    "Bienvenido al soporte técnico de Sekunet.\n\nSoy el Asistente Virtual y con gusto le brindaré asistencia.\n\nAntes de comenzar, necesito registrar algunos datos para atender su solicitud.",
                } as FlowNodeData,
              },
              {
                id: "pedir_nombre",
                type: "flowNode",
                position: { x: 400, y: 120 },
                data: {
                  label: "Pedir nombre completo",
                  nodeType: "ask_data",
                  dataType: "nombre",
                  message: "Para comenzar, ¿me podría indicar su nombre completo?",
                  maxRetries: 2,
                  onMaxRetries: "close",
                } as FlowNodeData,
              },
              {
                id: "validar_nombre",
                type: "flowNode",
                position: { x: 400, y: 240 },
                data: {
                  label: "Validar nombre",
                  nodeType: "validate",
                  validationType: "nombre_propio",
                  errorMessage: "No reconocí un nombre completo. Por favor indíqueme su nombre y apellido (ej: María Chaves).",
                  maxRetries: 2,
                  onMaxRetries: "close",
                } as FlowNodeData,
              },
              {
                id: "pedir_correo",
                type: "flowNode",
                position: { x: 400, y: 360 },
                data: {
                  label: "Pedir correo electrónico",
                  nodeType: "ask_data",
                  dataType: "correo",
                  message: "Por favor, indíquenos su correo electrónico para poder contactarle.",
                  maxRetries: 2,
                  onMaxRetries: "close",
                } as FlowNodeData,
              },
              {
                id: "validar_correo",
                type: "flowNode",
                position: { x: 400, y: 480 },
                data: {
                  label: "Validar correo",
                  nodeType: "validate",
                  validationType: "email",
                  errorMessage: "El correo ingresado no tiene un formato válido. Por favor, escriba su correo electrónico real.",
                  maxRetries: 2,
                  onMaxRetries: "close",
                } as FlowNodeData,
              },
              {
                id: "pedir_cuenta",
                type: "flowNode",
                position: { x: 400, y: 600 },
                data: {
                  label: "Pedir empresa o cuenta",
                  nodeType: "ask_data",
                  dataType: "cuenta",
                  message: "¿A qué empresa o cuenta afiliada a Sekunet pertenece?",
                  maxRetries: 2,
                  onMaxRetries: "close",
                } as FlowNodeData,
              },
              {
                id: "aviso_cierre",
                type: "flowNode",
                position: { x: 400, y: 720 },
                data: {
                  label: "Aviso de autocierre",
                  nodeType: "message",
                  message:
                    "Le informamos que, si no recibimos respuesta en los próximos 10 minutos, la conversación se cerrará automáticamente.",
                } as FlowNodeData,
              },
              {
                id: "menu_temas",
                type: "flowNode",
                position: { x: 400, y: 840 },
                data: {
                  label: "Menú de temas",
                  nodeType: "menu",
                  message: "¿En relación a qué tema sería su consulta?",
                  menuOptions: ["Configuraciones", "Consultas Técnicas", "Garantías", "Soporte de Equipos", "Ventas", "Otro"],
                } as FlowNodeData,
              },
              {
                id: "cond_tema",
                type: "flowNode",
                position: { x: 400, y: 980 },
                data: {
                  label: "¿Tema es Otro?",
                  nodeType: "condition",
                  conditionField: "tema",
                  conditionOperator: "equals",
                  conditionValue: "Otro",
                } as FlowNodeData,
              },
              {
                id: "pedir_descripcion",
                type: "flowNode",
                position: { x: 100, y: 1120 },
                data: {
                  label: "Pedir descripción",
                  nodeType: "ask_data",
                  dataType: "descripcion",
                  message: "Por favor, describa brevemente el inconveniente o consulta que tiene.",
                  maxRetries: 2,
                  onMaxRetries: "escalate",
                } as FlowNodeData,
              },
              {
                id: "pedir_marca",
                type: "flowNode",
                position: { x: 700, y: 1120 },
                data: {
                  label: "Pedir marca",
                  nodeType: "ask_data",
                  dataType: "marca",
                  message: "Por favor, indíquenos la marca del equipo.",
                  maxRetries: 2,
                  onMaxRetries: "close",
                } as FlowNodeData,
              },
              {
                id: "validar_marca",
                type: "flowNode",
                position: { x: 700, y: 1240 },
                data: {
                  label: "Validar marca en inventario",
                  nodeType: "validate",
                  validationType: "inventario_marca",
                  errorMessage: "La marca indicada no corresponde a un equipo distribuido por Sekunet.",
                  maxRetries: 2,
                  onMaxRetries: "close",
                } as FlowNodeData,
              },
              {
                id: "pedir_modelo",
                type: "flowNode",
                position: { x: 700, y: 1360 },
                data: {
                  label: "Pedir modelo",
                  nodeType: "ask_data",
                  dataType: "modelo",
                  message: "¿Nos podría indicar el modelo del equipo, por favor?",
                  maxRetries: 2,
                  onMaxRetries: "escalate",
                } as FlowNodeData,
              },
              {
                id: "validar_modelo",
                type: "flowNode",
                position: { x: 700, y: 1480 },
                data: {
                  label: "Validar modelo en inventario",
                  nodeType: "validate",
                  validationType: "inventario_modelo",
                  errorMessage: "No encontramos ese modelo en nuestro inventario. ¿Podría verificar el modelo?",
                  maxRetries: 2,
                  onMaxRetries: "escalate",
                } as FlowNodeData,
              },
              {
                id: "pedir_etiqueta",
                type: "flowNode",
                position: { x: 700, y: 1600 },
                data: {
                  label: "Pedir foto de etiqueta",
                  nodeType: "ask_data",
                  dataType: "etiqueta",
                  message: "Por favor, adjunte una imagen clara y legible de la etiqueta del equipo.",
                  maxRetries: 2,
                  onMaxRetries: "escalate",
                } as FlowNodeData,
              },
              {
                id: "supervisor_llm",
                type: "flowNode",
                position: { x: 400, y: 1720 },
                data: {
                  label: "Supervisor LLM",
                  nodeType: "llm",
                  systemPrompt: "Eres el supervisor del bot de Sekunet. Analiza la conversación y determina si el problema puede resolverse remotamente o requiere escalamiento a un técnico.",
                } as FlowNodeData,
              },
              {
                id: "escalar",
                type: "flowNode",
                position: { x: 200, y: 1860 },
                data: {
                  label: "Escalar a agente humano",
                  nodeType: "escalate",
                  message: "Agradecemos su preferencia. En un momento será atendido por uno de nuestros agentes.",
                } as FlowNodeData,
              },
              {
                id: "cerrar",
                type: "flowNode",
                position: { x: 600, y: 1860 },
                data: {
                  label: "Cerrar conversación",
                  nodeType: "close",
                  message: "Gracias por contactar a Sekunet. Si tiene alguna otra consulta, no dude en escribirnos. ¡Que tenga un excelente día!",
                } as FlowNodeData,
              },
            ];

            const defaultEdges: Edge[] = [
              { id: "e_start_nombre", source: "start", target: "pedir_nombre", animated: true, style: { stroke: "#6366f1", strokeWidth: 2 } },
              { id: "e_nombre_validar", source: "pedir_nombre", target: "validar_nombre", animated: true, style: { stroke: "#6366f1", strokeWidth: 2 } },
              { id: "e_validar_correo", source: "validar_nombre", target: "pedir_correo", animated: true, style: { stroke: "#6366f1", strokeWidth: 2 } },
              { id: "e_correo_validar", source: "pedir_correo", target: "validar_correo", animated: true, style: { stroke: "#6366f1", strokeWidth: 2 } },
              { id: "e_validar_cuenta", source: "validar_correo", target: "pedir_cuenta", animated: true, style: { stroke: "#6366f1", strokeWidth: 2 } },
              { id: "e_cuenta_aviso", source: "pedir_cuenta", target: "aviso_cierre", animated: true, style: { stroke: "#6366f1", strokeWidth: 2 } },
              { id: "e_aviso_temas", source: "aviso_cierre", target: "menu_temas", animated: true, style: { stroke: "#6366f1", strokeWidth: 2 } },
              { id: "e_temas_cond", source: "menu_temas", target: "cond_tema", animated: true, style: { stroke: "#6366f1", strokeWidth: 2 } },
              { id: "e_cond_otro", source: "cond_tema", target: "pedir_descripcion", animated: true, label: "Otro", style: { stroke: "#f59e0b", strokeWidth: 2 } },
              { id: "e_cond_marca", source: "cond_tema", target: "pedir_marca", animated: true, label: "No Otro", style: { stroke: "#10b981", strokeWidth: 2 } },
              { id: "e_marca_validar", source: "pedir_marca", target: "validar_marca", animated: true, style: { stroke: "#6366f1", strokeWidth: 2 } },
              { id: "e_validar_modelo", source: "validar_marca", target: "pedir_modelo", animated: true, style: { stroke: "#6366f1", strokeWidth: 2 } },
              { id: "e_modelo_validar", source: "pedir_modelo", target: "validar_modelo", animated: true, style: { stroke: "#6366f1", strokeWidth: 2 } },
              { id: "e_validar_etiqueta", source: "validar_modelo", target: "pedir_etiqueta", animated: true, style: { stroke: "#6366f1", strokeWidth: 2 } },
              { id: "e_etiqueta_llm", source: "pedir_etiqueta", target: "supervisor_llm", animated: true, style: { stroke: "#6366f1", strokeWidth: 2 } },
              { id: "e_desc_llm", source: "pedir_descripcion", target: "supervisor_llm", animated: true, style: { stroke: "#6366f1", strokeWidth: 2 } },
              { id: "e_llm_escalar", source: "supervisor_llm", target: "escalar", animated: true, label: "Escalable", style: { stroke: "#f97316", strokeWidth: 2 } },
              { id: "e_llm_cerrar", source: "supervisor_llm", target: "cerrar", animated: true, label: "Resuelto", style: { stroke: "#ef4444", strokeWidth: 2 } },
            ];

            setNodes(defaultNodes);
            setEdges(defaultEdges);
            setSelectedNodeId("start");
          }
        }
      } catch (e) {
        console.error("Error loading flow:", e);
      } finally {
        setLoading(false);
      }
    }
    loadFlow();
  }, [setNodes, setEdges]);

  const orderedNodes = useMemo(() => orderFlowNodes(nodes, edges), [nodes, edges]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) || null,
    [nodes, selectedNodeId]
  );

  const filteredSteps = useMemo(() => {
    return orderedNodes.filter((n) => {
      const nd = n.data as FlowNodeData;
      const meta = getNodeMeta(nd.nodeType);
      if (categoryFilter !== "todos" && meta.category !== categoryFilter) return false;
      if (!stepSearch.trim()) return true;
      const q = stepSearch.toLowerCase();
      return (
        (nd.label || "").toLowerCase().includes(q) ||
        (nd.message || "").toLowerCase().includes(q) ||
        meta.friendlyLabel.toLowerCase().includes(q)
      );
    });
  }, [orderedNodes, categoryFilter, stepSearch]);

  const onConnect: OnConnect = useCallback(
    (params: Connection) =>
      setEdges((eds) => addEdge({ ...params, animated: true, style: { stroke: "#6366f1", strokeWidth: 2 } }, eds)),
    [setEdges]
  );

  const onNodeClick = useCallback((_: React.MouseEvent, node: Node) => {
    setSelectedNodeId(node.id);
  }, []);

  const addNode = (type: FlowNodeData["nodeType"], connectFromId?: string) => {
    nodeIdCounter.current += 1;
    const id = `node_${Date.now()}_${nodeIdCounter.current}`;
    const meta = getNodeMeta(type);
    const parentNode = connectFromId ? nodes.find((n) => n.id === connectFromId) : null;
    const newNode: Node = {
      id,
      type: "flowNode",
      position: parentNode
        ? { x: parentNode.position.x, y: parentNode.position.y + 130 }
        : { x: 400, y: 120 + nodes.length * 110 },
      data: {
        label: meta.friendlyLabel,
        nodeType: type,
        message: "",
        maxRetries: 2,
        onMaxRetries: "escalate",
      } as FlowNodeData,
    };

    setNodes((nds) => [...nds, newNode]);
    if (connectFromId) {
      setEdges((eds) => [
        ...eds,
        {
          id: `e_${connectFromId}_${id}`,
          source: connectFromId,
          target: id,
          animated: true,
          style: { stroke: "#6366f1", strokeWidth: 2 },
        },
      ]);
    }
    setSelectedNodeId(id);
    setShowAddMenu(false);
    toast.success(`Paso "${meta.friendlyLabel}" agregado`);
  };

  const deleteNode = (id: string) => {
    const remaining = nodes.filter((n) => n.id !== id);
    setNodes(remaining);
    setEdges((eds) => eds.filter((e) => e.source !== id && e.target !== id));
    setSelectedNodeId(remaining[0]?.id || null);
    toast.success("Paso eliminado");
  };

  const updateNodeData = (id: string, key: string, value: unknown) => {
    setNodes((nds) =>
      nds.map((n) => (n.id === id ? { ...n, data: { ...n.data, [key]: value } } : n))
    );
  };

  const updateMultipleNodeIds = (ids: string[], key: string, value: unknown) => {
    const idSet = new Set(ids);
    setNodes((nds) =>
      nds.map((n) => (idSet.has(n.id) ? { ...n, data: { ...n.data, [key]: value } } : n))
    );
  };

  const addConnection = (sourceId: string, targetId: string, label?: string) => {
    if (!targetId || sourceId === targetId) return;
    const newEdge: Edge = {
      id: `e_${sourceId}_${targetId}_${Date.now()}`,
      source: sourceId,
      target: targetId,
      animated: true,
      ...(label ? { label } : {}),
      style: { stroke: "#6366f1", strokeWidth: 2 },
    };
    setEdges((eds) => [...eds, newEdge]);
  };

  const updateEdgeTargetOrLabel = (edgeId: string, patch: { target?: string; label?: string }) => {
    setEdges((eds) =>
      eds.map((e) =>
        e.id === edgeId
          ? {
              ...e,
              ...(patch.target !== undefined ? { target: patch.target } : {}),
              ...(patch.label !== undefined ? { label: patch.label || undefined } : {}),
            }
          : e
      )
    );
  };

  const removeEdge = (edgeId: string) => {
    setEdges((eds) => eds.filter((e) => e.id !== edgeId));
  };

  const saveFlow = async () => {
    setSaving(true);
    setSaved(false);
    try {
      const res = await fetch("/api/admin/flow-configs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: flowId,
          nombre: flowName,
          flow_data: { nodes, edges, settings },
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.flow?.id) setFlowId(data.flow.id);
        setSaved(true);
        toast.success("Flujo guardado correctamente");
        setTimeout(() => setSaved(false), 2500);
      } else {
        toast.error("No se pudo guardar el flujo");
      }
    } catch (e) {
      console.error("Error saving flow:", e);
      toast.error("Error de conexión al guardar");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader2 className="h-7 w-7 animate-spin text-brand-600" />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-background">
      {/* ── HEADER COMPACTO CON CAMBIO DE MODO GUIADO / PIZARRA ── */}
      <header className="shrink-0 border-b border-border/70 bg-card/90 backdrop-blur-sm px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div className="h-8 w-8 rounded-xl bg-brand-500/12 border border-brand-500/25 text-brand-600 dark:text-brand-400 grid place-items-center shrink-0">
            <Workflow className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <input
              value={flowName}
              onChange={(e) => setFlowName(e.target.value)}
              className="text-sm sm:text-base font-black bg-transparent border-none outline-none focus:ring-0 text-foreground w-full truncate"
              aria-label="Nombre del flujo"
            />
            <p className="text-[11px] text-muted-foreground hidden sm:block">
              {editorMode === "simple"
                ? "Configuración guiada en 5 bloques simples"
                : `${nodes.length} pasos internos · Vista técnica`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {/* Selector Modo Fácil vs Avanzado */}
          <div className="inline-flex items-center p-0.5 rounded-xl border border-border/70 bg-muted/40">
            <button
              type="button"
              onClick={() => setEditorMode("simple")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                editorMode === "simple"
                  ? "bg-card text-foreground shadow-xs border border-border/60"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 text-brand-500" />
              <span>Fácil</span>
            </button>
            <button
              type="button"
              onClick={() => setEditorMode("guided")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                editorMode === "guided"
                  ? "bg-card text-foreground shadow-xs border border-border/60"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <LayoutList className="h-3.5 w-3.5" />
              <span>Pasos</span>
            </button>
            <button
              type="button"
              onClick={() => setEditorMode("canvas")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                editorMode === "canvas"
                  ? "bg-card text-foreground shadow-xs border border-border/60"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Network className="h-3.5 w-3.5" />
              <span>Pizarra</span>
            </button>
          </div>

          {editorMode !== "simple" && (
            <button
              type="button"
              onClick={() => setShowSettings(!showSettings)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                showSettings
                  ? "bg-muted border-border text-foreground"
                  : "border-border/60 bg-background text-muted-foreground hover:text-foreground hover:bg-muted/50"
              }`}
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Tiempos</span>
            </button>
          )}

          {editorMode === "canvas" && (
            <button
              type="button"
              onClick={() => setShowPalette(!showPalette)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                showPalette
                  ? "bg-muted border-border text-foreground"
                  : "border-border/60 bg-background text-muted-foreground hover:text-foreground hover:bg-muted/50"
              }`}
            >
              <Plus className="h-3.5 w-3.5" /> Nodos
            </button>
          )}

          {/* Estado Bot ON/OFF */}
          <button
            type="button"
            onClick={async () => {
              if (iaLoading) return;
              const newVal = !iaActiva;
              setIaLoading(true);
              setIaActiva(newVal);
              try {
                const res = await fetch("/api/admin/ia-mode", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ ia_activa: newVal }),
                });
                if (!res.ok) {
                  setIaActiva(!newVal);
                  throw new Error("Error");
                }
                toast.success(newVal ? "Bot activado" : "Bot desactivado");
              } catch {
                setIaActiva(!newVal);
                toast.error("No se pudo cambiar el estado del bot.");
              } finally {
                setIaLoading(false);
              }
            }}
            disabled={iaLoading}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
              iaActiva
                ? "bg-emerald-500/12 border-emerald-500/30 text-emerald-700 dark:text-emerald-400"
                : "bg-rose-500/10 border-rose-500/25 text-rose-600 dark:text-rose-400"
            }`}
          >
            {iaLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : iaActiva ? (
              <Bot className="h-3.5 w-3.5" />
            ) : (
              <Power className="h-3.5 w-3.5" />
            )}
            <span>{iaActiva ? "Bot ON" : "Bot OFF"}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowTestBot(!showTestBot)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
              showTestBot
                ? "bg-emerald-600 border-emerald-600 text-white"
                : "border-border/60 bg-background text-muted-foreground hover:text-foreground hover:bg-muted/50"
            }`}
          >
            <FlaskConical className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Probar</span>
          </button>

          <button
            type="button"
            onClick={saveFlow}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold bg-brand-600 text-white hover:bg-brand-500 disabled:opacity-50 shadow-xs transition-colors cursor-pointer"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : saved ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
            <span>{saving ? "Guardando..." : saved ? "Guardado" : "Guardar"}</span>
          </button>
        </div>
      </header>

      {/* Barra desplegable de Tiempos */}
      {showSettings && (
        <div className="shrink-0 border-b border-border/60 bg-muted/20 px-4 py-2.5 flex flex-wrap items-center gap-4 text-xs">
          <span className="font-bold uppercase tracking-wider text-[10px] text-muted-foreground">
            Tiempos de respuesta:
          </span>
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">Escribiendo (ms):</span>
            <input
              type="number"
              min={0}
              max={5000}
              step={100}
              value={settings.typingDelayMs}
              onChange={(e) => setSettings((prev) => ({ ...prev, typingDelayMs: Number(e.target.value) }))}
              className="w-20 px-2 py-1 rounded-lg border border-border bg-background font-mono font-bold text-xs"
            />
          </label>
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">Entre mensajes (ms):</span>
            <input
              type="number"
              min={0}
              max={5000}
              step={100}
              value={settings.betweenMessagesDelayMs}
              onChange={(e) => setSettings((prev) => ({ ...prev, betweenMessagesDelayMs: Number(e.target.value) }))}
              className="w-20 px-2 py-1 rounded-lg border border-border bg-background font-mono font-bold text-xs"
            />
          </label>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════
          MODO 0 (DEFAULT): MODO FÁCIL A PRUEBA DE ERRORES (5 BLOQUES)
      ═══════════════════════════════════════════════════════════════════════ */}
      {editorMode === "simple" && (
        <SimpleFlowBuilder
          nodes={nodes}
          settings={settings}
          onUpdateNodeIds={updateMultipleNodeIds}
          onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
        />
      )}

      {/* ═══════════════════════════════════════════════════════════════════════
          MODO 1: ASISTENTE AVANZADO POR PASOS
      ═══════════════════════════════════════════════════════════════════════ */}
      {editorMode === "guided" && (
        <div className="flex-1 min-h-0 p-3 sm:p-5 overflow-y-auto">
          <div className="max-w-[1400px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* ── PANEL IZQUIERDO: PASOS DE LA CONVERSACIÓN EN ORDEN ── */}
            <div className="lg:col-span-5 rounded-2xl border border-border/60 bg-card shadow-xs overflow-hidden flex flex-col">
              <div className="p-3 border-b border-border/60 bg-muted/20 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black text-foreground">
                    Secuencia de pasos ({filteredSteps.length})
                  </span>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setShowAddMenu((v) => !v)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand-600 hover:bg-brand-500 text-white text-[11px] font-bold transition-colors cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" /> Nuevo paso
                    </button>
                    {showAddMenu && (
                      <div className="absolute right-0 mt-1.5 w-64 rounded-xl border border-border bg-card shadow-xl z-40 p-1.5 space-y-0.5">
                        {NODE_META.map((item) => (
                          <button
                            key={item.type}
                            type="button"
                            onClick={() => addNode(item.type)}
                            className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-left hover:bg-muted transition-colors cursor-pointer"
                          >
                            <span className={`h-6 w-6 rounded-md grid place-items-center shrink-0 ${item.iconBg}`}>
                              {item.icon}
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-foreground">{item.friendlyLabel}</p>
                              <p className="text-[10px] text-muted-foreground truncate">{item.desc}</p>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Buscador rápido */}
                <div className="relative">
                  <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <input
                    type="text"
                    value={stepSearch}
                    onChange={(e) => setStepSearch(e.target.value)}
                    placeholder="Buscar paso o texto..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-border bg-background text-xs focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                  />
                </div>

                {/* Filtro por categoría */}
                <div className="flex items-center gap-1 overflow-x-auto scrollbar-none">
                  {(
                    [
                      { id: "todos", label: "Todos" },
                      { id: "mensajes", label: "Mensajes" },
                      { id: "datos", label: "Pedir datos" },
                      { id: "decisiones", label: "Menús / IA" },
                      { id: "cierre", label: "Cierres" },
                    ] as const
                  ).map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCategoryFilter(cat.id)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold whitespace-nowrap transition-colors cursor-pointer ${
                        categoryFilter === cat.id
                          ? "bg-brand-600 text-white"
                          : "bg-background/80 text-muted-foreground hover:text-foreground border border-border/60"
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Lista ordenada de pasos */}
              <div className="divide-y divide-border/50 max-h-[calc(100dvh-260px)] overflow-y-auto">
                {filteredSteps.map((n, idx) => {
                  const nd = n.data as FlowNodeData;
                  const meta = getNodeMeta(nd.nodeType);
                  const isSelected = selectedNodeId === n.id;
                  const outgoing = edges.filter((e) => e.source === n.id);

                  return (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => setSelectedNodeId(n.id)}
                      className={`w-full text-left px-3.5 py-2.5 transition-colors flex items-start gap-2.5 cursor-pointer ${
                        isSelected
                          ? "bg-brand-500/[0.06] border-l-2 border-l-brand-600"
                          : "hover:bg-muted/25 border-l-2 border-l-transparent"
                      }`}
                    >
                      <span className="h-6 w-6 rounded-lg bg-muted text-[10px] font-black text-muted-foreground grid place-items-center shrink-0 mt-0.5">
                        {idx + 1}
                      </span>
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`text-xs font-bold truncate ${isSelected ? "text-brand-600 dark:text-brand-400" : "text-foreground"}`}>
                            {nd.label || n.id}
                          </span>
                          <span className={`inline-flex items-center gap-1 text-[9px] font-bold px-1.5 py-0.5 rounded-full border shrink-0 ${meta.badgeCls}`}>
                            {meta.friendlyLabel}
                          </span>
                        </div>
                        {nd.message && (
                          <p className="text-[11px] text-muted-foreground line-clamp-1">{nd.message}</p>
                        )}
                        {outgoing.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            {outgoing.map((ed) => {
                              const dest = nodes.find((tn) => tn.id === ed.target);
                              const destLabel = (dest?.data as FlowNodeData | undefined)?.label || ed.target;
                              return (
                                <span
                                  key={ed.id}
                                  className="inline-flex items-center gap-1 text-[10px] text-muted-foreground bg-muted/50 px-1.5 py-0.5 rounded border border-border/50"
                                >
                                  <ArrowRight className="h-2.5 w-2.5 text-brand-500" />
                                  {ed.label ? `${String(ed.label)}: ` : ""}
                                  <span className="font-medium text-foreground/80 truncate max-w-[140px]">{destLabel}</span>
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}

                {filteredSteps.length === 0 && (
                  <div className="p-8 text-center text-xs text-muted-foreground">
                    No hay pasos que coincidan con el filtro.
                  </div>
                )}
              </div>
            </div>

            {/* ── PANEL DERECHO: EDITOR CLARO DEL PASO SELECCIONADO ── */}
            <div className="lg:col-span-7">
              {selectedNode ? (
                <SimpleStepEditor
                  node={selectedNode}
                  allNodes={orderedNodes}
                  outgoingEdges={edges.filter((e) => e.source === selectedNode.id)}
                  onUpdate={(key, value) => updateNodeData(selectedNode.id, key, value)}
                  onDelete={() => deleteNode(selectedNode.id)}
                  onAddConnection={(targetId, label) => addConnection(selectedNode.id, targetId, label)}
                  onUpdateConnection={updateEdgeTargetOrLabel}
                  onRemoveConnection={removeEdge}
                  onAddNextStep={(type) => addNode(type, selectedNode.id)}
                />
              ) : (
                <div className="rounded-2xl border border-border/60 bg-card p-10 text-center text-xs text-muted-foreground">
                  Selecciona un paso de la lista izquierda para editar su mensaje, opciones y siguiente destino.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════
          MODO 2: PIZARRA VISUAL AVANZADA (REACT FLOW)
      ═══════════════════════════════════════════════════════════════════════ */}
      {editorMode === "canvas" && (
        <div className="flex-1 flex relative overflow-hidden">
          {showPalette && (
            <div className="absolute inset-y-0 left-0 z-30 w-64 sm:static sm:w-56 border-r border-border bg-card/95 backdrop-blur-md p-3 overflow-y-auto shadow-xl sm:shadow-none">
              <div className="flex items-center justify-between mb-2 px-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Agregar nodo</p>
                <button type="button" onClick={() => setShowPalette(false)} className="p-1 rounded hover:bg-muted text-muted-foreground">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="space-y-1">
                {NODE_META.map((item) => (
                  <button
                    key={item.type}
                    onClick={() => addNode(item.type)}
                    className="w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-muted transition-colors group cursor-pointer"
                  >
                    <span className={`mt-0.5 p-1 rounded ${item.iconBg}`}>{item.icon}</span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-foreground">{item.friendlyLabel}</p>
                      <p className="text-[10px] text-muted-foreground line-clamp-1">{item.desc}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex-1 relative bg-muted/20">
            <ReactFlow
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onNodeClick={onNodeClick}
              nodeTypes={nodeTypes}
              fitView
              connectionMode={ConnectionMode.Loose}
              defaultEdgeOptions={{
                animated: true,
                style: { stroke: "#6366f1", strokeWidth: 2 },
              }}
            >
              <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#ccc" />
              <Controls className="!bg-card !border-border !shadow-md !rounded-lg" />
              <MiniMap
                className="hidden sm:block !bg-card !border-border !rounded-lg"
                nodeColor={(n) => {
                  const colors: Record<string, string> = {
                    start: "#10b981",
                    message: "#3b82f6",
                    ask_data: "#8b5cf6",
                    condition: "#f59e0b",
                    menu: "#06b6d4",
                    validate: "#14b8a6",
                    escalate: "#f97316",
                    close: "#ef4444",
                    llm: "#d946ef",
                  };
                  return colors[(n.data as FlowNodeData)?.nodeType] || "#94a3b8";
                }}
              />
            </ReactFlow>
          </div>

          {selectedNode && (
            <div className="fixed inset-0 z-40 sm:static sm:z-auto w-full sm:w-96 border-l border-border bg-card flex flex-col overflow-y-auto p-3">
              <div className="flex items-center justify-between pb-2 mb-2 border-b border-border">
                <span className="text-xs font-black uppercase tracking-wider text-muted-foreground">Editar nodo</span>
                <button onClick={() => setSelectedNodeId(null)} className="p-1 rounded-lg hover:bg-muted cursor-pointer">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <SimpleStepEditor
                node={selectedNode}
                allNodes={orderedNodes}
                outgoingEdges={edges.filter((e) => e.source === selectedNode.id)}
                onUpdate={(key, value) => updateNodeData(selectedNode.id, key, value)}
                onDelete={() => deleteNode(selectedNode.id)}
                onAddConnection={(targetId, label) => addConnection(selectedNode.id, targetId, label)}
                onUpdateConnection={updateEdgeTargetOrLabel}
                onRemoveConnection={removeEdge}
                onAddNextStep={(type) => addNode(type, selectedNode.id)}
                compact
              />
            </div>
          )}
        </div>
      )}

      {/* Modal de Prueba del Bot */}
      {showTestBot && <TestBotChat onClose={() => setShowTestBot(false)} />}
    </div>
  );
}

// ─── Editor Amigable Paso a Paso ─────────────────────────────────────────────
function SimpleStepEditor({
  node,
  allNodes,
  outgoingEdges,
  onUpdate,
  onDelete,
  onAddConnection,
  onUpdateConnection,
  onRemoveConnection,
  onAddNextStep,
  compact = false,
}: {
  node: Node;
  allNodes: Node[];
  outgoingEdges: Edge[];
  onUpdate: (key: string, value: unknown) => void;
  onDelete: () => void;
  onAddConnection: (targetId: string, label?: string) => void;
  onUpdateConnection: (edgeId: string, patch: { target?: string; label?: string }) => void;
  onRemoveConnection: (edgeId: string) => void;
  onAddNextStep: (type: FlowNodeData["nodeType"]) => void;
  compact?: boolean;
}) {
  const data = node.data as FlowNodeData;
  const meta = getNodeMeta(data.nodeType);
  const [newDestId, setNewDestId] = useState("");
  const [newDestLabel, setNewDestLabel] = useState("");

  const availableTargets = allNodes.filter((n) => n.id !== node.id);

  return (
    <div className={compact ? "space-y-4" : "rounded-2xl border border-border/60 bg-card shadow-xs overflow-hidden"}>
      {/* Cabecera del paso */}
      {!compact && (
        <div className="px-4 py-3 border-b border-border/60 bg-muted/20 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`h-8 w-8 rounded-lg grid place-items-center shrink-0 ${meta.iconBg}`}>
              {meta.icon}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-black text-foreground truncate">{data.label || "Paso sin nombre"}</h2>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${meta.badgeCls}`}>
                  {meta.friendlyLabel}
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground truncate">{meta.desc}</p>
            </div>
          </div>

          {data.nodeType !== "start" && (
            <button
              type="button"
              onClick={onDelete}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold text-rose-600 hover:bg-rose-500/10 transition-colors shrink-0 cursor-pointer"
              title="Eliminar paso"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Eliminar</span>
            </button>
          )}
        </div>
      )}

      <div className={compact ? "space-y-4" : "p-4 sm:p-5 space-y-4"}>
        {/* Nombre del paso */}
        <div>
          <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-1">
            Nombre del paso
          </label>
          <input
            value={data.label || ""}
            onChange={(e) => onUpdate("label", e.target.value)}
            placeholder="Ej. Pedir nombre del cliente"
            className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-brand-500/30"
          />
        </div>

        {/* Mensaje visible al cliente + vista previa tipo WhatsApp */}
        {(data.nodeType === "start" ||
          data.nodeType === "message" ||
          data.nodeType === "ask_data" ||
          data.nodeType === "menu" ||
          data.nodeType === "escalate" ||
          data.nodeType === "close") && (
          <div className="space-y-2">
            <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
              Mensaje que verá el cliente
            </label>
            <textarea
              value={data.message || ""}
              onChange={(e) => onUpdate("message", e.target.value)}
              rows={4}
              placeholder="Escribe aquí lo que dirá el bot..."
              className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-brand-500/30 resize-y"
            />
            {data.message && !compact && (
              <div className="rounded-xl bg-emerald-500/[0.06] border border-emerald-500/20 px-3 py-2 text-xs text-foreground">
                <span className="text-[9px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 block mb-0.5">
                  Vista previa WhatsApp
                </span>
                <p className="whitespace-pre-wrap leading-relaxed text-[11px]">{data.message}</p>
              </div>
            )}
          </div>
        )}

        {/* Pedir dato */}
        {data.nodeType === "ask_data" && (
          <div>
            <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-1">
              ¿Qué dato está guardando este paso?
            </label>
            <select
              value={data.dataType || "libre"}
              onChange={(e) => onUpdate("dataType", e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs font-medium"
            >
              <option value="nombre">Nombre completo</option>
              <option value="correo">Correo electrónico</option>
              <option value="cuenta">Empresa / Cuenta</option>
              <option value="tema">Tema de consulta</option>
              <option value="marca">Marca del equipo</option>
              <option value="modelo">Modelo del equipo</option>
              <option value="descripcion">Descripción del problema</option>
              <option value="etiqueta">Etiqueta del equipo (foto)</option>
              <option value="libre">Texto libre</option>
            </select>
          </div>
        )}

        {/* Menú de opciones */}
        {data.nodeType === "menu" && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Opciones que puede elegir el cliente
              </label>
              <button
                type="button"
                onClick={() => onUpdate("menuOptions", [...(data.menuOptions || []), ""])}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:underline cursor-pointer"
              >
                <Plus className="h-3 w-3" /> Agregar opción
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {(data.menuOptions || []).map((opt, i) => (
                <div key={i} className="flex items-center gap-1.5 bg-muted/25 border border-border/60 rounded-lg px-2 py-1">
                  <span className="text-[10px] font-mono font-bold text-muted-foreground w-4">{i + 1}.</span>
                  <input
                    value={opt}
                    onChange={(e) => {
                      const opts = [...(data.menuOptions || [])];
                      opts[i] = e.target.value;
                      onUpdate("menuOptions", opts);
                    }}
                    placeholder="Nombre de opción..."
                    className="flex-1 bg-transparent text-xs font-medium focus:outline-none min-w-0"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const opts = (data.menuOptions || []).filter((_, idx) => idx !== i);
                      onUpdate("menuOptions", opts);
                    }}
                    className="text-muted-foreground hover:text-rose-500 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Decisión / Condición simple */}
        {data.nodeType === "condition" && (
          <div className="p-3 rounded-xl bg-amber-500/[0.05] border border-amber-500/20 space-y-2.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
              Regla de decisión automática
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                value={data.conditionField || ""}
                onChange={(e) => onUpdate("conditionField", e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs font-medium"
              >
                <option value="">Campo...</option>
                <option value="nombre">Nombre</option>
                <option value="correo">Correo</option>
                <option value="cuenta">Cuenta</option>
                <option value="tema">Tema</option>
                <option value="marca">Marca</option>
                <option value="modelo">Modelo</option>
              </select>
              <select
                value={data.conditionOperator || "equals"}
                onChange={(e) => onUpdate("conditionOperator", e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs font-medium"
              >
                <option value="equals">Es igual a</option>
                <option value="not_equals">No es igual a</option>
                <option value="contains">Contiene</option>
                <option value="is_empty">Está vacío</option>
                <option value="is_not_empty">No está vacío</option>
              </select>
              {data.conditionOperator !== "is_empty" && data.conditionOperator !== "is_not_empty" && (
                <input
                  value={data.conditionValue || ""}
                  onChange={(e) => onUpdate("conditionValue", e.target.value)}
                  placeholder="Valor (ej. Otro)"
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                />
              )}
            </div>
          </div>
        )}

        {/* Validación */}
        {data.nodeType === "validate" && (
          <div className="p-3 rounded-xl bg-teal-500/[0.05] border border-teal-500/20 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">Qué valida</label>
                <select
                  value={data.validationType || "libre"}
                  onChange={(e) => onUpdate("validationType", e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                >
                  <option value="texto">Texto válido</option>
                  <option value="email">Correo electrónico</option>
                  <option value="nombre_propio">Nombre y apellido</option>
                  <option value="inventario_marca">Marca en inventario</option>
                  <option value="inventario_modelo">Modelo en inventario</option>
                  <option value="libre">Sin validación</option>
                </select>
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">Intentos</label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={data.maxRetries ?? 2}
                  onChange={(e) => onUpdate("maxRetries", parseInt(e.target.value, 10) || 2)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs font-mono font-bold"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">Si falla</label>
                <select
                  value={data.onMaxRetries || "escalate"}
                  onChange={(e) => onUpdate("onMaxRetries", e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                >
                  <option value="escalate">Pasar a agente</option>
                  <option value="close">Cerrar chat</option>
                </select>
              </div>
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                Mensaje si el cliente se equivoca
              </label>
              <textarea
                value={data.errorMessage || ""}
                onChange={(e) => onUpdate("errorMessage", e.target.value)}
                rows={2}
                placeholder="Mensaje pidiendo corregir el dato..."
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs resize-none"
              />
            </div>
          </div>
        )}

        {/* Supervisor LLM */}
        {data.nodeType === "llm" && (
          <div>
            <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-1">
              Instrucciones para la IA en este paso
            </label>
            <textarea
              value={data.systemPrompt || ""}
              onChange={(e) => onUpdate("systemPrompt", e.target.value)}
              rows={5}
              className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-brand-500/30"
            />
          </div>
        )}

        {/* ── CONTINUACIÓN: QUÉ PASA DESPUÉS (SIN CABLES ENREDADOS) ── */}
        {data.nodeType !== "close" && data.nodeType !== "escalate" && (
          <div className="pt-3 border-t border-border/60 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Link2 className="h-3.5 w-3.5 text-brand-500" />
                ¿Qué paso sigue después de este?
              </label>
              <button
                type="button"
                onClick={() => onAddNextStep("message")}
                className="text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="h-3 w-3" /> Crear y conectar paso nuevo
              </button>
            </div>

            {outgoingEdges.length > 0 ? (
              <div className="space-y-1.5">
                {outgoingEdges.map((ed) => (
                  <div
                    key={ed.id}
                    className="flex flex-wrap sm:flex-nowrap items-center gap-2 p-2 rounded-xl bg-muted/25 border border-border/60"
                  >
                    <input
                      value={typeof ed.label === "string" ? ed.label : ""}
                      onChange={(e) => onUpdateConnection(ed.id, { label: e.target.value })}
                      placeholder="Condición (opcional)"
                      className="w-32 px-2 py-1 rounded-lg border border-border bg-background text-[11px] font-semibold"
                    />
                    <ArrowRight className="h-3.5 w-3.5 text-brand-500 shrink-0" />
                    <select
                      value={ed.target}
                      onChange={(e) => onUpdateConnection(ed.id, { target: e.target.value })}
                      className="flex-1 min-w-0 px-2.5 py-1 rounded-lg border border-border bg-background text-xs font-bold"
                    >
                      {availableTargets.map((t) => (
                        <option key={t.id} value={t.id}>
                          {(t.data as FlowNodeData).label || t.id}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => onRemoveConnection(ed.id)}
                      className="p-1 text-muted-foreground hover:text-rose-500 cursor-pointer"
                      title="Quitar conexión"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground italic">
                Este paso aún no apunta a ningún paso siguiente.
              </p>
            )}

            {/* Conectar rápido con un paso existente */}
            {availableTargets.length > 0 && (
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 pt-1">
                <input
                  value={newDestLabel}
                  onChange={(e) => setNewDestLabel(e.target.value)}
                  placeholder="Etiqueta (ej. Otro)"
                  className="w-32 px-2.5 py-1.5 rounded-lg border border-border bg-background text-[11px]"
                />
                <select
                  value={newDestId}
                  onChange={(e) => setNewDestId(e.target.value)}
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                >
                  <option value="">Conectar con otro paso...</option>
                  {availableTargets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {(t.data as FlowNodeData).label || t.id}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!newDestId}
                  onClick={() => {
                    onAddConnection(newDestId, newDestLabel.trim() || undefined);
                    setNewDestId("");
                    setNewDestLabel("");
                  }}
                  className="px-3 py-1.5 rounded-lg bg-muted hover:bg-brand-600 hover:text-white text-xs font-bold transition-colors disabled:opacity-40 cursor-pointer"
                >
                  Conectar
                </button>
              </div>
            )}
          </div>
        )}

        {compact && data.nodeType !== "start" && (
          <div className="pt-2 border-t border-border/60">
            <button
              type="button"
              onClick={onDelete}
              className="w-full py-2 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-500/10 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" /> Eliminar paso
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
