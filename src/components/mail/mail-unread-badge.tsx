"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

export function MailUnreadBadge() {
  const [unseen, setUnseen] = useState(0);
  const lastUnseenRef = useRef<number | null>(null);
  const lastUidRef = useRef<number | null>(null);
  const router = useRouter();

  useEffect(() => {
    let active = true;

    const pollSummary = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      try {
        const res = await fetch("/api/mail/sync?summaryOnly=1", {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!active || !data?.configured) return;

        const nextUnseen = Number(data.unseen) || 0;
        const latestUid = Number(data.latestUnread?.uid) || 0;

        setUnseen(nextUnseen);

        const hasNewMail =
          lastUnseenRef.current !== null &&
          ((latestUid > 0 && lastUidRef.current !== null && latestUid > lastUidRef.current) ||
            nextUnseen > lastUnseenRef.current);

        if (hasNewMail && data.latestUnread) {
          const sender = String(data.latestUnread.from || "Remitente");
          const subject = String(data.latestUnread.subject || "(Sin asunto)");
          toast(`Nuevo correo de ${sender}`, {
            description: subject,
            duration: 7000,
            action: {
              label: "Abrir",
              onClick: () => router.push("/correo"),
            },
          });

          try {
            const api = (window as any).electronAPI;
            if (api?.notificarMensajeInterno) {
              api.notificarMensajeInterno({
                remitente: `Correo · ${sender}`,
                mensaje: subject,
              });
            }
          } catch {}
        }

        lastUnseenRef.current = nextUnseen;
        if (latestUid > 0) lastUidRef.current = latestUid;
      } catch {}
    };

    const onCustomUnseen = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      if (detail && typeof detail.unseen === "number") {
        setUnseen(Math.max(0, detail.unseen));
        lastUnseenRef.current = Math.max(0, detail.unseen);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        pollSummary();
      }
    };

    pollSummary();
    const timer = setInterval(pollSummary, 25000);
    window.addEventListener("sekunet:mail-unseen", onCustomUnseen);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("sekunet:mail-unseen", onCustomUnseen);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [router]);

  if (unseen <= 0) return null;

  return (
    <span className="text-[10px] font-bold rounded-full bg-[#0f6cbd] text-white px-2 py-0.5 tabular-nums shadow-xs">
      {unseen > 99 ? "99+" : unseen}
    </span>
  );
}
