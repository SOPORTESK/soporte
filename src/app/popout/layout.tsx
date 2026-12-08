import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getUserWithTimeout } from "@/lib/supabase/resilient";

export const dynamic = "force-dynamic";

export default async function PopoutLayout({ children }: { children: React.ReactNode }) {
  const supabase = createClient();
  const { user } = await getUserWithTimeout(supabase);

  if (!user?.email) {
    redirect("/login");
  }

  return (
    <main id="main" className="h-dvh w-screen overflow-hidden bg-background text-foreground flex flex-col">
      {children}
    </main>
  );
}
