"use client";

import { MisGarantiasModal } from "@/components/mis-garantias-modal";

export function PopoutGarantiasClient({
  agent,
  canCreate,
  canEdit,
}: {
  agent: { email: string; nombre?: string | null; apellido?: string | null };
  canCreate: boolean;
  canEdit: boolean;
}) {
  return (
    <MisGarantiasModal
      isOpen={true}
      embedded={true}
      onClose={() => {
        if (typeof window !== "undefined") window.close();
      }}
      agent={agent}
      canCreate={canCreate}
      canEdit={canEdit}
    />
  );
}
