import { useCallback, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  FileType2,
  Loader2,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { indexDocument } from "@/lib/labs-api";
import { ACCEPT_ATTR, extOf, extractText, formatBytes, isSupported } from "@/lib/file-extract";

type SourceStatus = "pending" | "extracting" | "indexing" | "done" | "error";

type Source = {
  id: string;
  name: string;
  size: number;
  kind: string;
  file?: File;
  text?: string;
  status: SourceStatus;
  progress: number;
  message?: string | undefined;
  chunks?: number | undefined;
};

const CHUNK_SIZE = 4000;

function chunkText(text: string): string[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (clean.length <= CHUNK_SIZE) return clean ? [clean] : [];
  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(start + CHUNK_SIZE, clean.length);
    if (end < clean.length) {
      const br = clean.lastIndexOf("\n", end);
      if (br > start + CHUNK_SIZE * 0.5) end = br;
    }
    chunks.push(clean.slice(start, end).trim());
    start = end;
  }
  return chunks.filter(Boolean);
}

function iconFor(kind: string) {
  if (["xls", "xlsx", "xlsm", "csv", "tsv"].includes(kind)) return FileSpreadsheet;
  if (kind === "pdf" || kind === "docx") return FileType2;
  return FileText;
}

const statusLabel: Record<SourceStatus, string> = {
  pending: "Na fila",
  extracting: "Extraindo texto",
  indexing: "Indexando",
  done: "Indexado",
  error: "Falhou",
};

export function RagIngest() {
  const [sources, setSources] = useState<Source[]>([]);
  const [pasted, setPasted] = useState("");
  const [dragging, setDragging] = useState(false);
  const [running, setRunning] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const update = useCallback((id: string, patch: Partial<Source>) => {
    setSources((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }, []);

  const addFiles = useCallback((files: FileList | File[]) => {
    const list = Array.from(files);
    setSources((prev) => [
      ...prev,
      ...list.map<Source>((file) => ({
        id: `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: file.name,
        size: file.size,
        kind: extOf(file.name),
        file,
        status: isSupported(file.name) ? "pending" : "error",
        progress: 0,
        message: isSupported(file.name) ? undefined : "Formato não suportado.",
      })),
    ]);
  }, []);

  function addPasted() {
    const text = pasted.trim();
    if (!text) return;
    setSources((prev) => [
      ...prev,
      {
        id: `texto-${Date.now()}`,
        name: `Texto colado (${new Date().toLocaleTimeString("pt-BR")})`,
        size: new Blob([text]).size,
        kind: "txt",
        text,
        status: "pending",
        progress: 0,
      },
    ]);
    setPasted("");
  }

  const stats = useMemo(() => {
    return {
      total: sources.length,
      done: sources.filter((s) => s.status === "done").length,
      failed: sources.filter((s) => s.status === "error").length,
      pending: sources.filter((s) => s.status === "pending").length,
    };
  }, [sources]);

  async function processOne(source: Source) {
    try {
      let text = source.text ?? "";
      if (!text && source.file) {
        update(source.id, { status: "extracting", progress: 5, message: undefined });
        text = await extractText(source.file, (pct) =>
          update(source.id, { progress: Math.round(pct * 0.4) }),
        );
      }
      const chunks = chunkText(text);
      if (chunks.length === 0) throw new Error("Nenhum texto legível encontrado no arquivo.");

      update(source.id, { status: "indexing", progress: 45, chunks: chunks.length });
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        if (!chunk) continue;
        await indexDocument(`[Fonte: ${source.name} — parte ${i + 1}/${chunks.length}]\n${chunk}`);
        update(source.id, {
          progress: 45 + Math.round(((i + 1) / chunks.length) * 55),
          message: `Parte ${i + 1} de ${chunks.length} enviada`,
        });
      }
      update(source.id, {
        status: "done",
        progress: 100,
        message: `${chunks.length} trecho(s) indexado(s) na base vetorial`,
      });
    } catch (err) {
      update(source.id, {
        status: "error",
        message: err instanceof Error ? err.message : "Erro ao indexar a fonte.",
      });
    }
  }

  async function runQueue() {
    if (running) return;
    setRunning(true);
    const queue = sources.filter((s) => s.status === "pending");
    for (const source of queue) {
      await processOne(source);
    }
    setRunning(false);
  }

  return (
    <div className="glass space-y-6 px-6 py-6">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold">Ingestão para o RAG</h2>
        <p className="text-sm text-muted-foreground">
          Envie PDFs, planilhas (XLS/XLSX/CSV), DOCX, TXT, MD, JSON, HTML ou cole um texto. O
          conteúdo é extraído no navegador, dividido em trechos e enviado à base vetorial.
        </p>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
        }}
        onClick={() => inputRef.current?.click()}
        className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed px-6 py-10 text-center transition-colors ${
          dragging ? "border-primary bg-primary/10" : "border-border bg-input/40 hover:border-primary/50"
        }`}
      >
        <UploadCloud className="h-8 w-8 text-primary" aria-hidden />
        <p className="text-sm font-medium">Arraste arquivos aqui ou clique para selecionar</p>
        <p className="text-xs text-muted-foreground">
          PDF · XLS · XLSX · CSV · DOCX · TXT · MD · JSON · HTML — vários arquivos por vez
        </p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPT_ATTR}
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      <div className="space-y-3">
        <textarea
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          rows={4}
          placeholder="Ou cole aqui um conteúdo de aula para adicionar à coleção..."
          className="w-full rounded-xl border border-border bg-input px-4 py-3 text-sm outline-none focus:border-primary/60"
        />
        <button
          type="button"
          onClick={addPasted}
          disabled={!pasted.trim()}
          className="rounded-xl border border-border px-4 py-2 text-sm transition-colors hover:border-primary/50 disabled:opacity-50"
        >
          Adicionar texto à coleção
        </button>
      </div>

      {sources.length > 0 ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {stats.total} fonte(s) · {stats.done} indexada(s) · {stats.pending} na fila
              {stats.failed ? ` · ${stats.failed} com erro` : ""}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setSources((prev) => prev.filter((s) => s.status !== "done"))}
                disabled={running || stats.done === 0}
                className="inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2 text-sm transition-colors hover:border-primary/50 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" aria-hidden /> Limpar concluídas
              </button>
              <button
                type="button"
                onClick={runQueue}
                disabled={running || stats.pending === 0}
                className="inline-flex items-center gap-2 rounded-xl border border-primary/40 bg-primary/20 px-5 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/30 disabled:opacity-60"
              >
                {running ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                {running ? "Indexando..." : `Indexar ${stats.pending || ""} fonte(s)`}
              </button>
            </div>
          </div>

          <ul className="space-y-2">
            {sources.map((s) => {
              const Icon = iconFor(s.kind);
              return (
                <li key={s.id} className="rounded-xl border border-border bg-input/40 px-4 py-3">
                  <div className="flex items-center gap-3">
                    <Icon className="h-5 w-5 shrink-0 text-primary" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{s.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatBytes(s.size)} · {statusLabel[s.status]}
                        {s.message ? ` · ${s.message}` : ""}
                      </p>
                    </div>
                    {s.status === "done" ? (
                      <CheckCircle2 className="h-5 w-5 text-primary" aria-hidden />
                    ) : s.status === "error" ? (
                      <AlertCircle className="h-5 w-5 text-destructive" aria-hidden />
                    ) : s.status === "pending" ? (
                      <button
                        type="button"
                        aria-label={`Remover ${s.name}`}
                        onClick={() => setSources((prev) => prev.filter((x) => x.id !== s.id))}
                        className="text-muted-foreground transition-colors hover:text-destructive"
                      >
                        <X className="h-4 w-4" aria-hidden />
                      </button>
                    ) : (
                      <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />
                    )}
                  </div>

                  <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-border">
                    <div
                      role="progressbar"
                      aria-valuenow={s.progress}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      className={`h-full rounded-full transition-all duration-300 ${
                        s.status === "error" ? "bg-destructive" : "bg-primary"
                      }`}
                      style={{ width: `${s.status === "error" ? 100 : s.progress}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
