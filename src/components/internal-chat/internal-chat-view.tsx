"use client";

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { createPortal } from "react-dom";
import { toCachedMediaUrl } from "@/lib/media-proxy";
import {
  ArrowLeft,
  Send,
  Paperclip,
  Mic,
  Square,
  Play,
  Pause,
  FileText,
  Download,
  Image as ImageIcon,
  X,
  Maximize2,
  Minimize2,
  Loader2,
  Users,
  Check,
  CheckCheck,
  Volume2,
  RotateCw,
  CornerUpLeft,
  ChevronDown,
  Copy,
  ExternalLink,
  Globe,
  Sparkles,
  Zap,
  Smile,
  Bookmark,
  BookmarkCheck,
  VolumeX,
  Plus,
  Search,
  Trash2,
  Music,
} from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { subscribeOracleRealtime, emitOracleTyping, broadcastLocalOracleEvent } from "@/lib/oracle-realtime-client";
import type { InternalMessage, SavedSticker } from "@/lib/internal-chat-types";
import { isMainGeneralChatWindowAlive } from "./global-internal-alerts";
import { compressImageIfApplicable } from "@/lib/compress-media";

interface InternalChatViewProps {
  channelId: string;
  channelName: string;
  channelAvatar?: string | null;
  channelStatus?: string | null;
  isGroup?: boolean;
  currentUserEmail: string;
  currentUserName: string;
  onBack: () => void;
  onNewMessageSent?: (msg: InternalMessage) => void;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  onPopOut?: () => void;
}



// ── COLECCIÓN CURADA DE STICKERS / GUIÑOS ANIMADOS SEKUNET (92 en movimiento) ──
const SEK_STICKERS = [
  { id: "thumbs_up", emoji: "👍", label: "Aprobado", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f44d/512.webp" },
  { id: "fire", emoji: "🔥", label: "Fuego", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f525/512.webp" },
  { id: "rocket", emoji: "🚀", label: "Despegando", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f680/512.webp" },
  { id: "check_double", emoji: "✅", label: "Listo", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/2705/512.webp" },
  { id: "eyes", emoji: "👀", label: "Revisando", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f440/512.webp" },
  { id: "wrench", emoji: "🔧", label: "En Taller", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f527/512.webp" },
  { id: "heart", emoji: "❤️", label: "Excelente", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/2764_fe0f/512.webp" },
  { id: "clap", emoji: "👏", label: "Buen trabajo", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f44f/512.webp" },
  { id: "mind_blown", emoji: "🤯", label: "Increíble", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f92f/512.webp" },
  { id: "coffee", emoji: "☕", label: "Café", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/2615/512.webp" },
  { id: "salute", emoji: "🫡", label: "Entendido", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1fae1/512.webp" },
  { id: "partying", emoji: "🥳", label: "Meta lograda", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f973/512.webp" },
  { id: "laugh", emoji: "🤣", label: "Buenísimo", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f923/512.webp" },
  { id: "cool", emoji: "😎", label: "Resuelto pro", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f60e/512.webp" },
  { id: "hundred", emoji: "💯", label: "Al 100", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f4af/512.webp" },
  { id: "bolt", emoji: "⚡", label: "Rápido", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/26a1/512.webp" },
  { id: "sparkles", emoji: "✨", label: "Impecable", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/2728/512.webp" },
  { id: "bell", emoji: "🚨", label: "Urgente", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f6a8/512.webp" },
  { id: "bulb", emoji: "💡", label: "Buena idea", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f4a1/512.webp" },
  { id: "confetti", emoji: "🎉", label: "Celebrar", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f389/512.webp" },
  { id: "star_eyes", emoji: "🤩", label: "Crack", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f929/512.webp" },
  { id: "handshake", emoji: "🤝", label: "Trato hecho", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f91d/512.webp" },
  { id: "muscle", emoji: "💪", label: "Con fuerza", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f4aa/512.webp" },
  { id: "trophy", emoji: "🏆", label: "Campeón", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f3c6/512.webp" },
  { id: "grin", emoji: "😄", label: "Feliz", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f604/512.webp" },
  { id: "joy", emoji: "😂", label: "Muerto risa", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f602/512.webp" },
  { id: "wink", emoji: "😉", label: "Guiño", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f609/512.webp" },
  { id: "heart_eyes", emoji: "😍", label: "Me encanta", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f60d/512.webp" },
  { id: "kiss", emoji: "😘", label: "Beso", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f618/512.webp" },
  { id: "thinking", emoji: "🤔", label: "Pensando", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f914/512.webp" },
  { id: "raised_brow", emoji: "🤨", label: "Sospechoso", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f928/512.webp" },
  { id: "neutral", emoji: "😐", label: "Serio", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f610/512.webp" },
  { id: "roll_eyes", emoji: "🙄", label: "Qué va", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f644/512.webp" },
  { id: "smirk", emoji: "😏", label: "Pícaro", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f60f/512.webp" },
  { id: "surprise", emoji: "😮", label: "Sorpresa", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f62e/512.webp" },
  { id: "astonished", emoji: "😲", label: "Asombrado", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f632/512.webp" },
  { id: "sweat_smile", emoji: "😅", label: "Por poco", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f605/512.webp" },
  { id: "grimace", emoji: "😬", label: "Ups", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f62c/512.webp" },
  { id: "cry", emoji: "😢", label: "Triste", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f622/512.webp" },
  { id: "sob", emoji: "😭", label: "Llanto", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f62d/512.webp" },
  { id: "rage", emoji: "🤬", label: "Furioso", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f92c/512.webp" },
  { id: "angry", emoji: "😠", label: "Molesto", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f620/512.webp" },
  { id: "steam", emoji: "😤", label: "Con todo", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f624/512.webp" },
  { id: "sleep", emoji: "😴", label: "Sueño", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f634/512.webp" },
  { id: "sick", emoji: "🤒", label: "Enfermo", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f912/512.webp" },
  { id: "sneezing", emoji: "🤧", label: "Salud", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f927/512.webp" },
  { id: "melting", emoji: "🫠", label: "Me derrito", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1fae0/512.webp" },
  { id: "shush", emoji: "🤫", label: "Secreto", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f92b/512.webp" },
  { id: "peek", emoji: "🫣", label: "Espiando", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1fae3/512.webp" },
  { id: "plead", emoji: "🥺", label: "Por favor", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f97a/512.webp" },
  { id: "hug", emoji: "🤗", label: "Abrazo", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f917/512.webp" },
  { id: "monocle", emoji: "🧐", label: "Analizando", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f9d0/512.webp" },
  { id: "nerd", emoji: "🤓", label: "Modo técnico", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f913/512.webp" },
  { id: "clown", emoji: "🤡", label: "Payaso", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f921/512.webp" },
  { id: "ghost", emoji: "👻", label: "Fantasma", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f47b/512.webp" },
  { id: "alien", emoji: "👽", label: "Alien", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f47d/512.webp" },
  { id: "robot", emoji: "🤖", label: "Bot IA", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f916/512.webp" },
  { id: "poop", emoji: "💩", label: "Desastre", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f4a9/512.webp" },
  { id: "skull", emoji: "💀", label: "Muerto", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f480/512.webp" },
  { id: "wave", emoji: "👋", label: "Hola / Chao", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f44b/512.webp" },
  { id: "ok_hand", emoji: "👌", label: "Perfecto", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f44c/512.webp" },
  { id: "victory", emoji: "✌️", label: "Paz", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/270c_fe0f/512.webp" },
  { id: "crossed", emoji: "🤞", label: "Suerte", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f91e/512.webp" },
  { id: "call_me", emoji: "🤙", label: "Pura vida", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f919/512.webp" },
  { id: "pray", emoji: "🙏", label: "Gracias", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f64f/512.webp" },
  { id: "raised_hands", emoji: "🙌", label: "¡Sí!", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f64c/512.webp" },
  { id: "heart_hands", emoji: "🫶", label: "Con cariño", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1faf6/512.webp" },
  { id: "thumbs_down", emoji: "👎", label: "Rechazado", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f44e/512.webp" },
  { id: "dance", emoji: "💃", label: "A celebrar", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f483/512.webp" },
  { id: "beer", emoji: "🍻", label: "Salud", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f37b/512.webp" },
  { id: "pizza", emoji: "🍕", label: "Almuerzo", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f355/512.webp" },
  { id: "burger", emoji: "🍔", label: "Comida", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f354/512.webp" },
  { id: "taco", emoji: "🌮", label: "Break", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f32e/512.webp" },
  { id: "warning", emoji: "⚠️", label: "Cuidado", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/26a0_fe0f/512.webp" },
  { id: "boom", emoji: "💥", label: "Explosión", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f4a5/512.webp" },
  { id: "dizzy", emoji: "💫", label: "Estrella", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f4ab/512.webp" },
  { id: "bell_notif", emoji: "🔔", label: "Atención", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f514/512.webp" },
  { id: "gear", emoji: "⚙️", label: "Ajustes", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/2699_fe0f/512.webp" },
  { id: "laptop", emoji: "💻", label: "En sistema", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f4bb/512.webp" },
  { id: "battery", emoji: "🔋", label: "Full carga", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f50b/512.webp" },
  { id: "hourglass", emoji: "⏳", label: "Esperando", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/23f3/512.webp" },
  { id: "alarm", emoji: "⏰", label: "Hora", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/23f0/512.webp" },
  { id: "package", emoji: "📦", label: "Encomienda", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f4e6/512.webp" },
  { id: "truck", emoji: "🚚", label: "En ruta", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f69a/512.webp" },
  { id: "money", emoji: "💸", label: "Venta", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f4b8/512.webp" },
  { id: "chart", emoji: "📈", label: "Subiendo", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f4c8/512.webp" },
  { id: "target", emoji: "🎯", label: "En el blanco", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f3af/512.webp" },
  { id: "crown", emoji: "👑", label: "Jefe", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f451/512.webp" },
  { id: "star", emoji: "⭐", label: "Destacado", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/2b50/512.webp" },
  { id: "rainbow", emoji: "🌈", label: "Genial", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f308/512.webp" },
  { id: "cat", emoji: "😸", label: "Michi feliz", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f638/512.webp" },
  { id: "unicorn", emoji: "🦄", label: "Mágico", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f984/512.webp" },
];

function playWinkChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99, 1046.5];
    const now = ctx.currentTime;
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, now + i * 0.065);
      gain.gain.setValueAtTime(0.001, now + i * 0.065);
      gain.gain.exponentialRampToValueAtTime(0.09, now + i * 0.065 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.065 + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.065);
      osc.stop(now + i * 0.065 + 0.25);
    });
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 800);
  } catch {}
}

type EmojiEntry = { e: string; k: string };

const EMOJI_GROUPS: Record<"faces" | "gestures" | "work" | "symbols", { label: string; icon: string; items: EmojiEntry[] }> = {
  faces: {
    label: "Caras",
    icon: "😀",
    items: [
      { e: "😀", k: "feliz sonrisa cara alegre" },
      { e: "😄", k: "risa feliz sonrisa" },
      { e: "😁", k: "sonrisa dientes feliz" },
      { e: "😂", k: "risa carcajada llorando jajaja" },
      { e: "🤣", k: "risa carcajada suelo jajaja" },
      { e: "😊", k: "sonrojado amable feliz" },
      { e: "😉", k: "guino complice" },
      { e: "😍", k: "enamorado corazon encanta" },
      { e: "🥰", k: "carino amor feliz" },
      { e: "😎", k: "cool lentes genial pro" },
      { e: "🤩", k: "estrella asombro genial" },
      { e: "🥳", k: "fiesta celebracion cumple" },
      { e: "🤔", k: "pensando duda revisar" },
      { e: "🤨", k: "sospecha ceja duda" },
      { e: "😐", k: "serio neutral" },
      { e: "😑", k: "sin expresion cansado" },
      { e: "🙄", k: "ojos arriba fastidio" },
      { e: "😏", k: "picaro sonrisa" },
      { e: "😮", k: "sorpresa boca abierta" },
      { e: "😲", k: "asombro sorprendido" },
      { e: "🤯", k: "mente explotando increible" },
      { e: "😅", k: "sudor alivio nervioso" },
      { e: "😬", k: "mueca nervioso ups" },
      { e: "😥", k: "triste alivio preocupado" },
      { e: "😢", k: "llorando triste lagrima" },
      { e: "😭", k: "llanto mucho triste" },
      { e: "😤", k: "molesto frustrado vapor" },
      { e: "😠", k: "enojado molesto" },
      { e: "🤬", k: "furioso enojado" },
      { e: "😴", k: "sueno dormido cansado" },
      { e: "🤒", k: "enfermo fiebre" },
      { e: "🫡", k: "saludo entendido orden" },
      { e: "🤗", k: "abrazo amable" },
      { e: "🤭", k: "ups risa tapada" },
      { e: "🤫", k: "silencio secreto" },
      { e: "🫠", k: "derritiendo calor pena" },
    ],
  },
  gestures: {
    label: "Gestos",
    icon: "👍",
    items: [
      { e: "👍", k: "ok bien pulgar arriba aprobado" },
      { e: "👎", k: "mal pulgar abajo no" },
      { e: "👌", k: "perfecto ok excelente" },
      { e: "✌️", k: "paz victoria dos" },
      { e: "🤞", k: "suerte dedos cruzados" },
      { e: "👏", k: "aplauso bravo bien hecho" },
      { e: "🙌", k: "celebrar manos arriba" },
      { e: "🙏", k: "por favor gracias plegaria" },
      { e: "🤝", k: "trato acuerdo saludo manos" },
      { e: "💪", k: "fuerza animo poder" },
      { e: "👋", k: "hola adios saludo" },
      { e: "🤙", k: "llamame pura vida relax" },
      { e: "👊", k: "puno choque" },
      { e: "✊", k: "puno fuerza" },
      { e: "🫶", k: "corazon manos gracias" },
      { e: "👀", k: "ojos mirando revisando" },
      { e: "🗣️", k: "hablando aviso" },
      { e: "🤷", k: "no se encoger hombros" },
      { e: "🤦", k: "facepalm error pena" },
      { e: "🙋", k: "yo levantar mano" },
      { e: "🏃", k: "corriendo rapido voy" },
      { e: "☕", k: "cafe pausa desayuno" },
      { e: "🍽️", k: "almuerzo comida" },
      { e: "🍕", k: "pizza comida" },
    ],
  },
  work: {
    label: "Oficina",
    icon: "💻",
    items: [
      { e: "💻", k: "laptop computadora pc" },
      { e: "🖥️", k: "monitor pantalla escritorio" },
      { e: "📱", k: "telefono celular movil" },
      { e: "☎️", k: "llamada telefono soporte" },
      { e: "📧", k: "correo email mensaje" },
      { e: "📎", k: "adjunto archivo clip" },
      { e: "📁", k: "carpeta archivo" },
      { e: "📄", k: "documento factura pdf" },
      { e: "📊", k: "grafica reporte estadisticas" },
      { e: "📅", k: "calendario agenda cita" },
      { e: "⏰", k: "reloj alarma hora tiempo" },
      { e: "⏳", k: "esperando cargando tiempo" },
      { e: "🔧", k: "llave taller reparacion tecnico" },
      { e: "🛠️", k: "herramientas soporte mantenimiento" },
      { e: "⚙️", k: "configuracion ajustes sistema" },
      { e: "🔌", k: "enchufe electricidad cable" },
      { e: "🔋", k: "bateria energia" },
      { e: "📡", k: "antena red senal wifi" },
      { e: "📹", k: "camara video cctv seguridad" },
      { e: "🔒", k: "candado seguridad bloqueo" },
      { e: "🔓", k: "desbloqueado abierto" },
      { e: "🔑", k: "llave acceso clave" },
      { e: "📦", k: "paquete bodega garantia envio" },
      { e: "🚚", k: "envio entrega camion" },
      { e: "💰", k: "dinero pago factura cobro" },
      { e: "🧾", k: "recibo factura boleta" },
      { e: "📌", k: "pin fijar importante" },
      { e: "📝", k: "nota escribir reporte" },
    ],
  },
  symbols: {
    label: "Símbolos",
    icon: "🔥",
    items: [
      { e: "✅", k: "check listo completado si" },
      { e: "❌", k: "error no cancelar x" },
      { e: "⚠️", k: "alerta advertencia cuidado" },
      { e: "🚨", k: "urgente emergencia sirena" },
      { e: "🔴", k: "rojo ocupado alerta" },
      { e: "🟡", k: "amarillo pendiente pausa" },
      { e: "🟢", k: "verde activo ok en linea" },
      { e: "🔥", k: "fuego genial rapido" },
      { e: "⚡", k: "rayo rapido energia zumbido" },
      { e: "🚀", k: "cohete despegar lanzamiento" },
      { e: "✨", k: "brillo nuevo genial" },
      { e: "🎉", k: "fiesta confeti logro" },
      { e: "🏆", k: "trofeo meta ganador" },
      { e: "💯", k: "cien perfecto total" },
      { e: "❤️", k: "corazon rojo amor" },
      { e: "💜", k: "corazon morado sekunet" },
      { e: "💙", k: "corazon azul" },
      { e: "⭐", k: "estrella favorito destacar" },
      { e: "💡", k: "idea foco solucion" },
      { e: "❓", k: "pregunta duda" },
      { e: "❗", k: "exclamacion importante" },
      { e: "🔄", k: "recargar actualizar sincronizar" },
      { e: "🎵", k: "musica audio sonido" },
      { e: "🔊", k: "audio sonido volumen" },
    ],
  },
};

const ALL_EMOJIS: EmojiEntry[] = [
  ...EMOJI_GROUPS.faces.items,
  ...EMOJI_GROUPS.gestures.items,
  ...EMOJI_GROUPS.work.items,
  ...EMOJI_GROUPS.symbols.items,
];

const DEFAULT_RECENT_EMOJIS = ["👍", "😂", "🔥", "✅", "🫡", "🙏", "👀", "❤️", "😎", "🎉", "👌", "☕"];

// ── REPRODUCTOR DE SONIDO OFICIAL Y AUTÉNTICO MSN NUDGE ──
let _lastFullscreenNudgeAt = 0;

export function playMsnNudgeSound() {
  try {
    const audio = new Audio("/msn_nudge.wav");
    audio.volume = 1.0;
    audio.currentTime = 0;
    const p = audio.play();
    if (p !== undefined) {
      p.catch((err) => {
        console.warn("Audio autoplay blocked by browser policy:", err);
      });
    }
  } catch (e) {
    console.warn("Error al reproducir msn_nudge.wav:", e);
  }
}

export function triggerFullscreenMsnNudge(): boolean {
  const now = Date.now();
  if (now - _lastFullscreenNudgeAt < 1000) return false;
  _lastFullscreenNudgeAt = now;

  playMsnNudgeSound();
  if (typeof navigator !== "undefined" && navigator.vibrate) {
    try {
      navigator.vibrate([120, 80, 200, 100, 250]);
    } catch {}
  }
  if (typeof document !== "undefined" && document.body) {
    try {
      document.body.classList.remove("animate-nudge-shake");
      void document.body.offsetWidth;
      document.body.classList.add("animate-nudge-shake");
      setTimeout(() => {
        document.body?.classList.remove("animate-nudge-shake");
      }, 920);
    } catch {}
  }
  return true;
}

export interface WinkItem {
  id: string;
  url: string;
  mediaType: string;
  audioUrl?: string | null;
  label?: string;
  senderName?: string;
  channelId?: string;
  senderEmail?: string;
  senderAvatar?: string | null;
  isGroup?: boolean;
}

// ── UTILIDADES PREMIUM PARA EL CHAT INTERNO ──

function extractUrls(text: string): string[] {
  if (!text) return [];
  const urlRegex = /(https?:\/\/[^\s<]+[^<.,:;\"')\]\s])/gi;
  const matches = text.match(urlRegex);
  return matches ? Array.from(new Set(matches)) : [];
}

function getUrlDomain(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return 'enlace';
  }
}

function getCleanUrlLabel(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, '');
    const pathParts = parsed.pathname.split('/').filter(Boolean);
    const lastPart = pathParts.length > 0 ? decodeURIComponent(pathParts[pathParts.length - 1]).replace(/[-_]/g, ' ') : '';
    if (lastPart && lastPart.length > 3) {
      return `${lastPart} • ${host}`;
    }
    return host;
  } catch {
    return rawUrl;
  }
}

function formatDateGroup(isoString: string): string {
  try {
    const d = new Date(isoString);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const target = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const diffDays = Math.round((today.getTime() - target.getTime()) / (1000 * 60 * 60 * 24));

    if (diffDays === 0) return 'Hoy';
    if (diffDays === 1) return 'Ayer';
    if (diffDays < 7) {
      const weekday = d.toLocaleDateString('es-ES', { weekday: 'long' });
      return weekday.charAt(0).toUpperCase() + weekday.slice(1);
    }
    return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined });
  } catch {
    return '';
  }
}

function LinkPreviewCard({ url, isMe }: { url: string; isMe: boolean }) {
  const domain = getUrlDomain(url);
  const label = getCleanUrlLabel(url);

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`group/link block mt-1.5 p-2 rounded-xl transition-all border text-left no-underline ${
        isMe
          ? 'bg-black/25 hover:bg-black/35 border-white/20 text-white'
          : 'bg-card/90 hover:bg-muted/80 border-border/80 text-foreground shadow-xs'
      }`}
    >
      <div className="flex items-center gap-2 mb-1">
        <div className={`h-5 w-5 rounded-md flex items-center justify-center shrink-0 ${
          isMe ? 'bg-white/20 text-white' : 'bg-violet-600/15 text-violet-500'
        }`}>
          <Globe className="h-3 w-3" />
        </div>
        <span className={`text-[10px] font-bold uppercase tracking-wider truncate flex-1 ${
          isMe ? 'text-white/80' : 'text-violet-500'
        }`}>
          {domain}
        </span>
        <ExternalLink className="h-3 w-3 opacity-60 group-hover/link:opacity-100 transition-opacity shrink-0" />
      </div>
      <p className="text-[11px] font-semibold leading-tight line-clamp-2 capitalize opacity-95 group-hover/link:underline">
        {label}
      </p>
      <p className={`text-[9px] truncate font-mono mt-0.5 opacity-60 ${isMe ? 'text-white/70' : 'text-muted-foreground'}`}>
        {url}
      </p>
    </a>
  );
}

export function InternalChatView({
  channelId,
  channelName,
  channelAvatar,
  channelStatus,
  isGroup = false,
  currentUserEmail,
  currentUserName,
  onBack,
  onNewMessageSent,
  isExpanded = false,
  onToggleExpand,
  onPopOut,
}: InternalChatViewProps) {
  const supabase = useMemo(() => createClient(), []);
  const safeStorageFolder = useMemo(
    () => `internal-chat/${channelId.replace(/[^a-zA-Z0-9._-]/g, "_")}`,
    [channelId]
  );
  const [messages, setMessages] = useState<InternalMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<InternalMessage | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [isShaking, setIsShaking] = useState(false);
  const [nudgeCooldown, setNudgeCooldown] = useState(false);
  const [showStickers, setShowStickers] = useState(false);
  const [pickerTab, setPickerTab] = useState<"emojis" | "saved" | "sekunet">("emojis");
  const [emojiCategory, setEmojiCategory] = useState<"recent" | "faces" | "gestures" | "work" | "symbols">("faces");
  const [emojiSearch, setEmojiSearch] = useState("");
  const [recentEmojis, setRecentEmojis] = useState<string[]>(DEFAULT_RECENT_EMOJIS);
  const [savedStickers, setSavedStickers] = useState<SavedSticker[]>([]);
  const [loadingStickers, setLoadingStickers] = useState(false);
  const [savingStickerUrl, setSavingStickerUrl] = useState<string | null>(null);
  const [uploadingSticker, setUploadingSticker] = useState(false);
  const [stickerDropActive, setStickerDropActive] = useState(false);
  const [audioTargetSticker, setAudioTargetSticker] = useState<SavedSticker | null>(null);
  const [sending, setSending] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [previewMedia, setPreviewMedia] = useState<{ url: string; type?: string; name?: string } | null>(null);
  const [winkQueue, setWinkQueue] = useState<
    Array<{
      id: string;
      url: string;
      mediaType: string;
      audioUrl?: string | null;
      label?: string;
      senderName?: string;
    }>
  >([]);
  const activeWink = winkQueue[0] || null;
  const seenWinkIdsRef = useRef<Set<string>>(new Set());
  const winkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const appendUniqueMessage = useCallback((msg: InternalMessage) => {
    if (!msg?.id) return;
    setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
  }, []);

  const launchStickerWink = useCallback((msg: InternalMessage, forceReplay = false) => {
    const rawType = (msg?.mediaType || "").toLowerCase();
    if (!msg?.mediaUrl || !rawType.includes("+sticker")) return;
    // Si GlobalInternalAlerts está activo en la ventana principal, él ya muestra los stickers entrantes a media pantalla
    // para no robarle el ID ni duplicar overlays; aquí solo reproducimos si el usuario hace clic manual o es popout aislado.
    if (!forceReplay && isMainGeneralChatWindowAlive()) {
      const senderLower = String(msg.senderEmail || "").trim().toLowerCase();
      const meLower = currentUserEmail.trim().toLowerCase();
      const isDmFromMe = msg.channelId !== "group_general" && Boolean(senderLower && senderLower === meLower);
      if (!isDmFromMe) {
        seenWinkIdsRef.current.add(msg.id);
        return;
      }
    }
    if (!forceReplay && seenWinkIdsRef.current.has(msg.id)) return;
    seenWinkIdsRef.current.add(msg.id);

    const item = {
      id: forceReplay ? `${msg.id}_replay_${Date.now()}` : msg.id,
      url: msg.mediaUrl,
      mediaType: msg.mediaType || "image/webp+sticker",
      audioUrl: msg.audioUrl || null,
      label: msg.fileName || "Guiño",
      senderName: msg.senderName,
    };

    setWinkQueue((prev) => [...prev.slice(-7), item]);
  }, [currentUserEmail]);

  const closeActiveWink = useCallback(() => {
    if (winkTimerRef.current) {
      clearTimeout(winkTimerRef.current);
      winkTimerRef.current = null;
    }
    setWinkQueue((prev) => prev.slice(1));
  }, []);

  useEffect(() => {
    if (winkTimerRef.current) {
      clearTimeout(winkTimerRef.current);
      winkTimerRef.current = null;
    }
    if (!activeWink) return;
    const rawType = activeWink.mediaType.toLowerCase();
    const isVideo = rawType.startsWith("video/");
    const fallbackMs = isVideo || activeWink.audioUrl ? 9500 : 3200;
    winkTimerRef.current = setTimeout(() => {
      setWinkQueue((prev) => (prev[0]?.id === activeWink.id ? prev.slice(1) : prev));
      winkTimerRef.current = null;
    }, fallbackMs);

    return () => {
      if (winkTimerRef.current) {
        clearTimeout(winkTimerRef.current);
        winkTimerRef.current = null;
      }
    };
  }, [activeWink]);

  const textInputRef = useRef<HTMLInputElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const pickerButtonRef = useRef<HTMLButtonElement>(null);
  const stickerFileInputRef = useRef<HTMLInputElement>(null);
  const stickerAudioInputRef = useRef<HTMLInputElement>(null);

  const savedStickersStorageKey = useMemo(
    () => `sek_internal_saved_stickers_${(currentUserEmail || "user").toLowerCase()}`,
    [currentUserEmail]
  );

  const savedStickerUrlSet = useMemo(
    () => new Set(savedStickers.map((s) => s.url)),
    [savedStickers]
  );

  // Cargar emojis recientes + stickers guardados (cache local + servidor)
  useEffect(() => {
    try {
      const rawRecent = localStorage.getItem("sek_internal_recent_emojis");
      if (rawRecent) {
        const parsed = JSON.parse(rawRecent);
        if (Array.isArray(parsed) && parsed.length > 0) setRecentEmojis(parsed);
      }
    } catch {}

    try {
      const rawStickers = localStorage.getItem(savedStickersStorageKey);
      if (rawStickers) {
        const parsed = JSON.parse(rawStickers);
        if (Array.isArray(parsed)) setSavedStickers(parsed);
      }
    } catch {}

    let active = true;
    setLoadingStickers(true);
    fetch("/api/internal-chat/stickers")
      .then((r) => r.json())
      .then((data) => {
        if (!active) return;
        if (data?.success && Array.isArray(data.stickers)) {
          setSavedStickers(data.stickers);
          try {
            localStorage.setItem(savedStickersStorageKey, JSON.stringify(data.stickers));
          } catch {}
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingStickers(false);
      });

    const onStickersUpdated = (ev: Event) => {
      const list = (ev as CustomEvent<{ stickers?: SavedSticker[] }>)?.detail?.stickers;
      if (Array.isArray(list)) {
        setSavedStickers(list);
        try {
          localStorage.setItem(savedStickersStorageKey, JSON.stringify(list));
        } catch {}
      }
    };
    window.addEventListener("sek-stickers-updated", onStickersUpdated);

    return () => {
      active = false;
      window.removeEventListener("sek-stickers-updated", onStickersUpdated);
    };
  }, [savedStickersStorageKey]);

  // Cerrar selector de emojis/stickers al hacer clic fuera o presionar Escape
  useEffect(() => {
    if (!showStickers) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (pickerRef.current?.contains(target)) return;
      if (pickerButtonRef.current?.contains(target)) return;
      setShowStickers(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowStickers(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [showStickers]);

  // Audio recording
  const [isRecording, setIsRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const [audioPreview, setAudioPreview] = useState<string | null>(null);
  const [recordedAudioBlob, setRecordedAudioBlob] = useState<Blob | null>(null);
  const [recordedAudioMime, setRecordedAudioMime] = useState<string>("audio/webm");
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<any>(null);
  const recordingActionRef = useRef<"preview" | "send" | "cancel">("preview");
  const recordedMimeRef = useRef<string>("audio/webm");
  const audioPreviewUrlRef = useRef<string | null>(null);

  const realtimeChannelRef = useRef<any>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distanceToBottom > 250);
  }, []);

  // Función para activar la vibración MSN con sonido en toda la pantalla y barra de tareas
  const triggerNudgeEffect = useCallback((senderName: string, isFromMe: boolean) => {
    setIsShaking(true);
    const fired = triggerFullscreenMsnNudge();
    if (typeof window !== "undefined") {
      try {
        (window as any).electronAPI?.zumbidoAlerta?.();
      } catch {}
    }

    // Notificación emergente estilo MSN (solo si no lo acaba de disparar el listener global)
    if (fired) {
      if (isFromMe) {
        toast("¡Has enviado un zumbido!", {
          icon: "⚡",
          duration: 2500,
        });
      } else {
        toast(`¡${senderName} te acaba de enviar un zumbido!`, {
          icon: "⚡",
          duration: 3500,
        });
      }
    }

    setTimeout(() => {
      setIsShaking(false);
    }, 900);
  }, []);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    messagesEndRef.current?.scrollIntoView({ behavior });
  };

  // Cargar mensajes en segundo plano (para polling y botón manual)
  const fetchMessagesSilent = useCallback(async () => {
    try {
      const res = await fetch(`/api/internal-chat?channelId=${encodeURIComponent(channelId)}`);
      const data = await res.json();
      if (data.success && Array.isArray(data.messages)) {
        setMessages((prev) => {
          if (
            data.messages.length !== prev.length ||
            (data.messages.length > 0 &&
              prev.length > 0 &&
              data.messages[data.messages.length - 1].id !== prev[prev.length - 1].id)
          ) {
            setTimeout(() => scrollToBottom("smooth"), 50);
            return data.messages;
          }
          return prev;
        });
      }
    } catch {}
  }, [channelId]);

  const fetchMessagesManual = async () => {
    setRefreshing(true);
    try {
      const res = await fetch(`/api/internal-chat?channelId=${encodeURIComponent(channelId)}`);
      const data = await res.json();
      if (data.success && Array.isArray(data.messages)) {
        data.messages.forEach((m: InternalMessage) => seenWinkIdsRef.current.add(m.id));
        setMessages(data.messages);
        setTimeout(() => scrollToBottom("smooth"), 50);
        toast.success("Mensajes actualizados");
      }
    } catch {
      toast.error("Error al actualizar");
    } finally {
      setRefreshing(false);
    }
  };

  // Cargar mensajes iniciales
  useEffect(() => {
    let isMounted = true;
    setLoading(true);

    fetch(`/api/internal-chat?channelId=${encodeURIComponent(channelId)}`)
      .then((r) => r.json())
      .then((data) => {
        if (!isMounted) return;
        if (data.success && Array.isArray(data.messages)) {
          data.messages.forEach((m: InternalMessage) => seenWinkIdsRef.current.add(m.id));
          setMessages(data.messages);
          setTimeout(() => scrollToBottom("auto"), 100);
        }
      })
      .catch((err) => console.error("Error cargando chat interno:", err))
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [channelId]);

  // Polling de respaldo cada 180s (la entrega instantánea va por Supabase Broadcast)
  useEffect(() => {
    let lastSilentFetch = Date.now();
    const handleFocus = () => {
      if (Date.now() - lastSilentFetch > 120000) {
        lastSilentFetch = Date.now();
        fetchMessagesSilent();
      }
    };
    window.addEventListener("focus", handleFocus);
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      lastSilentFetch = Date.now();
      fetchMessagesSilent();
    }, 180000);
    return () => {
      window.removeEventListener("focus", handleFocus);
      clearInterval(interval);
    };
  }, [fetchMessagesSilent]);

  // Marcar canal interno activo para evitar doble notificación si el usuario ya lo está viendo
  useEffect(() => {
    if (typeof window === "undefined") return;
    const w = window as any;
    w.__sekActiveInternalChannel = channelId;
    w.__sekActiveInternalVisible = true;
    return () => {
      if (w.__sekActiveInternalChannel === channelId) {
        w.__sekActiveInternalChannel = null;
        w.__sekActiveInternalVisible = false;
      }
    };
  }, [channelId]);

  // Escuchar mensajes y zumbidos en tiempo real vía Oracle SSE nativo
  useEffect(() => {
    const handleIncomingMessage = (msg: InternalMessage) => {
      if (msg && msg.channelId === channelId) {
        if (msg.senderEmail) {
          const senderLower = msg.senderEmail.toLowerCase();
          setTypingPeers((prev) => {
            if (!prev[senderLower]) return prev;
            const next = { ...prev };
            delete next[senderLower];
            return next;
          });
        }
        setMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          return [...prev, msg];
        });
        if (msg.mediaType?.toLowerCase().includes("+sticker")) {
          launchStickerWink(msg);
        }
        setTimeout(() => scrollToBottom("smooth"), 80);
        // Marcar como leído
        fetch("/api/internal-chat/read", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channelId }),
        }).catch(() => {});
      }
    };

    const handleIncomingNudge = (payload: any) => {
      if (payload && payload.channelId === channelId) {
        const senderLower = String(payload.senderEmail || "").trim().toLowerCase();
        const meLower = currentUserEmail.trim().toLowerCase();
        if (senderLower && senderLower === meLower) return;
        // Activar sacudida global y sonido en toda la pantalla
        triggerNudgeEffect(payload.senderName || "Compañero", false);
      }
    };

    const unsubOracle = subscribeOracleRealtime((ev) => {
      if (ev.kind === "internal_message") {
        handleIncomingMessage(ev.message as unknown as InternalMessage);
      } else if (ev.kind === "internal_nudge") {
        handleIncomingNudge(ev);
      }
    });

    const onMsgEv = (e: Event) => handleIncomingMessage((e as CustomEvent).detail);
    const onNudgeEv = (e: Event) => handleIncomingNudge((e as CustomEvent).detail);
    window.addEventListener("sek_internal_chat_message", onMsgEv);
    window.addEventListener("sek_internal_chat_nudge", onNudgeEv);

    return () => {
      realtimeChannelRef.current = null;
      unsubOracle();
      window.removeEventListener("sek_internal_chat_message", onMsgEv);
      window.removeEventListener("sek_internal_chat_nudge", onNudgeEv);
    };
  }, [channelId, currentUserEmail, launchStickerWink, triggerNudgeEffect]);

  const [typingPeers, setTypingPeers] = useState<Record<string, { name: string; at: number }>>({});
  const typingStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasTypingRef = useRef(false);

  useEffect(() => {
    setTypingPeers({});
    const meLower = currentUserEmail.trim().toLowerCase();
    const timers = new Map<string, ReturnType<typeof setTimeout>>();

    const unsub = subscribeOracleRealtime((ev) => {
      if (ev.kind !== "internal_typing" || ev.channelId !== channelId) return;
      const peerEmail = String(ev.senderEmail || "").trim().toLowerCase();
      if (!peerEmail || peerEmail === meLower) return;

      const prevTimer = timers.get(peerEmail);
      if (prevTimer) {
        clearTimeout(prevTimer);
        timers.delete(peerEmail);
      }

      if (!ev.typing) {
        setTypingPeers((prev) => {
          if (!prev[peerEmail]) return prev;
          const next = { ...prev };
          delete next[peerEmail];
          return next;
        });
        return;
      }

      const peerName = String(ev.senderName || peerEmail.split("@")[0]).trim();
      setTypingPeers((prev) => ({ ...prev, [peerEmail]: { name: peerName, at: Date.now() } }));
      timers.set(
        peerEmail,
        setTimeout(() => {
          timers.delete(peerEmail);
          setTypingPeers((prev) => {
            if (!prev[peerEmail]) return prev;
            const next = { ...prev };
            delete next[peerEmail];
            return next;
          });
        }, 3500)
      );
    });

    return () => {
      unsub();
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    };
  }, [channelId, currentUserEmail]);

  const handleDraftChange = useCallback(
    (value: string) => {
      setDraft(value);
      const isActive = value.trim().length > 0;
      if (typingStopTimerRef.current) {
        clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = null;
      }
      if (isActive) {
        wasTypingRef.current = true;
        emitOracleTyping({
          kind: "internal_typing",
          channelId,
          senderEmail: currentUserEmail,
          senderName: currentUserName,
          typing: true,
        });
        typingStopTimerRef.current = setTimeout(() => {
          wasTypingRef.current = false;
          emitOracleTyping({
            kind: "internal_typing",
            channelId,
            senderEmail: currentUserEmail,
            senderName: currentUserName,
            typing: false,
          }, 0);
        }, 2500);
      } else if (wasTypingRef.current) {
        wasTypingRef.current = false;
        emitOracleTyping({
          kind: "internal_typing",
          channelId,
          senderEmail: currentUserEmail,
          senderName: currentUserName,
          typing: false,
        }, 0);
      }
    },
    [channelId, currentUserEmail, currentUserName]
  );

  // Función segura de emisión broadcast local + legado
  const broadcastMessage = (msg: InternalMessage) => {
    broadcastLocalOracleEvent({
      kind: "internal_message",
      message: msg as unknown as Record<string, any>,
      ts: Date.now(),
    });
    if (realtimeChannelRef.current) {
      realtimeChannelRef.current.send({
        type: "broadcast",
        event: "new_internal_message",
        payload: msg,
      });
    }
  };

  // Enviar Zumbido MSN
  const handleSendNudge = async () => {
    if (nudgeCooldown) {
      toast.info("Espera unos segundos antes de enviar otro zumbido.");
      return;
    }

    setNudgeCooldown(true);
    triggerNudgeEffect(currentUserName, true);

    // Emitir zumbido instantáneo global a todos vía Oracle SSE (0 egresos de Supabase)
    emitOracleTyping(
      {
        kind: "internal_nudge",
        channelId,
        senderEmail: currentUserEmail,
        senderName: currentUserName,
      },
      0
    );

    // Registrar mensaje en el historial para constancia en el chat
    try {
      const res = await fetch("/api/internal-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelId,
          content: "⚡ ¡Te envió un zumbido!",
        }),
      });
      const data = await res.json();
      if (res.ok && data.message) {
        appendUniqueMessage(data.message);
        setTimeout(() => scrollToBottom("smooth"), 80);
        broadcastMessage(data.message);
        if (onNewMessageSent) onNewMessageSent(data.message);
      }
    } catch {}

    // Cooldown de 15 segundos
    setTimeout(() => {
      setNudgeCooldown(false);
    }, 15000);
  };

  // Envío de mensaje de texto
  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const content = draft.trim();
    if (!content || sending) return;

    setSending(true);
    try {
      const res = await fetch("/api/internal-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelId,
          content,
          replyTo: replyTo ? {
            content: replyTo.content || (replyTo.mediaUrl ? "📎 Archivo adjunto" : "Mensaje"),
            author: replyTo.senderName || "Compañero",
          } : null,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al enviar");

      const saved: InternalMessage = data.message;
      appendUniqueMessage(saved);
      setDraft("");
      setReplyTo(null);
      setTimeout(() => scrollToBottom("smooth"), 80);

      // Notificar a otros clientes vía Broadcast
      broadcastMessage(saved);

      if (onNewMessageSent) onNewMessageSent(saved);
    } catch (err: any) {
      toast.error(err.message || "No se pudo enviar el mensaje");
    } finally {
      setSending(false);
    }
  };

  // Subida robusta: primero vía /api/upload-proxy (evita bloqueos de RLS/antivirus/MIME) y luego respaldo directo
  const uploadBlobToStorage = async (file: File, cleanContentType: string): Promise<string> => {
    let proxyErrMsg = "";
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("folder", safeStorageFolder);
      fd.append("contentType", cleanContentType);
      const pres = await fetch("/api/upload-proxy", { method: "POST", body: fd });
      const pdata = await pres.json().catch(() => ({}));
      if (pres.ok && pdata?.success && pdata?.url) {
        return pdata.url as string;
      }
      proxyErrMsg = pdata?.error || `HTTP ${pres.status}`;
    } catch (e: any) {
      proxyErrMsg = e?.message || "Error de red en proxy de subida";
    }

    const cleanName = (file.name || "archivo.bin").replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = `${safeStorageFolder}/${Date.now()}_${cleanName}`;
    const { error: upErr } = await supabase.storage
      .from("attachments")
      .upload(path, file, {
        upsert: true,
        contentType: cleanContentType,
        cacheControl: "31536000",
      });

    if (upErr) {
      throw new Error(upErr.message || proxyErrMsg || "No se pudo subir el archivo");
    }

    const { data: pubData } = supabase.storage.from("attachments").getPublicUrl(path);
    const mediaUrl = pubData?.publicUrl;
    if (!mediaUrl) throw new Error("No se obtuvo URL del archivo");
    return mediaUrl;
  };

  // Subida de archivos genérica (soporta selector, pegar del portapapeles y stickers)
  const uploadAndSendFile = async (rawFile: File) => {
    setUploadingFile(true);
    const toastId = toast.loading(`Subiendo ${rawFile.name}...`);
    try {
      const file = await compressImageIfApplicable(rawFile);
      const cleanMime = (file.type || "application/octet-stream").split(";")[0].trim() || "application/octet-stream";
      const mediaUrl = await uploadBlobToStorage(file, cleanMime);

      const res = await fetch("/api/internal-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelId,
          content: "",
          mediaUrl,
          mediaType: cleanMime,
          fileName: file.name,
          fileSize: file.size,
          replyTo: replyTo
            ? {
                content: replyTo.content || (replyTo.mediaUrl ? "📎 Archivo adjunto" : "Mensaje"),
                author: replyTo.senderName || "Compañero",
              }
            : null,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al registrar adjunto");

      const saved: InternalMessage = data.message;
      appendUniqueMessage(saved);
      setReplyTo(null);
      setTimeout(() => scrollToBottom("smooth"), 80);

      broadcastMessage(saved);

      if (onNewMessageSent) onNewMessageSent(saved);
      toast.success("Archivo enviado con éxito", { id: toastId });
    } catch (err: any) {
      console.error("Error subiendo archivo:", err);
      toast.error(err.message || "Error al subir archivo", { id: toastId });
    } finally {
      setUploadingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFile = e.target.files?.[0];
    if (rawFile) await uploadAndSendFile(rawFile);
  };

  // Pegar directamente desde el portapapeles (imágenes o archivos con Ctrl+V)
  const handlePaste = async (e: React.ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          const ext = file.type.split("/")[1] || "png";
          const namedFile = new File([file], `captura_${Date.now()}.${ext}`, { type: file.type });
          await uploadAndSendFile(namedFile);
          return;
        }
      }
    }
  };

  // Insertar emoji en el mensaje de texto
  const handleInsertEmoji = (emoji: string) => {
    const inp = textInputRef.current;
    if (inp && typeof inp.selectionStart === "number" && typeof inp.selectionEnd === "number") {
      const start = inp.selectionStart;
      const end = inp.selectionEnd;
      const next = draft.slice(0, start) + emoji + draft.slice(end);
      setDraft(next);
      requestAnimationFrame(() => {
        inp.focus();
        const pos = start + emoji.length;
        try {
          inp.setSelectionRange(pos, pos);
        } catch {}
      });
    } else {
      setDraft((prev) => prev + emoji);
      textInputRef.current?.focus();
    }

    setRecentEmojis((prev) => {
      const next = [emoji, ...prev.filter((e) => e !== emoji)].slice(0, 24);
      try {
        localStorage.setItem("sek_internal_recent_emojis", JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  // Enviar sticker curado de Sekunet
  const handleSendSticker = async (sticker: typeof SEK_STICKERS[0]) => {
    setShowStickers(false);
    try {
      const res = await fetch("/api/internal-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelId,
          content: "",
          mediaUrl: sticker.url,
          mediaType: "image/webp+sticker",
          fileName: sticker.label,
          replyTo: replyTo
            ? {
                content: replyTo.content || (replyTo.mediaUrl ? "📎 Archivo adjunto" : "Mensaje"),
                author: replyTo.senderName || "Compañero",
              }
            : null,
        }),
      });
      const data = await res.json();
      if (res.ok && data.message) {
        appendUniqueMessage(data.message);
        setReplyTo(null);
        launchStickerWink(data.message, true);
        setTimeout(() => scrollToBottom("smooth"), 80);
        broadcastMessage(data.message);
        if (onNewMessageSent) onNewMessageSent(data.message);
      }
    } catch {
      toast.error("Error al enviar sticker");
    }
  };

  // Enviar sticker guardado (soporta estático, GIF/WebP animado y video/sticker con audio)
  const handleSendSavedSticker = async (stk: SavedSticker) => {
    setShowStickers(false);
    try {
      const rawMt = (stk.mediaType || "image/webp").trim();
      const stickerMime = rawMt.toLowerCase().includes("+sticker") ? rawMt : `${rawMt}+sticker`;
      const res = await fetch("/api/internal-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelId,
          content: "",
          mediaUrl: stk.url,
          mediaType: stickerMime,
          audioUrl: stk.audioUrl || null,
          fileName: stk.label || "Sticker",
          replyTo: replyTo
            ? {
                content: replyTo.content || (replyTo.mediaUrl ? "📎 Archivo adjunto" : "Mensaje"),
                author: replyTo.senderName || "Compañero",
              }
            : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al enviar sticker");
      if (data.message) {
        appendUniqueMessage(data.message);
        setReplyTo(null);
        launchStickerWink(data.message, true);
        setTimeout(() => scrollToBottom("smooth"), 80);
        broadcastMessage(data.message);
        if (onNewMessageSent) onNewMessageSent(data.message);
      }
    } catch (e: any) {
      toast.error(e?.message || "Error al enviar sticker");
    }
  };

  // Guardar sticker directamente desde cualquier mensaje multimedia del chat
  const handleSaveStickerFromMessage = async (m: InternalMessage) => {
    if (!m.mediaUrl) return;
    if (savedStickerUrlSet.has(m.mediaUrl)) {
      toast.info("Ya está guardado en Mis Stickers");
      return;
    }

    setSavingStickerUrl(m.mediaUrl);
    try {
      const rawType = (m.mediaType || "").toLowerCase();
      const isVid = rawType.startsWith("video/");
      const label =
        (m.fileName && m.fileName.replace(/\.[^.]+$/, "").slice(0, 32)) ||
        (isVid ? "Sticker con audio" : "Sticker");

      const rawMt = (m.mediaType || "image/webp").trim();
      const stickerMime = rawMt.toLowerCase().includes("+sticker") ? rawMt : `${rawMt}+sticker`;

      const res = await fetch("/api/internal-chat/stickers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: m.mediaUrl,
          mediaType: stickerMime,
          label,
          hasAudio: isVid || Boolean(m.audioUrl),
          audioUrl: m.audioUrl || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo guardar");
      if (Array.isArray(data.stickers)) {
        setSavedStickers(data.stickers);
        try {
          localStorage.setItem(savedStickersStorageKey, JSON.stringify(data.stickers));
        } catch {}
      }
      toast.success("Guardado en Mis Stickers");
    } catch (err: any) {
      toast.error(err?.message || "Error al guardar sticker");
    } finally {
      setSavingStickerUrl(null);
    }
  };

  // Eliminar un sticker guardado
  const handleDeleteSavedSticker = async (id: string) => {
    try {
      const res = await fetch(`/api/internal-chat/stickers?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo eliminar");
      if (Array.isArray(data.stickers)) {
        setSavedStickers(data.stickers);
        try {
          localStorage.setItem(savedStickersStorageKey, JSON.stringify(data.stickers));
        } catch {}
      }
      toast.success("Sticker eliminado");
    } catch (err: any) {
      toast.error(err?.message || "Error al eliminar sticker");
    }
  };

  // Subir un archivo de sticker (selector, drag-and-drop o pegado desde portapapeles)
  const uploadStickerFile = async (file: File) => {
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      toast.error("El sticker no puede superar los 15 MB");
      return;
    }

    setUploadingSticker(true);
    const toastId = toast.loading("Guardando sticker...");
    try {
      const cleanMime = (file.type || "image/webp").split(";")[0].trim().toLowerCase();
      const emailSlug = (currentUserEmail || "user").toLowerCase().replace(/[^a-z0-9._-]/g, "_");
      const fd = new FormData();
      fd.append("file", file);
      fd.append("folder", `internal-chat/stickers_${emailSlug}`);
      fd.append("contentType", cleanMime);

      let uploadedUrl = "";
      try {
        const pres = await fetch("/api/upload-proxy", { method: "POST", body: fd });
        const pdata = await pres.json().catch(() => ({}));
        if (pres.ok && pdata?.success && pdata?.url) uploadedUrl = pdata.url;
      } catch {}

      if (!uploadedUrl) {
        uploadedUrl = await uploadBlobToStorage(file, cleanMime);
      }

      const isVid = cleanMime.startsWith("video/");
      const rawName = (file.name || "Sticker").replace(/\.[^.]+$/, "").trim();
      const label = (rawName && rawName !== "image" ? rawName : isVid ? "Sticker animado" : "Sticker").slice(0, 32);

      const res = await fetch("/api/internal-chat/stickers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: uploadedUrl,
          mediaType: `${cleanMime}+sticker`,
          label,
          hasAudio: isVid,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo registrar el sticker");

      if (Array.isArray(data.stickers)) {
        setSavedStickers(data.stickers);
        try {
          localStorage.setItem(savedStickersStorageKey, JSON.stringify(data.stickers));
        } catch {}
        window.dispatchEvent(new CustomEvent("sek-stickers-updated", { detail: { stickers: data.stickers } }));
      }
      toast.success("Sticker guardado en Mis Stickers", { id: toastId });
    } catch (err: any) {
      toast.error(err?.message || "Error al subir sticker", { id: toastId });
    } finally {
      setUploadingSticker(false);
    }
  };

  // Subir un sticker personalizado nuevo (WebP/GIF animado, PNG transparente o MP4/WebM con audio)
  const handleUploadCustomSticker = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await uploadStickerFile(file);
    }
    if (stickerFileInputRef.current) stickerFileInputRef.current.value = "";
  };

  // Vincular audio opcional a cualquier sticker guardado (GIF/WebP/PNG con sonido)
  const handleAttachAudioToSticker = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = audioTargetSticker;
    setAudioTargetSticker(null);
    if (!file || !target) {
      if (stickerAudioInputRef.current) stickerAudioInputRef.current.value = "";
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("El audio del sticker no puede superar 5 MB");
      if (stickerAudioInputRef.current) stickerAudioInputRef.current.value = "";
      return;
    }

    const toastId = toast.loading("Vinculando audio al sticker...");
    try {
      const cleanMime = (file.type || "audio/mpeg").split(";")[0].trim().toLowerCase();
      const audioUrl = await uploadBlobToStorage(file, cleanMime);

      const res = await fetch("/api/internal-chat/stickers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: target.id,
          url: target.url,
          mediaType: target.mediaType,
          label: target.label,
          hasAudio: true,
          audioUrl,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo vincular el audio");

      if (Array.isArray(data.stickers)) {
        setSavedStickers(data.stickers);
        try {
          localStorage.setItem(savedStickersStorageKey, JSON.stringify(data.stickers));
        } catch {}
      }
      toast.success("Audio vinculado al sticker", { id: toastId });
    } catch (err: any) {
      toast.error(err?.message || "Error al vincular audio", { id: toastId });
    } finally {
      if (stickerAudioInputRef.current) stickerAudioInputRef.current.value = "";
    }
  };

  const getCleanAudioMimeAndExt = (rawMime: string) => {
    const base = (rawMime || "").split(";")[0].trim().toLowerCase();
    if (base === "audio/mp4" || base === "audio/x-m4a") {
      return { cleanMime: "audio/mp4", ext: "m4a" };
    }
    if (base === "audio/ogg") {
      return { cleanMime: "audio/ogg", ext: "ogg" };
    }
    if (base === "audio/mpeg") {
      return { cleanMime: "audio/mpeg", ext: "mp3" };
    }
    if (base === "audio/wav" || base === "audio/wave") {
      return { cleanMime: "audio/wav", ext: "wav" };
    }
    return { cleanMime: "audio/webm", ext: "webm" };
  };

  const pickSupportedAudioMime = () => {
    if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
      return "";
    }
    const candidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/ogg;codecs=opus",
      "audio/ogg",
      "audio/mp4",
    ];
    for (const c of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(c)) return c;
      } catch {}
    }
    return "";
  };

  const clearAudioPreviewState = useCallback(() => {
    if (audioPreviewUrlRef.current) {
      try {
        URL.revokeObjectURL(audioPreviewUrlRef.current);
      } catch {}
      audioPreviewUrlRef.current = null;
    }
    setAudioPreview(null);
    setRecordedAudioBlob(null);
    setRecordingTime(0);
  }, []);

  const sendAudioBlob = async (blob: Blob, rawMime?: string) => {
    if (!blob || blob.size === 0) return;
    setUploadingFile(true);
    const toastId = toast.loading("Enviando nota de voz...");

    try {
      const { cleanMime, ext } = getCleanAudioMimeAndExt(rawMime || blob.type || "audio/webm");
      const fileName = `nota_voz_${Date.now()}.${ext}`;
      const audioFile = new File([blob], fileName, { type: cleanMime });

      const mediaUrl = await uploadBlobToStorage(audioFile, cleanMime);

      const res = await fetch("/api/internal-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelId,
          content: "",
          mediaUrl,
          mediaType: cleanMime,
          fileName: "Nota de voz",
          fileSize: audioFile.size,
          replyTo: replyTo
            ? {
                content: replyTo.content || (replyTo.mediaUrl ? "📎 Archivo adjunto" : "Mensaje"),
                author: replyTo.senderName || "Compañero",
              }
            : null,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al registrar nota de voz");

      const saved: InternalMessage = data.message;
      appendUniqueMessage(saved);
      setReplyTo(null);
      clearAudioPreviewState();
      setTimeout(() => scrollToBottom("smooth"), 80);

      broadcastMessage(saved);

      if (onNewMessageSent) onNewMessageSent(saved);
      toast.success("Nota de voz enviada", { id: toastId });
    } catch (err: any) {
      console.error("[InternalChat] Error enviando nota de voz:", err);
      toast.error(err?.message || "Error al enviar nota de voz", { id: toastId });
    } finally {
      setUploadingFile(false);
    }
  };

  // Grabar Nota de Voz
  const startRecording = async () => {
    try {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        toast.error("Tu navegador o dispositivo no soporta grabación de audio");
        return;
      }

      clearAudioPreviewState();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordingStreamRef.current = stream;

      const selectedMime = pickSupportedAudioMime();
      const mr = selectedMime
        ? new MediaRecorder(stream, { mimeType: selectedMime })
        : new MediaRecorder(stream);

      recordedMimeRef.current = mr.mimeType || selectedMime || "audio/webm";
      recordingActionRef.current = "preview";
      audioChunksRef.current = [];

      mr.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      mr.onstop = () => {
        if (recordingTimerRef.current) {
          clearInterval(recordingTimerRef.current);
          recordingTimerRef.current = null;
        }
        stream.getTracks().forEach((track) => track.stop());
        if (recordingStreamRef.current === stream) {
          recordingStreamRef.current = null;
        }
        mediaRecorderRef.current = null;
        setIsRecording(false);

        const action = recordingActionRef.current;
        const { cleanMime } = getCleanAudioMimeAndExt(recordedMimeRef.current);
        const audioBlob = new Blob(audioChunksRef.current, { type: cleanMime });
        audioChunksRef.current = [];

        if (action === "cancel") {
          clearAudioPreviewState();
          return;
        }

        if (audioBlob.size < 200) {
          clearAudioPreviewState();
          toast.warning("Grabación muy corta. Habla al menos 1 segundo para enviar el audio.");
          return;
        }

        if (action === "send") {
          void sendAudioBlob(audioBlob, cleanMime);
          return;
        }

        const previewUrl = URL.createObjectURL(audioBlob);
        audioPreviewUrlRef.current = previewUrl;
        setRecordedAudioBlob(audioBlob);
        setRecordedAudioMime(cleanMime);
        setAudioPreview(previewUrl);
      };

      mr.start(250);
      mediaRecorderRef.current = mr;
      setIsRecording(true);
      setRecordingTime(0);

      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = setInterval(() => {
        setRecordingTime((prev) => prev + 1);
      }, 1000);
    } catch (err: any) {
      console.warn("[InternalChat] Error micrófono:", err);
      const blocked = err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError";
      toast.error(blocked ? "Permiso de micrófono bloqueado" : "No se pudo acceder al micrófono");
    }
  };

  const stopRecording = () => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== "inactive") {
      recordingActionRef.current = "preview";
      try {
        mr.requestData();
      } catch {}
      mr.stop();
      setIsRecording(false);
    }
  };

  const stopAndSendRecording = () => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== "inactive") {
      recordingActionRef.current = "send";
      try {
        mr.requestData();
      } catch {}
      mr.stop();
      setIsRecording(false);
    }
  };

  const cancelRecording = () => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    recordingActionRef.current = "cancel";
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== "inactive") {
      try {
        mr.stop();
      } catch {}
    }
    if (recordingStreamRef.current) {
      recordingStreamRef.current.getTracks().forEach((track) => track.stop());
      recordingStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    setIsRecording(false);
    clearAudioPreviewState();
  };

  // Liberar micrófono y preview si el usuario cambia de canal o cierra el chat
  useEffect(() => {
    setIsRecording(false);
    clearAudioPreviewState();
    return () => {
      if (recordingTimerRef.current) {
        clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }
      recordingActionRef.current = "cancel";
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        try {
          mediaRecorderRef.current.stop();
        } catch {}
      }
      if (recordingStreamRef.current) {
        recordingStreamRef.current.getTracks().forEach((track) => track.stop());
        recordingStreamRef.current = null;
      }
      if (audioPreviewUrlRef.current) {
        try {
          URL.revokeObjectURL(audioPreviewUrlRef.current);
        } catch {}
        audioPreviewUrlRef.current = null;
      }
    };
  }, [channelId, clearAudioPreviewState]);

  const sendAudioNote = async () => {
    if (!recordedAudioBlob) return;
    await sendAudioBlob(recordedAudioBlob, recordedAudioMime);
  };

  const formatTime = (isoString: string) => {
    try {
      const d = new Date(isoString);
      return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    } catch {
      return "";
    }
  };

  return (
    <div className={`flex flex-col h-full bg-card relative overflow-hidden ${isShaking ? "animate-nudge-shake ring-4 ring-amber-500/50" : ""}`}>
      {/* ── CABECERA DEL CHAT (ESPACIO OPTIMIZADO) ── */}
      <div className="px-2.5 py-2 bg-card/95 backdrop-blur-md border-b border-border/80 flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={onBack}
            className="h-7 w-7 rounded-lg bg-muted/40 hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center border border-border/50 transition-colors cursor-pointer shrink-0"
            title="Volver a la lista de equipo"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>

          <div className="relative shrink-0">
            {isGroup ? (
              <div className="h-7 w-7 rounded-full bg-violet-600 text-white flex items-center justify-center shadow-xs">
                <Users className="h-3.5 w-3.5" />
              </div>
            ) : channelAvatar ? (
              <img
                src={channelAvatar}
                alt={channelName}
                className="h-7 w-7 rounded-full object-cover border border-border shadow-xs"
              />
            ) : (
              <div className="h-7 w-7 rounded-full bg-muted flex items-center justify-center font-bold text-[10px] border border-border text-foreground shadow-xs">
                {channelName.slice(0, 2).toUpperCase()}
              </div>
            )}
            {!isGroup && channelStatus && (
              <span
                className={`absolute bottom-0 right-0 h-2 w-2 rounded-full border border-card ${
                  channelStatus === "online"
                    ? "bg-emerald-500"
                    : channelStatus === "away"
                    ? "bg-amber-400"
                    : channelStatus === "busy"
                    ? "bg-rose-500"
                    : "bg-gray-400"
                }`}
              />
            )}
          </div>

          <div className="min-w-0 flex-1 pr-1">
            <h3 className="text-xs font-bold text-foreground truncate leading-tight tracking-tight">
              {channelName}
            </h3>
            {Object.keys(typingPeers).length > 0 ? (
              <p className="text-[10px] text-violet-400 font-medium truncate leading-none mt-0.5 animate-pulse">
                {(() => {
                  const names = Object.values(typingPeers).map((p) => p.name);
                  if (names.length === 1) return `${isGroup ? `${names[0]} está ` : ""}escribiendo…`;
                  return `${names.slice(0, 2).join(", ")} están escribiendo…`;
                })()}
              </p>
            ) : (
              <p className="text-[10px] text-muted-foreground truncate leading-none mt-0.5">
                {isGroup
                  ? "Canal de equipo"
                  : channelStatus === "online"
                  ? "En línea"
                  : channelStatus === "away"
                  ? "Ausente"
                  : channelStatus === "busy"
                  ? "Atendiendo"
                  : channelStatus?.startsWith("Ocupado")
                  ? channelStatus
                  : "Mensaje directo"}
              </p>
            )}
          </div>
        </div>

        {/* Acciones de la derecha: Expandir + Ventana externa (solo escritorio) + Sincronizar */}
        <div className="flex items-center gap-1 shrink-0">
          {onToggleExpand && (
            <button
              type="button"
              onClick={onToggleExpand}
              className={`hidden lg:flex h-7 px-2 rounded-lg text-[10px] font-bold items-center gap-1 border transition-all cursor-pointer ${
                isExpanded
                  ? "bg-muted/70 hover:bg-muted text-muted-foreground hover:text-foreground border-border/60"
                  : "bg-violet-600/15 hover:bg-violet-600/30 text-violet-400 border-violet-500/30 shadow-xs"
              }`}
              title={isExpanded ? "Reducir a barra lateral" : "Ampliar chat a pantalla completa"}
            >
              {isExpanded ? (
                <>
                  <Minimize2 className="h-3 w-3 text-violet-400" />
                  <span>Reducir</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-3 w-3" />
                  <span>Ampliar</span>
                </>
              )}
            </button>
          )}

          {onPopOut && (
            <button
              type="button"
              onClick={onPopOut}
              className="hidden lg:flex h-7 w-7 rounded-lg bg-muted/40 hover:bg-muted text-muted-foreground hover:text-violet-400 items-center justify-center border border-border/50 transition-colors cursor-pointer"
              title="Sacar este chat a ventana aparte"
            >
              <ExternalLink className="h-3 w-3" />
            </button>
          )}

          <button
            type="button"
            onClick={fetchMessagesManual}
            disabled={refreshing}
            className="h-7 w-7 rounded-lg bg-muted/40 hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center border border-border/50 transition-colors cursor-pointer"
            title="Sincronizar mensajes"
          >
            <RotateCw className={`h-3 w-3 ${refreshing ? "animate-spin text-violet-400" : ""}`} />
          </button>
        </div>
      </div>

      {/* ── CUERPO DE MENSAJES (SCROLL PREMIUM) ── */}
      <div className="flex-1 relative min-h-0 flex flex-col">
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="flex-1 overflow-y-auto px-3 py-3 space-y-3 min-h-0 bg-gradient-to-b from-background/40 to-background/70"
        >
        {loading ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 py-6 text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin text-violet-500" />
            <span className="text-xs font-medium">Cargando mensajes...</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center py-8 text-center text-muted-foreground px-4 my-auto animate-in fade-in zoom-in-95 duration-200">
            <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-violet-600/20 to-indigo-600/10 border border-violet-500/25 text-violet-400 flex items-center justify-center mb-3 shadow-inner">
              <Users className="h-6 w-6" />
            </div>
            <h4 className="text-sm font-bold text-foreground">Inicia la conversación</h4>
            <p className="text-xs text-muted-foreground max-w-[260px] mt-1 leading-relaxed">
              Envía mensajes, notas de voz, capturas técnicas o enlaces con vista previa interactiva.
            </p>
          </div>
        ) : (
          (() => {
            let lastDate = "";

            return messages.map((m) => {
              const isMe = m.senderEmail.toLowerCase() === currentUserEmail.toLowerCase();
              const rawType = (m.mediaType || "").toLowerCase();
              const isSticker = rawType.includes("+sticker");
              const isVideoSticker = isSticker && rawType.startsWith("video/");
              const isImageSticker = isSticker && !isVideoSticker;
              const isVideo = !isSticker && rawType.startsWith("video/");
              const isAudio =
                !isVideo &&
                !isVideoSticker &&
                (rawType.startsWith("audio/") ||
                  (!isSticker && Boolean(m.fileName?.toLowerCase().endsWith(".webm"))) ||
                  m.fileName === "Nota de voz");
              const isImage = !isSticker && rawType.startsWith("image/");
              const canSaveAsSticker = Boolean(m.mediaUrl && (isSticker || isImage || isVideo));
              const isSavedSticker = Boolean(m.mediaUrl && savedStickerUrlSet.has(m.mediaUrl));
              const isStickerOnly = isSticker && !m.content && !m.replyTo;
              const isRecentMsg = Date.now() - new Date(m.createdAt).getTime() < 8000;
              const urls = extractUrls(m.content || "");

              // Agrupador de fecha
              const messageDate = formatDateGroup(m.createdAt);
              let showDateDivider = false;
              if (messageDate && messageDate !== lastDate) {
                showDateDivider = true;
                lastDate = messageDate;
              }

              const isCopied = copiedMessageId === m.id;

              return (
                <React.Fragment key={m.id}>
                  {showDateDivider && (
                    <div className="flex items-center justify-center my-3 select-none">
                      <span className="px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-card/85 border border-border/70 text-muted-foreground shadow-2xs backdrop-blur-xs">
                        {messageDate}
                      </span>
                    </div>
                  )}

                  <div
                    className={`flex flex-col ${isMe ? "items-end" : "items-start"} space-y-1 animate-in fade-in duration-150 group/row`}
                  >
                    {!isMe && isGroup && (
                      <span className="text-[10px] font-bold text-violet-400 pl-1.5 flex items-center gap-1">
                        <span>{m.senderName}</span>
                      </span>
                    )}

                    <div className={`flex items-end gap-1.5 ${isMe ? "flex-row-reverse" : "flex-row"} max-w-full`}>
                      {/* Burbuja Principal */}
                      <div
                        className={`max-w-[85%] sm:max-w-[78%] rounded-2xl text-xs space-y-2 relative transition-all duration-150 ${
                          isStickerOnly
                            ? "px-1.5 py-1.5 bg-transparent border-0 shadow-none"
                            : isMe
                            ? "px-3.5 py-2.5 shadow-xs bg-gradient-to-br from-violet-600 to-indigo-600 text-white rounded-br-xs border border-violet-500/30 shadow-violet-600/10"
                            : "px-3.5 py-2.5 shadow-xs bg-card border border-border/80 text-card-foreground rounded-bl-xs shadow-2xs hover:border-border"
                        }`}
                      >
                        {/* CITA / RESPUESTA PREVIA */}
                        {m.replyTo && (
                          <div
                            className={`mb-1 px-2.5 py-1.5 rounded-xl border-l-2 text-[11px] leading-snug ${
                              isMe
                                ? "bg-black/20 border-white/70 text-white/95"
                                : "bg-muted/80 border-violet-500 text-foreground"
                            }`}
                          >
                            <p className={`font-bold text-[10px] ${isMe ? "text-white" : "text-violet-500"}`}>
                              {m.replyTo.author}
                            </p>
                            <p className="truncate opacity-85 text-[11px] mt-0.5">{m.replyTo.content}</p>
                          </div>
                        )}

                        {/* STICKER DE VIDEO (CON MOVIMIENTO Y AUDIO) */}
                        {isVideoSticker && m.mediaUrl ? (
                          <div className="relative group/stkwrap inline-block">
                            <InternalVideoSticker url={m.mediaUrl} isRecent={isRecentMsg} />
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSaveStickerFromMessage(m);
                              }}
                              disabled={savingStickerUrl === m.mediaUrl}
                              className={`absolute top-2 right-2 z-10 h-7 px-2 rounded-full text-[10px] font-bold flex items-center gap-1 backdrop-blur-md border transition-all cursor-pointer shadow-md ${
                                isSavedSticker
                                  ? "bg-violet-600/90 text-white border-violet-400/50 opacity-0 group-hover/stkwrap:opacity-100"
                                  : "bg-black/65 hover:bg-violet-600 text-white border-white/20 opacity-0 group-hover/stkwrap:opacity-100"
                              }`}
                              title={isSavedSticker ? "Guardado en Mis Stickers" : "Guardar en Mis Stickers"}
                            >
                              {isSavedSticker ? <BookmarkCheck className="h-3 w-3" /> : <Bookmark className="h-3 w-3" />}
                              <span>{isSavedSticker ? "Guardado" : "Guardar"}</span>
                            </button>
                          </div>
                        ) : isImageSticker && m.mediaUrl ? (
                          /* STICKER ANIMADO / TRANSPARENTE (WEBP, GIF, PNG + AUDIO OPCIONAL) */
                          <div className="relative group/stkwrap inline-block">
                            <InternalImageSticker
                              url={m.mediaUrl}
                              audioUrl={m.audioUrl}
                              label={m.fileName || "Sticker"}
                              isRecent={isRecentMsg}
                              onPreview={() =>
                                setPreviewMedia({
                                  url: toCachedMediaUrl(m.mediaUrl!),
                                  type: "image",
                                  name: m.fileName || "Sticker",
                                })
                              }
                            />
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSaveStickerFromMessage(m);
                              }}
                              disabled={savingStickerUrl === m.mediaUrl}
                              className={`absolute -top-1 -right-1 z-10 h-6 px-1.5 rounded-full text-[9px] font-bold flex items-center gap-1 backdrop-blur-md border transition-all cursor-pointer shadow-md ${
                                isSavedSticker
                                  ? "bg-violet-600/90 text-white border-violet-400/50 opacity-0 group-hover/stkwrap:opacity-100"
                                  : "bg-black/70 hover:bg-violet-600 text-white border-white/20 opacity-0 group-hover/stkwrap:opacity-100"
                              }`}
                              title={isSavedSticker ? "Guardado en Mis Stickers" : "Guardar en Mis Stickers"}
                            >
                              {isSavedSticker ? <BookmarkCheck className="h-3 w-3" /> : <Bookmark className="h-3 w-3" />}
                            </button>
                          </div>
                        ) : isImage && m.mediaUrl ? (
                          /* IMAGEN / GIF ADJUNTO CON PREVIEW Y OPCIÓN DE GUARDAR COMO STICKER */
                          <div className="relative group/img overflow-hidden rounded-xl border border-black/10 max-h-56 shadow-xs">
                            <div
                              onClick={() =>
                                setPreviewMedia({
                                  url: toCachedMediaUrl(m.mediaUrl!),
                                  type: "image",
                                  name: m.fileName || "Foto",
                                })
                              }
                              className="cursor-pointer w-full h-full"
                            >
                              <img
                                src={toCachedMediaUrl(m.mediaUrl)}
                                alt="Adjunto"
                                className="w-full h-full object-cover transition-transform duration-200 group-hover/img:scale-105"
                              />
                              <div className="absolute inset-0 bg-black/0 group-hover/img:bg-black/20 transition-colors flex items-center justify-center opacity-0 group-hover/img:opacity-100 pointer-events-none">
                                <span className="px-2 py-1 rounded-lg bg-black/60 text-white text-[10px] font-bold backdrop-blur-xs flex items-center gap-1">
                                  <Maximize2 className="h-3 w-3" /> Ver completa
                                </span>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSaveStickerFromMessage(m);
                              }}
                              disabled={savingStickerUrl === m.mediaUrl}
                              className={`absolute top-2 right-2 z-10 h-7 px-2 rounded-full text-[10px] font-bold flex items-center gap-1 backdrop-blur-md border transition-all cursor-pointer shadow-md opacity-0 group-hover/img:opacity-100 ${
                                isSavedSticker
                                  ? "bg-violet-600/90 text-white border-violet-400/50"
                                  : "bg-black/65 hover:bg-violet-600 text-white border-white/20"
                              }`}
                              title={isSavedSticker ? "Guardado en Mis Stickers" : "Guardar como sticker"}
                            >
                              {isSavedSticker ? <BookmarkCheck className="h-3 w-3" /> : <Bookmark className="h-3 w-3" />}
                              <span>{isSavedSticker ? "Guardado" : "Sticker"}</span>
                            </button>
                          </div>
                        ) : null}

                        {/* VIDEO ADJUNTO (CON OPCIÓN DE GUARDAR COMO STICKER CON AUDIO Y MOVIMIENTO) */}
                        {isVideo && m.mediaUrl && (
                          <div className="relative group/vid">
                            <video
                              src={toCachedMediaUrl(m.mediaUrl)}
                              controls
                              className="w-full rounded-xl max-h-56 bg-black/60 border border-black/20"
                            />
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSaveStickerFromMessage(m);
                              }}
                              disabled={savingStickerUrl === m.mediaUrl}
                              className={`absolute top-2 right-2 z-10 h-7 px-2 rounded-full text-[10px] font-bold flex items-center gap-1 backdrop-blur-md border transition-all cursor-pointer shadow-md opacity-0 group-hover/vid:opacity-100 ${
                                isSavedSticker
                                  ? "bg-violet-600/90 text-white border-violet-400/50"
                                  : "bg-black/70 hover:bg-violet-600 text-white border-white/20"
                              }`}
                              title={isSavedSticker ? "Guardado en Mis Stickers" : "Guardar como sticker con audio"}
                            >
                              {isSavedSticker ? <BookmarkCheck className="h-3 w-3" /> : <Bookmark className="h-3 w-3" />}
                              <span>{isSavedSticker ? "Guardado" : "Guardar sticker"}</span>
                            </button>
                          </div>
                        )}

                        {/* NOTA DE VOZ / AUDIO PLAYER PREMIUM */}
                        {isAudio && m.mediaUrl && (
                          <InternalAudioPlayer url={toCachedMediaUrl(m.mediaUrl)} isMe={isMe} />
                        )}

                        {/* DOCUMENTO / ARCHIVO ADJUNTO */}
                        {m.mediaUrl && !isSticker && !isImage && !isVideo && !isAudio && (
                          <a
                            href={toCachedMediaUrl(m.mediaUrl)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`flex items-center gap-2.5 p-2.5 rounded-xl border transition-all ${
                              isMe
                                ? "bg-white/10 hover:bg-white/20 border-white/20 text-white"
                                : "bg-muted/50 hover:bg-muted border-border/80 text-foreground"
                            }`}
                          >
                            <div className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 ${
                              isMe ? "bg-white/20 text-white" : "bg-violet-600/15 text-violet-500"
                            }`}>
                              <FileText className="h-4 w-4" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="font-bold text-[11px] truncate leading-tight">
                                {m.fileName || "Documento adjunto"}
                              </p>
                              {m.fileSize && (
                                <p className="text-[9px] opacity-75 leading-tight mt-0.5 font-mono">
                                  {(m.fileSize / 1024).toFixed(0)} KB
                                </p>
                              )}
                            </div>
                            <Download className="h-3.5 w-3.5 shrink-0 opacity-80" />
                          </a>
                        )}

                        {/* TEXTO DEL MENSAJE */}
                        {m.content && (
                          <p className="leading-relaxed whitespace-pre-wrap break-words text-xs tracking-normal">
                            {m.content}
                          </p>
                        )}

                        {/* TARJETA DE VISTA PREVIA DE ENLACES WEB */}
                        {urls.length > 0 && (
                          <div className="space-y-1 mt-1">
                            {urls.slice(0, 2).map((linkUrl, i) => (
                              <LinkPreviewCard key={i} url={linkUrl} isMe={isMe} />
                            ))}
                          </div>
                        )}

                        {/* HORA Y LEÍDO */}
                        <div
                          className={`flex items-center justify-end gap-1 text-[9px] pt-0.5 select-none ${
                            isStickerOnly
                              ? "text-muted-foreground"
                              : isMe
                              ? "text-white/80"
                              : "text-muted-foreground"
                          }`}
                        >
                          <span className="font-mono">{formatTime(m.createdAt)}</span>
                          {isMe && (
                            m.readBy && m.readBy.length > 1 ? (
                              <span
                                title="Leído"
                                className="inline-flex items-center gap-0.5 rounded-full bg-amber-300 text-slate-950 px-1.5 py-[1px] text-[8.5px] font-bold leading-none shadow-xs"
                              >
                                <CheckCheck strokeWidth={2.5} className="h-3 w-3" />
                                <span>Leído</span>
                              </span>
                            ) : (
                              <CheckCheck
                                strokeWidth={2}
                                className={`h-3.5 w-3.5 ${isStickerOnly ? "text-muted-foreground/70" : "text-white/65"}`}
                              />
                            )
                          )}
                        </div>
                      </div>

                      {/* BARRA DE ACCIONES RÁPIDAS EN HOVER (RESPONDER / GUARDAR STICKER / COPIAR) */}
                      <div className="opacity-0 group-hover/row:opacity-100 flex items-center gap-0.5 transition-all duration-150 shrink-0 pb-1">
                        {/* Responder */}
                        <button
                          type="button"
                          onClick={() => {
                            setReplyTo(m);
                            textInputRef.current?.focus();
                          }}
                          className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                          title="Responder"
                        >
                          <CornerUpLeft className="h-3.5 w-3.5" />
                        </button>

                        {/* Repetir Guiño estilo MSN */}
                        {isSticker && m.mediaUrl && (
                          <button
                            type="button"
                            onClick={() => launchStickerWink(m, true)}
                            className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-amber-400 transition-colors cursor-pointer"
                            title="Reproducir guiño (MSN)"
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                          </button>
                        )}

                        {/* Guardar en Mis Stickers */}
                        {canSaveAsSticker && (
                          <button
                            type="button"
                            onClick={() => handleSaveStickerFromMessage(m)}
                            disabled={savingStickerUrl === m.mediaUrl}
                            className={`p-1.5 rounded-lg hover:bg-muted transition-colors cursor-pointer ${
                              isSavedSticker
                                ? "text-violet-400"
                                : "text-muted-foreground hover:text-violet-400"
                            }`}
                            title={isSavedSticker ? "Guardado en Mis Stickers" : "Guardar en Mis Stickers"}
                          >
                            {savingStickerUrl === m.mediaUrl ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
                            ) : isSavedSticker ? (
                              <BookmarkCheck className="h-3.5 w-3.5" />
                            ) : (
                              <Bookmark className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}

                        {/* Copiar Texto */}
                        {m.content && (
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(m.content);
                              setCopiedMessageId(m.id);
                              toast.success("Mensaje copiado");
                              setTimeout(() => setCopiedMessageId(null), 1800);
                            }}
                            className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                            title="Copiar texto"
                          >
                            {isCopied ? (
                              <Check className="h-3.5 w-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </React.Fragment>
              );
            });
          })()
        )}
        <div ref={messagesEndRef} />
        </div>

        {/* Botón flotante para volver al final */}
        {showScrollBottom && (
          <button
            type="button"
            onClick={() => scrollToBottom("smooth")}
            className="absolute bottom-3 right-3 z-20 h-9 w-9 rounded-full bg-violet-600 hover:bg-violet-500 text-white shadow-lg shadow-violet-600/30 flex items-center justify-center transition-all animate-in fade-in zoom-in-90 hover:scale-110 active:scale-95 border border-white/20 cursor-pointer"
            title="Volver al final"
            aria-label="Volver al final"
          >
            <ChevronDown className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* ── BARRA DE GRABACIÓN DE AUDIO (ADAPTABLE A BARRA LATERAL Y EXPANDIDO) ── */}
      {isRecording && (
        <div className="px-2.5 py-2 bg-card/95 border-t border-border/80 backdrop-blur-md flex items-center justify-between gap-2 shrink-0 animate-in fade-in duration-150">
          <div className="flex items-center gap-2 min-w-0">
            <div className="h-8 w-8 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-500 flex items-center justify-center shrink-0">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-500 animate-ping" />
            </div>
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-black text-rose-400 font-mono tracking-wider tabular-nums">
                {Math.floor(recordingTime / 60)}:{String(recordingTime % 60).padStart(2, "0")}
              </span>
              {isExpanded && (
                <span className="text-[11px] text-muted-foreground hidden sm:inline truncate">
                  Grabando nota de voz...
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={cancelRecording}
              className={`h-8 rounded-xl bg-muted/60 hover:bg-muted text-muted-foreground hover:text-foreground text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer border border-border/50 ${
                isExpanded ? "px-2.5" : "w-8"
              }`}
              title="Cancelar grabación"
              aria-label="Cancelar grabación"
            >
              <X className="h-3.5 w-3.5" />
              {isExpanded && <span>Cancelar</span>}
            </button>
            <button
              type="button"
              onClick={stopRecording}
              className={`h-8 rounded-xl bg-rose-600/15 hover:bg-rose-600/25 text-rose-400 border border-rose-500/35 text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-95 ${
                isExpanded ? "px-3" : "w-8"
              }`}
              title="Detener y escuchar antes de enviar"
              aria-label="Detener y escuchar"
            >
              <Square className="h-3 w-3 fill-current" />
              {isExpanded && <span>Revisar</span>}
            </button>
            <button
              type="button"
              onClick={stopAndSendRecording}
              disabled={uploadingFile}
              className="h-8 px-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm shadow-violet-600/30 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
              title="Enviar nota de voz ahora"
            >
              {uploadingFile ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <>
                  <Send className="h-3.5 w-3.5" />
                  <span>Enviar</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* ── PREVIEW DE AUDIO GRABADO ANTES DE ENVIAR (SIN RECORTE EN BARRA LATERAL) ── */}
      {audioPreview && !isRecording && (
        <div
          className={`px-2.5 py-2 bg-card/95 border-t border-border/80 backdrop-blur-md shrink-0 animate-in fade-in duration-150 ${
            isExpanded
              ? "flex items-center justify-between gap-3"
              : "flex flex-col gap-2"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1 w-full">
            {isExpanded && (
              <div className="h-8 w-8 rounded-xl bg-violet-600/15 border border-violet-500/30 text-violet-400 flex items-center justify-center shrink-0">
                <Volume2 className="h-4 w-4" />
              </div>
            )}
            <audio
              src={audioPreview}
              controls
              className={`h-8 min-w-0 ${isExpanded ? "flex-1 max-w-sm" : "w-full"}`}
            />
          </div>

          <div
            className={`flex items-center gap-2 shrink-0 ${
              isExpanded ? "" : "justify-between w-full"
            }`}
          >
            {!isExpanded && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground truncate">
                <Volume2 className="h-3.5 w-3.5 text-violet-400 shrink-0" />
                <span>Nota de voz lista</span>
              </span>
            )}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={cancelRecording}
                disabled={uploadingFile}
                className="h-8 w-8 rounded-xl bg-muted/60 hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors cursor-pointer border border-border/50 disabled:opacity-50"
                title="Descartar audio"
                aria-label="Descartar audio"
              >
                <X className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={sendAudioNote}
                disabled={uploadingFile}
                className="h-8 px-3.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm shadow-violet-600/30 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
              >
                {uploadingFile ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <>
                    <Send className="h-3.5 w-3.5" />
                    <span>{isExpanded ? "Enviar Audio" : "Enviar"}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── BANNER DE RESPUESTA A MENSAJE (REPLY-TO) ── */}
      {replyTo && (
        <div className="px-3 py-1.5 bg-muted/80 border-t border-border/70 flex items-center justify-between gap-2 shrink-0 animate-in slide-in-from-bottom-2 duration-150">
          <div className="border-l-2 border-violet-500 pl-2 text-xs min-w-0">
            <p className="font-bold text-[10px] text-violet-400">
              Respondiendo a {replyTo.senderName || "Compañero"}
            </p>
            <p className="truncate text-muted-foreground text-[11px]">
              {replyTo.content || (replyTo.mediaUrl ? "📎 Archivo adjunto" : "Mensaje")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setReplyTo(null)}
            className="p-1 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            title="Cancelar respuesta"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* ── BARRA DE ENTRADA INFERIOR (COMPACTA Y ADAPTABLE) ── */}
      {!isRecording && !audioPreview && (
        <form
          onSubmit={handleSendMessage}
          className="px-2.5 py-2 bg-card/95 border-t border-border/80 backdrop-blur-md flex items-center gap-1 sm:gap-1.5 shrink-0 min-w-0"
        >
          {/* Input oculto para adjuntar archivo */}
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileSelect}
            className="hidden"
            accept="*/*"
          />

          {/* Botón Adjuntar Archivo */}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploadingFile}
            className="h-8 w-8 rounded-xl bg-muted/40 hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center border border-border/60 transition-all shrink-0 cursor-pointer disabled:opacity-50 active:scale-95"
            title="Adjuntar archivo o imagen"
          >
            {uploadingFile ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-500" />
            ) : (
              <Paperclip className="h-3.5 w-3.5" />
            )}
          </button>

          {/* Botón Zumbido MSN Elegante e Integrado */}
          <button
            type="button"
            onClick={handleSendNudge}
            disabled={nudgeCooldown}
            className={`h-8 w-8 rounded-xl flex items-center justify-center border transition-all shrink-0 cursor-pointer active:scale-90 ${
              nudgeCooldown
                ? "bg-muted/30 text-muted-foreground/40 border-border/40 cursor-not-allowed"
                : "bg-amber-500/10 hover:bg-amber-500/20 text-amber-500 hover:text-amber-400 border-amber-500/30 hover:border-amber-500/50 shadow-xs"
            }`}
            title={nudgeCooldown ? "Zumbido en enfriamiento (15s)" : "Enviar Zumbido (Zumbón de MSN)"}
          >
            <Zap className={`h-3.5 w-3.5 ${nudgeCooldown ? "opacity-40" : "fill-amber-500"}`} />
          </button>

          {/* Inputs ocultos para subir sticker o audio de sticker */}
          <input
            type="file"
            ref={stickerFileInputRef}
            onChange={handleUploadCustomSticker}
            className="hidden"
            accept="image/webp,image/gif,image/png,image/jpeg,video/mp4,video/webm,video/quicktime"
          />
          <input
            type="file"
            ref={stickerAudioInputRef}
            onChange={handleAttachAudioToSticker}
            className="hidden"
            accept="audio/*"
          />

          {/* Botón Emojis & Stickers Premium */}
          <button
            ref={pickerButtonRef}
            type="button"
            onClick={() => setShowStickers((v) => !v)}
            className={`h-8 w-8 rounded-xl flex items-center justify-center border transition-all shrink-0 cursor-pointer active:scale-95 ${
              showStickers
                ? "bg-violet-600 text-white border-violet-500 shadow-sm"
                : "bg-muted/40 hover:bg-muted text-muted-foreground hover:text-violet-400 border-border/60 shadow-2xs"
            }`}
            title="Emojis y Stickers"
          >
            <Smile className="h-3.5 w-3.5" />
          </button>

          {/* Campo de Texto Central con altura cómoda sin zoom iOS */}
          <div className="flex-1 min-w-0 h-9 sm:h-8 bg-muted/30 hover:bg-muted/50 focus-within:bg-muted/70 focus-within:ring-1 focus-within:ring-violet-500/30 focus-within:border-violet-500/50 border border-border/60 rounded-lg px-2.5 flex items-center transition-all">
            <input
              ref={textInputRef}
              type="text"
              value={draft}
              onChange={(e) => handleDraftChange(e.target.value)}
              onPaste={handlePaste}
              placeholder={isExpanded ? "Escribe un mensaje o presiona Enter..." : "Mensaje..."}
              className="w-full bg-transparent text-base sm:text-xs text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
            />
          </div>

          {/* Si está en pantalla expandida, mostramos ambos (Mic y Send).
              Si está en barra lateral angosta: switch dinámico inteligente (Mic cuando vacío, Send cuando hay texto)
              para aprovechar el 100% del espacio sin cortar ningún botón. */}
          {isExpanded ? (
            <>
              <button
                type="button"
                onClick={startRecording}
                disabled={uploadingFile || isRecording}
                className="h-8 w-8 rounded-lg bg-muted/40 hover:bg-muted text-muted-foreground hover:text-violet-400 flex items-center justify-center border border-border/50 transition-all shrink-0 cursor-pointer disabled:opacity-50 active:scale-95 shadow-2xs"
                title="Grabar nota de voz"
              >
                <Mic className="h-3.5 w-3.5" />
              </button>

              <button
                type="submit"
                disabled={!draft.trim() || sending}
                className="h-8 w-8 rounded-lg bg-violet-600 hover:bg-violet-500 text-white flex items-center justify-center shadow-sm shadow-violet-600/30 transition-all shrink-0 cursor-pointer active:scale-95 disabled:opacity-30 disabled:pointer-events-none"
                title="Enviar mensaje"
              >
                {sending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
              </button>
            </>
          ) : draft.trim() ? (
            <button
              type="submit"
              disabled={sending}
              className="h-8 w-8 rounded-lg bg-violet-600 hover:bg-violet-500 text-white flex items-center justify-center shadow-sm shadow-violet-600/30 transition-all shrink-0 cursor-pointer active:scale-95"
              title="Enviar mensaje"
            >
              {sending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={startRecording}
              disabled={uploadingFile || isRecording}
              className="h-8 w-8 rounded-lg bg-muted/40 hover:bg-muted text-muted-foreground hover:text-violet-400 flex items-center justify-center border border-border/50 transition-all shrink-0 cursor-pointer disabled:opacity-50 active:scale-95 shadow-2xs"
              title="Grabar nota de voz"
            >
              <Mic className="h-3.5 w-3.5" />
            </button>
          )}
        </form>
      )}

      {/* ── SELECTOR UNIFICADO DE EMOJIS Y STICKERS (SIN RECORTE EN BARRA LATERAL) ── */}
      {showStickers && !isRecording && !audioPreview && (
        <div
          ref={pickerRef}
          className={`absolute z-50 bg-card/98 border border-border/90 rounded-2xl shadow-2xl backdrop-blur-xl overflow-hidden animate-in fade-in zoom-in-95 duration-150 flex flex-col ${
            isExpanded
              ? "bottom-[54px] left-3 w-[364px] max-w-[calc(100%-24px)]"
              : "bottom-[52px] left-2 right-2"
          }`}
        >
          {/* Pestañas superiores */}
          <div className="px-2.5 pt-2 pb-1.5 border-b border-border/70 flex items-center justify-between gap-1.5 bg-muted/20">
            <div className="flex items-center gap-1 p-0.5 rounded-xl bg-muted/60 border border-border/60 flex-1 min-w-0">
              <button
                type="button"
                onClick={() => setPickerTab("emojis")}
                className={`flex-1 py-1 px-2 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer truncate ${
                  pickerTab === "emojis"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Emojis
              </button>
              <button
                type="button"
                onClick={() => setPickerTab("saved")}
                className={`flex-1 py-1 px-2 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer truncate flex items-center justify-center gap-1 ${
                  pickerTab === "saved"
                    ? "bg-card text-violet-400 shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>Mis Stickers</span>
                {savedStickers.length > 0 && (
                  <span className="px-1 rounded-full bg-violet-500/20 text-violet-400 text-[9px] font-mono">
                    {savedStickers.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setPickerTab("sekunet")}
                className={`flex-1 py-1 px-2 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer truncate ${
                  pickerTab === "sekunet"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Sekunet
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowStickers(false)}
              className="h-7 w-7 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted flex items-center justify-center transition-colors cursor-pointer shrink-0"
              aria-label="Cerrar selector"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* TAB 1: EMOJIS */}
          {pickerTab === "emojis" && (
            <div className="p-2.5 space-y-2">
              <div className="relative">
                <Search className="h-3 w-3 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={emojiSearch}
                  onChange={(e) => setEmojiSearch(e.target.value)}
                  placeholder="Buscar emoji (ej: risa, fuego, ok)..."
                  className="w-full h-7 pl-7 pr-6 rounded-lg bg-muted/50 border border-border/60 text-[11px] text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-1 focus:ring-violet-500/40"
                />
                {emojiSearch && (
                  <button
                    type="button"
                    onClick={() => setEmojiSearch("")}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-0.5 cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              {!emojiSearch.trim() && (
                <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                  <button
                    type="button"
                    onClick={() => setEmojiCategory("recent")}
                    className={`px-2 py-1 rounded-lg text-[10px] font-semibold shrink-0 transition-colors cursor-pointer ${
                      emojiCategory === "recent"
                        ? "bg-violet-600/20 text-violet-300 border border-violet-500/35"
                        : "text-muted-foreground hover:bg-muted border border-transparent"
                    }`}
                  >
                    ⏱ Recientes
                  </button>
                  {(Object.keys(EMOJI_GROUPS) as Array<keyof typeof EMOJI_GROUPS>).map((catKey) => (
                    <button
                      key={catKey}
                      type="button"
                      onClick={() => setEmojiCategory(catKey)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-semibold shrink-0 transition-colors cursor-pointer ${
                        emojiCategory === catKey
                          ? "bg-violet-600/20 text-violet-300 border border-violet-500/35"
                          : "text-muted-foreground hover:bg-muted border border-transparent"
                      }`}
                    >
                      {EMOJI_GROUPS[catKey].icon} {EMOJI_GROUPS[catKey].label}
                    </button>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-8 gap-1 max-h-48 overflow-y-auto pr-0.5">
                {(() => {
                  const q = emojiSearch.trim().toLowerCase();
                  const list = q
                    ? ALL_EMOJIS.filter((item) => item.k.includes(q) || item.e.includes(q)).map((item) => item.e)
                    : emojiCategory === "recent"
                    ? recentEmojis
                    : EMOJI_GROUPS[emojiCategory].items.map((item) => item.e);

                  if (list.length === 0) {
                    return (
                      <p className="col-span-8 py-6 text-center text-[11px] text-muted-foreground">
                        Sin resultados para &ldquo;{emojiSearch}&rdquo;
                      </p>
                    );
                  }

                  return list.map((emo, idx) => (
                    <button
                      key={`${emo}_${idx}`}
                      type="button"
                      onClick={() => handleInsertEmoji(emo)}
                      className="h-8 w-full rounded-lg hover:bg-violet-500/15 active:scale-90 flex items-center justify-center text-lg leading-none transition-all cursor-pointer"
                    >
                      {emo}
                    </button>
                  ));
                })()}
              </div>
            </div>
          )}

          {/* TAB 2: MIS STICKERS GUARDADOS (ANIMADOS Y CON AUDIO) */}
          {pickerTab === "saved" && (
            <div
              className={`p-2.5 space-y-2 rounded-xl transition-colors ${
                stickerDropActive ? "bg-violet-500/15 ring-2 ring-violet-500/50" : ""
              }`}
              tabIndex={0}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!stickerDropActive) setStickerDropActive(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                  setStickerDropActive(false);
                }
              }}
              onDrop={async (e) => {
                e.preventDefault();
                e.stopPropagation();
                setStickerDropActive(false);
                const files = Array.from(e.dataTransfer.files || []).filter((f) =>
                  f.type.startsWith("image/") || f.type.startsWith("video/") || /\.(webp|gif|png|mp4|webm|mov)$/i.test(f.name)
                );
                if (files.length === 0) {
                  toast.error("Suelta un sticker .webp, .gif, .png o video corto (.mp4/.webm)");
                  return;
                }
                for (const f of files.slice(0, 5)) {
                  await uploadStickerFile(f);
                }
              }}
              onPaste={async (e) => {
                const items = Array.from(e.clipboardData?.items || []);
                const mediaItem = items.find((it) => it.type.startsWith("image/") || it.type.startsWith("video/"));
                const file = mediaItem?.getAsFile();
                if (file) {
                  e.preventDefault();
                  await uploadStickerFile(file);
                }
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold text-muted-foreground truncate">
                  {stickerDropActive ? "Suelta para guardar en Mis Stickers" : `Mis Stickers (${savedStickers.length}) · arrastra o pega`}
                </span>
                <button
                  type="button"
                  onClick={() => stickerFileInputRef.current?.click()}
                  disabled={uploadingSticker}
                  className="h-6 px-2 rounded-lg bg-violet-600/15 hover:bg-violet-600/25 text-violet-400 border border-violet-500/30 text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                  title="Subir WebP, GIF, PNG o video corto (MP4/WebM) con audio"
                >
                  {uploadingSticker ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Plus className="h-3 w-3" />
                  )}
                  <span>Subir</span>
                </button>
              </div>

              {loadingStickers && savedStickers.length === 0 ? (
                <div className="py-8 flex items-center justify-center gap-2 text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin text-violet-500" />
                  <span className="text-[11px]">Cargando stickers...</span>
                </div>
              ) : savedStickers.length === 0 ? (
                <div className="py-6 px-3 text-center space-y-1.5 rounded-xl bg-muted/30 border border-dashed border-border/70">
                  <Bookmark className="h-5 w-5 text-violet-400/70 mx-auto" />
                  <p className="text-[11px] font-semibold text-foreground">Aún no tienes stickers guardados</p>
                  <p className="text-[10px] text-muted-foreground leading-relaxed">
                    Guarda cualquier sticker, GIF o video con audio directo desde el chat con el ícono de marcador, o súbelo con <strong>+ Subir</strong>.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-4 gap-2 max-h-52 overflow-y-auto pr-0.5">
                  {savedStickers.map((stk) => {
                    const isVid = (stk.mediaType || "").toLowerCase().startsWith("video/");
                    const hasSound = Boolean(isVid || stk.hasAudio || stk.audioUrl);
                    const cachedThumb = toCachedMediaUrl(stk.url);

                    return (
                      <div
                        key={stk.id}
                        className="relative group/sv rounded-xl bg-muted/35 hover:bg-violet-500/10 border border-border/50 hover:border-violet-500/40 transition-all overflow-hidden aspect-square flex items-center justify-center"
                      >
                        <button
                          type="button"
                          onClick={() => handleSendSavedSticker(stk)}
                          className="w-full h-full p-1 flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
                          title={`Enviar ${stk.label}${hasSound ? " (con audio)" : ""}`}
                        >
                          {isVid ? (
                            <video
                              src={cachedThumb}
                              autoPlay
                              loop
                              muted
                              playsInline
                              preload="metadata"
                              className="w-full h-full object-cover rounded-lg pointer-events-none"
                            />
                          ) : (
                            <img
                              src={cachedThumb}
                              alt={stk.label}
                              className="w-full h-full object-contain rounded-lg group-hover/sv:scale-105 transition-transform"
                            />
                          )}
                        </button>

                        {/* Indicador de audio */}
                        {hasSound && (
                          <span
                            className="pointer-events-none absolute bottom-1 left-1 h-4 px-1 rounded-md bg-black/70 text-white text-[8px] font-bold flex items-center gap-0.5 backdrop-blur-xs"
                            title="Incluye audio"
                          >
                            <Volume2 className="h-2.5 w-2.5 text-violet-300" />
                          </span>
                        )}

                        {/* Vincular audio opcional a sticker de imagen/GIF */}
                        {!isVid && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAudioTargetSticker(stk);
                              stickerAudioInputRef.current?.click();
                            }}
                            className="absolute top-1 left-1 h-5 w-5 rounded-md bg-black/70 hover:bg-violet-600 text-white flex items-center justify-center opacity-0 group-hover/sv:opacity-100 transition-opacity cursor-pointer"
                            title={stk.audioUrl ? "Cambiar audio del sticker" : "Agregar audio a este sticker"}
                          >
                            <Music className="h-2.5 w-2.5" />
                          </button>
                        )}

                        {/* Eliminar sticker guardado */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteSavedSticker(stk.id);
                          }}
                          className="absolute top-1 right-1 h-5 w-5 rounded-md bg-black/70 hover:bg-rose-600 text-white flex items-center justify-center opacity-0 group-hover/sv:opacity-100 transition-opacity cursor-pointer"
                          title="Eliminar de Mis Stickers"
                        >
                          <Trash2 className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: STICKERS ANIMADOS DE SEKUNET */}
          {pickerTab === "sekunet" && (
            <div className="p-2.5">
              <div className="grid grid-cols-4 gap-2 max-h-60 overflow-y-auto pr-0.5">
                {SEK_STICKERS.map((stk) => (
                  <button
                    key={stk.id}
                    type="button"
                    onClick={() => handleSendSticker(stk)}
                    className="p-1.5 rounded-xl hover:bg-violet-500/10 border border-transparent hover:border-violet-500/30 transition-all flex flex-col items-center gap-1 cursor-pointer group/stk active:scale-95"
                    title={stk.label}
                  >
                    <img
                      src={stk.url}
                      alt={stk.label}
                      className="h-10 w-10 object-contain group-hover/stk:scale-110 transition-transform"
                    />
                    <span className="text-[9px] text-muted-foreground truncate max-w-full leading-none">
                      {stk.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── GUIÑO FLOTANTE ESTILO MSN MESSENGER EXPANDIDO A MEDIA PANTALLA GLOBAL (PORTAL) ── */}
      {activeWink && typeof document !== "undefined" &&
        createPortal(
          <InternalWinkOverlay wink={activeWink} fullscreen onClose={closeActiveWink} />,
          document.body
        )}

      {/* ── MODAL LIGHTBOX DE IMÁGENES ── */}
      {previewMedia && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4 animate-in fade-in duration-150"
          onClick={() => setPreviewMedia(null)}
        >
          <div
            className="relative max-w-2xl max-h-[85vh] bg-card rounded-2xl overflow-hidden shadow-2xl border border-border"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="absolute top-3 right-3 z-10">
              <button
                type="button"
                onClick={() => setPreviewMedia(null)}
                className="h-8 w-8 rounded-full bg-black/60 text-white hover:bg-black grid place-items-center transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={toCachedMediaUrl(previewMedia.url)}
              alt={previewMedia.name || "Preview"}
              className="max-h-[80vh] w-auto object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}

// ── REPRODUCTOR DE AUDIO ELEGANTE CON CONTROL DE VELOCIDAD Y FORMA DE ONDA ──
function InternalAudioPlayer({ url, isMe }: { url: string; isMe: boolean }) {
  const cachedUrl = toCachedMediaUrl(url);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);

  const speedCycle = [1, 1.5, 2];

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;

    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onEnded = () => {
      setPlaying(false);
      setCurrentTime(0);
    };
    const syncDuration = () => {
      if (isFinite(a.duration) && a.duration > 0) {
        setDuration(a.duration);
      } else if (a.seekable && a.seekable.length > 0) {
        const end = a.seekable.end(a.seekable.length - 1);
        if (isFinite(end) && end > 0) setDuration(end);
      }
    };
    const onTime = () => {
      setCurrentTime(a.currentTime);
      syncDuration();
    };
    const onLoaded = () => {
      syncDuration();
    };

    a.addEventListener("play", onPlay);
    a.addEventListener("pause", onPause);
    a.addEventListener("ended", onEnded);
    a.addEventListener("timeupdate", onTime);
    a.addEventListener("loadedmetadata", onLoaded);
    a.addEventListener("durationchange", onLoaded);

    return () => {
      a.removeEventListener("play", onPlay);
      a.removeEventListener("pause", onPause);
      a.removeEventListener("ended", onEnded);
      a.removeEventListener("timeupdate", onTime);
      a.removeEventListener("loadedmetadata", onLoaded);
      a.removeEventListener("durationchange", onLoaded);
    };
  }, []);

  const togglePlay = () => {
    const a = audioRef.current;
    if (!a) return;
    if (playing) a.pause();
    else a.play().catch(() => {});
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const a = audioRef.current;
    if (!a) return;
    const time = Number(e.target.value);
    a.currentTime = time;
    setCurrentTime(time);
  };

  const toggleSpeed = () => {
    const a = audioRef.current;
    if (!a) return;
    const nextIdx = (speedCycle.indexOf(playbackRate) + 1) % speedCycle.length;
    const nextSpeed = speedCycle[nextIdx];
    a.playbackRate = nextSpeed;
    setPlaybackRate(nextSpeed);
  };

  const fmt = (sec: number) => {
    if (!isFinite(sec) || isNaN(sec)) return "0:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, "0")}`;
  };

  return (
    <div
      className={`flex items-center gap-2.5 p-2 rounded-2xl min-w-[220px] max-w-[280px] transition-all ${
        isMe
          ? "bg-black/20 border border-white/20 text-white shadow-inner"
          : "bg-card/90 border border-border/80 text-foreground shadow-xs"
      }`}
    >
      <audio ref={audioRef} src={cachedUrl} preload="metadata" />

      {/* Botón Play / Pause */}
      <button
        type="button"
        onClick={togglePlay}
        className={`h-8 w-8 rounded-xl grid place-items-center shrink-0 transition-all active:scale-90 shadow-sm cursor-pointer ${
          isMe
            ? "bg-white text-violet-600 hover:bg-white/95"
            : "bg-violet-600 text-white hover:bg-violet-500 shadow-violet-600/30"
        }`}
      >
        {playing ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current ml-0.5" />}
      </button>

      {/* Onda y Slider */}
      <div className="flex-1 min-w-0 flex flex-col justify-center space-y-1">
        <div className="relative flex items-center">
          <input
            type="range"
            min={0}
            max={duration || 100}
            value={currentTime}
            onChange={handleSeek}
            className="w-full h-1.5 bg-black/25 dark:bg-white/20 rounded-lg appearance-none cursor-pointer accent-violet-400"
          />
        </div>
        <div
          className={`flex items-center justify-between text-[10px] font-mono leading-none ${
            isMe ? "text-white/80" : "text-muted-foreground"
          }`}
        >
          <span>{fmt(currentTime)}</span>
          <span>{fmt(duration)}</span>
        </div>
      </div>

      {/* Selector de Velocidad (1x, 1.5x, 2x) */}
      <button
        type="button"
        onClick={toggleSpeed}
        className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tracking-tight transition-colors shrink-0 cursor-pointer ${
          isMe
            ? "bg-white/20 hover:bg-white/30 text-white"
            : "bg-muted hover:bg-muted/80 text-foreground border border-border/60"
        }`}
        title="Cambiar velocidad de reproducción"
      >
        {playbackRate}x
      </button>
    </div>
  );
}

// ── STICKER DE VIDEO ANIMADO CON AUDIO INTEGRADO ──
function InternalVideoSticker({ url, isRecent }: { url: string; isRecent?: boolean }) {
  const cachedUrl = toCachedMediaUrl(url);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);

  const triedAutoPlayRef = useRef(false);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || triedAutoPlayRef.current) return;
    triedAutoPlayRef.current = true;
    if (isRecent) {
      v.muted = false;
      v.play()
        .then(() => setMuted(false))
        .catch(() => {
          v.muted = true;
          setMuted(true);
          v.play().catch(() => {});
        });
    } else {
      v.muted = true;
      setMuted(true);
      v.play().catch(() => {});
    }
  }, [cachedUrl, isRecent]);

  const toggleSound = () => {
    const v = videoRef.current;
    if (!v) return;
    if (muted) {
      v.currentTime = 0;
      v.muted = false;
      v.play()
        .then(() => setMuted(false))
        .catch(() => {
          v.muted = true;
          setMuted(true);
        });
    } else {
      v.muted = true;
      setMuted(true);
    }
  };

  return (
    <div
      onClick={toggleSound}
      className="relative w-44 h-44 sm:w-48 sm:h-48 rounded-2xl overflow-hidden bg-black/50 border border-border/50 shadow-md cursor-pointer select-none group/vstk"
      title={muted ? "Tocar para reproducir con audio" : "Tocar para silenciar"}
    >
      <video
        ref={videoRef}
        src={cachedUrl}
        loop
        playsInline
        autoPlay
        muted={muted}
        className="w-full h-full object-cover"
      />
      <div
        className={`absolute bottom-2 right-2 px-2 py-0.5 rounded-full text-[10px] font-bold flex items-center gap-1 backdrop-blur-md border shadow-sm transition-all ${
          muted
            ? "bg-black/70 text-white/90 border-white/15 group-hover/vstk:bg-violet-600/90"
            : "bg-violet-600/90 text-white border-violet-300/40"
        }`}
      >
        {muted ? (
          <>
            <VolumeX className="h-3 w-3" />
            <span>Audio</span>
          </>
        ) : (
          <>
            <Volume2 className="h-3 w-3 animate-pulse" />
            <span>Sonido</span>
          </>
        )}
      </div>
    </div>
  );
}

// ── STICKER DE IMAGEN / GIF / WEBP ANIMADO (CON AUDIO OPCIONAL) ──
function InternalImageSticker({
  url,
  audioUrl,
  label,
  isRecent,
  onPreview,
}: {
  url: string;
  audioUrl?: string | null;
  label: string;
  isRecent?: boolean;
  onPreview: () => void;
}) {
  const cachedUrl = toCachedMediaUrl(url);
  const cachedAudio = audioUrl ? toCachedMediaUrl(audioUrl) : null;
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playingAudio, setPlayingAudio] = useState(false);

  const triedAutoPlayRef = useRef(false);

  useEffect(() => {
    const a = audioRef.current;
    if (!a || !cachedAudio) return;
    const onPlay = () => setPlayingAudio(true);
    const onPause = () => setPlayingAudio(false);
    const onEnded = () => setPlayingAudio(false);
    a.addEventListener("play", onPlay);
    a.addEventListener("pause", onPause);
    a.addEventListener("ended", onEnded);

    if (isRecent && !triedAutoPlayRef.current) {
      triedAutoPlayRef.current = true;
      a.currentTime = 0;
      a.play().catch(() => {});
    }

    return () => {
      a.removeEventListener("play", onPlay);
      a.removeEventListener("pause", onPause);
      a.removeEventListener("ended", onEnded);
    };
  }, [cachedAudio, isRecent]);

  const handleClick = () => {
    if (cachedAudio && audioRef.current) {
      const a = audioRef.current;
      if (playingAudio) {
        a.pause();
        a.currentTime = 0;
      } else {
        a.currentTime = 0;
        a.play().catch(() => {});
      }
      return;
    }
    onPreview();
  };

  return (
    <div
      onClick={handleClick}
      className="relative py-1 flex items-center justify-center cursor-pointer select-none group/istk"
      title={cachedAudio ? (playingAudio ? "Detener audio" : "Tocar para reproducir audio") : label}
    >
      {cachedAudio && <audio ref={audioRef} src={cachedAudio} preload="metadata" />}
      <img
        src={cachedUrl}
        alt={label}
        className={`h-32 w-32 sm:h-36 sm:w-36 object-contain drop-shadow-md rounded-xl transition-transform group-hover/istk:scale-105 ${
          playingAudio ? "ring-2 ring-violet-400/70" : ""
        }`}
      />
      {cachedAudio && (
        <span
          className={`absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold flex items-center gap-1 backdrop-blur-md border shadow-sm ${
            playingAudio
              ? "bg-violet-600 text-white border-violet-300/40"
              : "bg-black/70 text-white/90 border-white/15"
          }`}
        >
          <Volume2 className={`h-2.5 w-2.5 ${playingAudio ? "animate-pulse" : ""}`} />
          <span>{playingAudio ? "Sonando" : "Audio"}</span>
        </span>
      )}
    </div>
  );
}

// ── OVERLAY DE GUIÑO ESTILO MSN MESSENGER (SE DESPLIEGA GRANDE, REPRODUCE ANIMACIÓN + AUDIO Y SE CIERRA) ──
export function InternalWinkOverlay({
  wink,
  onClose,
  fullscreen = false,
  onOpenChat,
}: {
  wink: WinkItem;
  onClose: () => void;
  fullscreen?: boolean;
  onOpenChat?: () => void;
}) {
  const cachedMedia = toCachedMediaUrl(wink.url);
  const cachedAudio = wink.audioUrl ? toCachedMediaUrl(wink.audioUrl) : null;
  const isVideo = wink.mediaType.toLowerCase().startsWith("video/");
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [mutedFallback, setMutedFallback] = useState(false);

  useEffect(() => {
    if (isVideo && videoRef.current) {
      const v = videoRef.current;
      v.currentTime = 0;
      v.muted = false;
      v.play().catch(() => {
        v.muted = true;
        setMutedFallback(true);
        v.play().catch(() => {});
      });
    }
    if (cachedAudio && audioRef.current) {
      const a = audioRef.current;
      a.currentTime = 0;
      a.play().catch(() => {});
    } else if (!isVideo) {
      playWinkChime();
    }
  }, [wink.id, isVideo, cachedAudio]);

  return (
    <div
      onClick={onClose}
      className={`${
        fullscreen
          ? "fixed inset-0 z-[999999] bg-slate-950/70 backdrop-blur-[4px]"
          : "absolute inset-0 z-40 bg-slate-950/60 backdrop-blur-[3px]"
      } flex flex-col items-center justify-center p-4 animate-in fade-in zoom-in-75 duration-200 select-none`}
    >
      <div
        onClick={(e) => {
          e.stopPropagation();
          if (mutedFallback && videoRef.current) {
            videoRef.current.muted = false;
            setMutedFallback(false);
          }
        }}
        className="relative flex flex-col items-center gap-3 animate-in zoom-in-90 duration-300"
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute -top-2 -right-2 z-20 h-7 w-7 rounded-full bg-black/75 hover:bg-black text-white/90 border border-white/20 grid place-items-center shadow-lg cursor-pointer transition-colors"
          title="Cerrar guiño"
          aria-label="Cerrar guiño"
        >
          <X className="h-3.5 w-3.5" />
        </button>

        {cachedAudio && (
          <audio ref={audioRef} src={cachedAudio} autoPlay onEnded={onClose} />
        )}

        {isVideo ? (
          <div className={`relative ${fullscreen ? "w-[min(52vh,82vw)] h-[min(52vh,82vw)] min-w-[240px] min-h-[240px] max-w-[520px] max-h-[520px]" : "w-52 h-52 sm:w-64 sm:h-64"} rounded-3xl overflow-hidden shadow-[0_24px_60px_rgba(124,58,237,0.45)] ring-1 ring-white/20 bg-black/60`}>
            <video
              ref={videoRef}
              src={cachedMedia}
              playsInline
              autoPlay
              onEnded={onClose}
              className="w-full h-full object-cover"
            />
            {mutedFallback && (
              <div className="pointer-events-none absolute bottom-2.5 inset-x-0 flex justify-center">
                <span className="px-2.5 py-0.5 rounded-full bg-black/75 text-white text-[10px] font-bold border border-white/20 flex items-center gap-1">
                  <Volume2 className="h-3 w-3 text-violet-300" /> Tocar para audio
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="relative p-2 flex items-center justify-center">
            <img
              src={cachedMedia}
              alt={wink.label || "Guiño"}
              className={`${fullscreen ? "h-[min(46vh,74vw)] w-[min(46vh,74vw)] min-h-[220px] min-w-[220px] max-h-[480px] max-w-[480px]" : "h-44 w-44 sm:h-56 sm:w-56"} object-contain drop-shadow-[0_18px_42px_rgba(139,92,246,0.5)] animate-bounce`}
              style={{ animationDuration: "1.6s" }}
            />
          </div>
        )}

        <div className="flex items-center gap-2 flex-wrap justify-center">
          {(wink.senderName || wink.label) && (
            <div className="px-3 py-1 rounded-full bg-slate-900/90 border border-violet-500/40 text-white text-[11px] font-bold shadow-lg flex items-center gap-1.5 backdrop-blur-md">
              <Sparkles className="h-3 w-3 text-amber-400" />
              <span className="truncate max-w-[220px]">
                {wink.senderName ? `${wink.senderName} · ` : ""}
                {wink.label || "Guiño"}
              </span>
            </div>
          )}
          {fullscreen && onOpenChat && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenChat();
                onClose();
              }}
              className="px-3 py-1 rounded-full bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-bold shadow-lg transition-colors cursor-pointer"
            >
              Abrir chat
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
