import { createClient } from "@/lib/supabase/server";
import { queryWithFallback } from "@/lib/supabase/resilient";
import { BookOpen, FileText, Brain, Database, Layers, Search } from "lucide-react";
import { Badge } from "@/components/ui/avatar";
import { ManualesClient } from "@/components/admin/manuales-client";
import { ManualesTabsShell } from "@/components/admin/manuales-tabs-shell";

export const dynamic = "force-dynamic";

export default async function AdminManualesPage() {
  const supabase = createClient();

  const [docsRes, chunksRes] = await Promise.all([
    queryWithFallback(
      "admin_manuales_docs",
      async () => {
        const { data, error } = await supabase
          .from("sek_docs")
          .select("id,name,size,date,created_at")
          .order("created_at", { ascending: false });
        return { data: data || [], error };
      },
      [],
      60000
    ),
    queryWithFallback(
      "admin_manuales_chunks_sample",
      async () => {
        const { data, count, error } = await supabase
          .from("sek_doc_chunks")
          .select("doc_name, content, created_at", { count: "exact" })
          .order("created_at", { ascending: false })
          .limit(5);
        return { data: { chunks: data || [], count: count || 0 }, error };
      },
      { chunks: [], count: 0 },
      60000
    ),
  ]);

  const docs = docsRes.data || [];
  const chunks = chunksRes.data?.chunks || [];
  const totalDocs = docs.length;
  const totalChunks = chunksRes.data?.count || 0;

  const ragArchitectureSlot = (
    <div className="space-y-4">
      <section className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5 shadow-xs space-y-4">
        <h2 className="text-sm font-black flex items-center gap-2">
          <Brain className="h-4 w-4 text-brand-600 dark:text-brand-400" /> Sistema RAG — Cómo funciona
        </h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="p-3.5 rounded-xl bg-muted/40 border border-border/50">
            <p className="font-bold text-xs mb-1">1. Indexación</p>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Los PDFs se dividen en fragmentos de ~1000 caracteres y generan embeddings vectoriales.
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-muted/40 border border-border/50">
            <p className="font-bold text-xs mb-1">2. Búsqueda</p>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              El Asistente Virtual usa textSearch en <code>sek_doc_chunks</code> para hallar el contenido exacto.
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-muted/40 border border-border/50">
            <p className="font-bold text-xs mb-1">3. Contexto</p>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Los fragmentos recuperados se inyectan en el prompt para respuestas técnicas precisas.
            </p>
          </div>
        </div>

        <div className="bg-zinc-950 text-zinc-100 p-3.5 rounded-xl font-mono text-[11px] overflow-x-auto">
          <pre>{`// Código RAG en la Edge Function ia-agent
const words = manualQuery.split(" ").filter(w => w.length > 3).slice(0, 6).join(" | ");
const { data: chunks } = await db
  .from("sek_doc_chunks")
  .select("content, doc_name")
  .textSearch("content", words, { type: "websearch" })
  .limit(4);`}</pre>
        </div>
      </section>

      {chunks && chunks.length > 0 && (
        <section className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5 shadow-xs space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
            <Layers className="h-3.5 w-3.5" /> Chunks Recientes (Muestra)
          </h3>
          <div className="space-y-2">
            {chunks.map((chunk: any, idx: number) => (
              <div key={idx} className="p-3 rounded-xl bg-muted/25 border border-border/60">
                <div className="flex items-center gap-2 mb-1">
                  <Badge variant="muted" className="text-[10px]">{chunk.doc_name}</Badge>
                  <span className="text-[10px] font-mono text-muted-foreground">chunk {idx + 1}</span>
                </div>
                <p className="text-xs text-muted-foreground line-clamp-2">{chunk.content}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );

  return (
    <div className="max-w-[1440px] mx-auto p-4 md:p-5 xl:p-6 space-y-4">
      <header className="rounded-2xl border border-border/60 bg-card px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-sky-500/12 border border-sky-500/25 text-sky-600 dark:text-sky-400 grid place-items-center shrink-0">
            <BookOpen className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg sm:text-xl font-black tracking-tight text-foreground">
                Manuales — Sistema RAG
              </h1>
              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20">
                pgvector
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground truncate mt-0.5">
              Base documental vectorial consultada en vivo por el Asistente Virtual.
            </p>
          </div>
        </div>
      </header>

      {/* Stats RAG Compactos */}
      <section className="grid gap-2.5 grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-border/60 bg-card px-3.5 py-3 flex items-center justify-between gap-2 shadow-xs">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Documentos</p>
            <p className="text-xl font-black tabular-nums mt-0.5">{totalDocs}</p>
          </div>
          <div className="h-8 w-8 rounded-lg bg-sky-500/12 text-sky-600 dark:text-sky-400 grid place-items-center shrink-0">
            <FileText className="h-4 w-4" />
          </div>
        </div>

        <div className="rounded-xl border border-border/60 bg-card px-3.5 py-3 flex items-center justify-between gap-2 shadow-xs">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Chunks</p>
            <p className="text-xl font-black tabular-nums mt-0.5 text-violet-600 dark:text-violet-400">{totalChunks}</p>
          </div>
          <div className="h-8 w-8 rounded-lg bg-violet-500/12 text-violet-600 dark:text-violet-400 grid place-items-center shrink-0">
            <Layers className="h-4 w-4" />
          </div>
        </div>

        <div className="rounded-xl border border-border/60 bg-card px-3.5 py-3 flex items-center justify-between gap-2 shadow-xs">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Vector DB</p>
            <p className="text-lg font-black font-mono mt-0.5 text-emerald-600 dark:text-emerald-400">pgvector</p>
          </div>
          <div className="h-8 w-8 rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 grid place-items-center shrink-0">
            <Database className="h-4 w-4" />
          </div>
        </div>

        <div className="rounded-xl border border-border/60 bg-card px-3.5 py-3 flex items-center justify-between gap-2 shadow-xs">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Motor</p>
            <p className="text-lg font-black font-mono mt-0.5 text-amber-600 dark:text-amber-400">textSearch</p>
          </div>
          <div className="h-8 w-8 rounded-lg bg-amber-500/12 text-amber-600 dark:text-amber-400 grid place-items-center shrink-0">
            <Search className="h-4 w-4" />
          </div>
        </div>
      </section>

      <ManualesTabsShell
        librarySlot={<ManualesClient docs={docs as any[]} />}
        ragSlot={ragArchitectureSlot}
      />
    </div>
  );
}
