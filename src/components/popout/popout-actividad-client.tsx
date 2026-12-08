"use client";

import { ModalMyActivity } from "@/components/modal-my-activity";

export function PopoutActividadClient({
  agentEmail,
  agentName,
}: {
  agentEmail: string;
  agentName: string;
}) {
  return (
    <ModalMyActivity
      isOpen={true}
      embedded={true}
      onClose={() => {
        if (typeof window !== "undefined") window.close();
      }}
      agentEmail={agentEmail}
      agentName={agentName}
    />
  );
}
