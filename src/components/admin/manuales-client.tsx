"use client";

import { useState, useCallback } from "react";
import { UploadCloud, File, Image as ImageIcon, Video, X, CheckCircle2, Loader2, AlertCircle, Trash2, Search } from "lucide-react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { safeReadJson } from "@/lib/safe-json";

export function ManualesClient({ onUploadComplete, docs = [] }: { onUploadComplete?: () => void; docs?: { id: string; name: string; size?: number; date?: string; created_at?: string }[] }) {
  const [isDragging, setIsDragging] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [docSearch, setDocSearch] = useState("");
  const router = useRouter();

  const onDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const onDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const validFiles: File[] = [];
      for (const f of Array.from(e.dataTransfer.files)) {
        if (f.size > 10 * 1024 * 1024) {
          toast.error(`"${f.name}" excede 10MB`);
          continue;
        }
        validFiles.push(f);
      }
      if (validFiles.length > 0) setFiles((prev) => [...prev, ...validFiles]);
    }
  }, []);

  const MAX_FILE_SIZE = 10 * 1024 * 1024;

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const validFiles: File[] = [];
      for (const f of Array.from(e.target.files!)) {
        if (f.size > MAX_FILE_SIZE) {
          toast.error(`"${f.name}" excede 10MB`);
          continue;
        }
        validFiles.push(f);
      }
      if (validFiles.length > 0) setFiles((prev) => [...prev, ...validFiles]);
    }
  };

  const removeFile = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const uploadFiles = async () => {
    if (files.length === 0) return;
    setUploading(true);
    setProgress(0);

    try {
      const formData = new FormData();
      files.forEach((f) => formData.append("files", f));

      const res = await fetch("/api/admin/manuales/upload", {
        method: "POST",
        body: formData,
      });

      const data = await safeReadJson(res, "Error al subir archivos");

      if (!res.ok) {
        throw new Error(data.error || "Error al subir archivos");
      }

      if (data.processed > 0) {
        if (data.skipped > 0) {
          toast.warning(`${data.processed} archivo(s) procesado(s), ${data.skipped} omitido(s)`);
        } else {
          const chunkTotal = (data.files || []).reduce((s: number, f: any) => s + (f.chunks || 0), 0);
          toast.success(`¡${data.processed} archivo(s) indexado(s)! ${chunkTotal} chunks creados.`);
        }
      }
      if (data.errors?.length > 0) {
        data.errors.forEach((e: any) => toast.error(`${e.file}: ${e.error}`));
      }
      if (data.processed > 0 || !data.errors?.length) {
        setFiles([]);
      }
      router.refresh();
      if (onUploadComplete && data.processed > 0) onUploadComplete();
    } catch (error: any) {
      console.error(error);
      toast.error(error.message || "Error procesando el archivo");
    } finally {
      setUploading(false);
      setProgress(0);
    }
  };

  const deleteDoc = async (docId: string, docName: string) => {
    if (!confirm(`¿Eliminar "${docName}"? Se borrarán todos los chunks asociados.`)) return;
    try {
      const res = await fetch(`/api/admin/manuales/delete?id=${docId}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Error al eliminar");
      toast.success(`"${docName}" eliminado`);
      router.refresh();
    } catch (e: any) {
      toast.error(e.message || "Error al eliminar documento");
    }
  };

  const filteredDocs = docSearch.trim()
    ? docs.filter((d) => d.name.toLowerCase().includes(docSearch.toLowerCase()))
    : docs;

  return (
    <div className="bg-card rounded-2xl border border-border/60 p-4 sm:p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-black flex items-center gap-2">
            <UploadCloud className="h-4 w-4 text-brand-600 dark:text-brand-400" />
            Subir e Indexar Manuales
          </h2>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            PDFs, documentos, imágenes (OCR) o audio/video; se fragmentan automáticamente para el RAG.
          </p>
        </div>
      </div>

      {/* Dropzone compacto */}
      <div
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={`relative rounded-xl border-2 border-dashed p-5 transition-colors flex flex-col items-center justify-center text-center cursor-pointer
          ${isDragging ? "border-brand-500 bg-brand-50 dark:bg-brand-950/20" : "border-border hover:border-brand-400 hover:bg-muted/30"}
          ${uploading ? "pointer-events-none opacity-50" : ""}`}
      >
        <input
          type="file"
          multiple
          accept=".pdf,.docx,.doc,.png,.jpg,.jpeg,.txt,.csv,.md,.json,.xml,.html,.htm,.rtf,.mp3,.wav,.m4a,.ogg,.mp4,.avi,.mov,.mkv,.webm"
          onChange={handleFileSelect}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        />
        <div className="h-10 w-10 rounded-full bg-brand-500/12 text-brand-600 dark:text-brand-400 grid place-items-center mb-2">
          <UploadCloud className="h-5 w-5" />
        </div>
        <p className="text-xs font-bold">Arrastra archivos aquí o haz clic para explorar</p>
        <p className="text-[11px] text-muted-foreground mt-0.5">PDF, DOCX, imágenes, audio/video, TXT, CSV, MD, JSON, HTML (Máx. 10MB)</p>
      </div>

      {/* Lista de archivos a subir */}
      {files.length > 0 && (
        <div className="space-y-2.5 pt-2 border-t border-border/50">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold">Archivos en cola ({files.length})</h3>
            <button
              onClick={uploadFiles}
              disabled={uploading}
              className="px-3.5 py-1.5 bg-brand-600 hover:bg-brand-500 text-white rounded-xl font-bold text-xs flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
            >
              {uploading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Indexando...
                </>
              ) : (
                <>
                  <UploadCloud className="h-3.5 w-3.5" /> Indexar ({files.length})
                </>
              )}
            </button>
          </div>
          <ul className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
            {files.map((f, i) => (
              <li key={i} className="flex items-center justify-between px-3 py-2 rounded-lg border border-border/60 bg-muted/25">
                <div className="flex items-center gap-2.5 min-w-0">
                  {f.type.includes("pdf") || f.name.toLowerCase().endsWith(".pdf") ? (
                    <File className="h-4 w-4 text-red-500 shrink-0" />
                  ) : f.name.toLowerCase().endsWith(".docx") || f.name.toLowerCase().endsWith(".doc") ? (
                    <File className="h-4 w-4 text-blue-500 shrink-0" />
                  ) : f.type.includes("image") ? (
                    <ImageIcon className="h-4 w-4 text-sky-500 shrink-0" />
                  ) : f.type.includes("video") ? (
                    <Video className="h-4 w-4 text-violet-500 shrink-0" />
                  ) : (
                    <File className="h-4 w-4 text-muted-foreground shrink-0" />
                  )}
                  <div className="truncate">
                    <p className="text-xs font-semibold truncate">{f.name}</p>
                    <p className="text-[10px] text-muted-foreground">{(f.size / 1024 / 1024).toFixed(2)} MB</p>
                  </div>
                </div>
                {!uploading && (
                  <button onClick={() => removeFile(i)} className="p-1 hover:bg-rose-500/10 hover:text-rose-500 rounded text-muted-foreground transition-colors cursor-pointer">
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Lista de documentos existentes con búsqueda */}
      {docs.length > 0 && (
        <div className="pt-3 border-t border-border/50 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-black flex items-center gap-1.5">
              <File className="h-3.5 w-3.5 text-muted-foreground" /> Documentos indexados ({docs.length})
            </h3>
            <div className="relative w-full sm:w-64">
              <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={docSearch}
                onChange={(e) => setDocSearch(e.target.value)}
                placeholder="Filtrar manuales..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-border bg-background text-xs focus:outline-none focus:ring-2 focus:ring-brand-500/30"
              />
            </div>
          </div>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 max-h-[380px] overflow-y-auto pr-1">
            {filteredDocs.map((d) => (
              <li key={d.id} className="flex items-center justify-between px-3 py-2 rounded-xl border border-border/60 bg-muted/20 hover:bg-muted/35 transition-colors">
                <div className="flex items-center gap-2 min-w-0">
                  <File className="h-3.5 w-3.5 text-red-500 shrink-0" />
                  <div className="truncate">
                    <p className="text-xs font-semibold truncate">{d.name}</p>
                    <p suppressHydrationWarning className="text-[10px] text-muted-foreground">
                      {d.size ? `${(d.size / 1024).toFixed(1)} KB` : ""}
                      {(() => {
                        const raw = d.date && !Number.isNaN(new Date(d.date).getTime()) ? d.date : d.created_at;
                        if (!raw) return "";
                        const parsed = new Date(raw);
                        return Number.isNaN(parsed.getTime()) ? "" : ` · ${parsed.toLocaleDateString("es-CR")}`;
                      })()}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => deleteDoc(d.id, d.name)}
                  className="p-1.5 hover:bg-rose-500/10 hover:text-rose-500 rounded-lg text-muted-foreground transition-colors shrink-0 cursor-pointer"
                  title="Eliminar documento"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
