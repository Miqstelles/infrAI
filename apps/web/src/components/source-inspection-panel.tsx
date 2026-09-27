"use client";
import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../infrastructure/agent/api-client";
import { getSupabaseBrowserClient } from "../infrastructure/auth/supabase-browser";

type Job = {
  id: string;
  status: "PENDENTE" | "PROCESSANDO" | "CONCLUIDA" | "FALHOU";
  repository: string;
  branch: string;
  commitSha: string | null;
  totalFiles: number;
  processedFiles: number;
  errorCode: string | null;
  attempts: number;
};
export type Inspection = {
  id: string;
  report: {
    commitSha: string;
    warnings: string[];
    coverage?: {
      treeFiles: number;
      eligibleFiles: number;
      indexedFiles: number;
      excludedFiles: number;
      deferredFiles: number;
      unreadableFiles: number;
      completeEligible: boolean;
    };
  };
};
type FileList = {
  files: { path: string; sizeBytes: number }[];
  total: number;
  nextOffset: number | null;
};
type FileView = {
  path: string;
  content: string;
  offset: number;
  nextOffset: number | null;
};
const errors: Record<string, string> = {
  CANCELLED: "Inspeção cancelada.",
  CONNECTION_CHANGED:
    "A conexão mudou ou o projeto foi excluído. Reconecte e inicie outra inspeção.",
  TREE_TOO_LARGE:
    "A árvore excede o limite de 20 mil entradas ou foi truncada pelo GitHub. A base não foi marcada como analisada.",
  NO_ELIGIBLE_FILES: "Não foram encontrados arquivos de texto compatíveis.",
  RETRY_EXHAUSTED:
    "Não foi possível concluir após as tentativas automáticas. Inicie outra inspeção.",
  GITHUB_403:
    "O GitHub limitou o acesso. Verifique permissões e limites da instalação.",
  GITHUB_404:
    "Repositório ou commit indisponível. Confira o acesso do GitHub App.",
};

export function SourceInspectionPanel({
  projectId,
  onReady,
  onInspected,
}: {
  projectId: string;
  onReady: (inspection: Inspection | null) => void;
  onInspected: () => void;
}) {
  const base = `/projects/${projectId}/terraform`;
  const [job, setJob] = useState<Job | null>(null);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [listingQuery, setListingQuery] = useState("");
  const [listing, setListing] = useState<FileList | null>(null);
  const [file, setFile] = useState<FileView | null>(null);
  const callbacks = useRef({ onReady, onInspected });
  const epoch = useRef(0);
  const pending = useRef(false);
  const requested = useRef(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    callbacks.current = { onReady, onInspected };
  }, [onReady, onInspected]);
  useEffect(() => {
    const current = ++epoch.current;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const abort = new AbortController();
    setJob(null);
    setInspection(null);
    setListing(null);
    setListingQuery("");
    setQuery("");
    setFile(null);
    setError("");
    callbacks.current.onReady(null);
    const poll = async () => {
      try {
        const next = await apiRequest<Job | null>(
          `${base}/inspections/latest`,
          { signal: abort.signal },
          15000,
        );
        if (current !== epoch.current || stopped) return;
        setJob(next);
        setError("");
        if (next?.status === "CONCLUIDA") {
          const [snapshot, files] = await Promise.all([
            apiRequest<Inspection>(`${base}/inspection`, {
              signal: abort.signal,
            }),
            apiRequest<FileList>(`${base}/inspections/${next.id}/files`, {
              signal: abort.signal,
            }),
          ]);
          if (current !== epoch.current || stopped) return;
          setInspection(snapshot);
          setListing(files);
          callbacks.current.onReady(snapshot);
          if (requested.current) {
            requested.current = false;
            callbacks.current.onInspected();
          }
        } else if (
          next?.status === "PENDENTE" ||
          next?.status === "PROCESSANDO"
        ) {
          timer = setTimeout(() => void poll(), 2500);
        }
      } catch (cause) {
        if (current === epoch.current && !stopped) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Falha ao consultar o progresso.",
          );
          timer = setTimeout(() => void poll(), 10000);
        }
      }
    };
    void poll();
    const auth = getSupabaseBrowserClient()?.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT" || event === "SIGNED_IN") {
        setConsent(false);
        requested.current = false;
        setRevision((value) => value + 1);
      }
    });
    return () => {
      stopped = true;
      epoch.current++;
      abort.abort();
      clearTimeout(timer);
      auth?.data.subscription.unsubscribe();
    };
  }, [base, revision]);

  async function act(work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    const current = epoch.current;
    try {
      await work();
    } catch (cause) {
      if (current === epoch.current)
        setError(
          cause instanceof Error ? cause.message : "Não foi possível concluir.",
        );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  const running = job?.status === "PENDENTE" || job?.status === "PROCESSANDO";
  return (
    <>
      <h3>1. Indexar código do GitHub</h3>
      <p>
        A leitura roda em background. Você pode sair desta página e voltar para
        acompanhar.
      </p>
      <label className="terraform-consent">
        <input
          type="checkbox"
          checked={consent}
          disabled={busy || running}
          onChange={(event) => setConsent(event.target.checked)}
        />
        Autorizo indexar o código e enviar trechos filtrados à Z.ai/GLM quando
        solicitados pelo consultor. A filtragem não garante remover todos os
        segredos.
      </label>
      <button
        className="secondary-action"
        disabled={!consent || busy || running}
        onClick={() =>
          void act(async () => {
            const current = epoch.current;
            await apiRequest<Job>(
              `${base}/inspect`,
              {
                method: "POST",
                body: JSON.stringify({ consentToAnalyzeCode: true }),
              },
              15000,
            );
            if (current !== epoch.current) return;
            requested.current = true;
            setRevision((value) => value + 1);
          })
        }
      >
        {busy
          ? "Aguarde…"
          : job
            ? "Iniciar nova inspeção"
            : "Ler código do GitHub"}
      </button>
      {error && (
        <p className="consultant-error" role="alert">
          {error}
        </p>
      )}
      {job && (
        <div className="source-progress" aria-live="polite">
          <strong>
            {job.status === "PENDENTE"
              ? "Na fila"
              : job.status === "PROCESSANDO"
                ? "Indexando arquivos"
                : job.status === "CONCLUIDA"
                  ? "Código disponível para análise"
                  : "Inspeção interrompida"}
          </strong>
          <p>
            {job.repository} · {job.branch}
            {job.commitSha ? ` · ${job.commitSha.slice(0, 8)}` : ""}
          </p>
          {running && (
            <>
              <progress
                max={job.totalFiles || 1}
                value={job.totalFiles ? job.processedFiles : undefined}
                aria-label="Progresso da indexação"
              />
              <p>
                {job.totalFiles
                  ? `${job.processedFiles} / ${job.totalFiles} arquivos processados`
                  : "Preparando o inventário de arquivos…"}{" "}
                · tentativa {job.attempts}/3
              </p>
              {job.errorCode && <p>Nova tentativa automática em breve.</p>}
              <button
                className="button-link"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    const current = epoch.current;
                    await apiRequest(`${base}/inspections/${job.id}/cancel`, {
                      method: "POST",
                    });
                    if (current !== epoch.current) return;
                    requested.current = false;
                    setRevision((value) => value + 1);
                  })
                }
              >
                Cancelar inspeção
              </button>
            </>
          )}
          {job.status === "FALHOU" && (
            <p role="alert">
              {errors[job.errorCode ?? ""] ??
                "Não foi possível concluir. Confira a conexão com o GitHub e tente novamente."}
            </p>
          )}
        </div>
      )}
      {inspection?.report.coverage && (
        <div>
          <p>
            <strong>
              {inspection.report.coverage.indexedFiles} arquivos indexados
            </strong>{" "}
            de {inspection.report.coverage.eligibleFiles} elegíveis (
            {inspection.report.coverage.treeFiles} arquivos na árvore).
          </p>
          <p>
            {inspection.report.coverage.excludedFiles} excluídos pelo filtro ·{" "}
            {inspection.report.coverage.deferredFiles} fora do limite ·{" "}
            {inspection.report.coverage.unreadableFiles} não legíveis.
          </p>
          <p>
            {inspection.report.coverage.completeEligible
              ? "Todos os arquivos elegíveis foram indexados."
              : "Cobertura incompleta."}{" "}
            Isso não significa que a IA já analisou todos eles.
          </p>
          <details>
            <summary>Consultar arquivos indexados</summary>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (!job) return;
                const current = epoch.current;
                void act(async () => {
                  const result = await apiRequest<FileList>(
                    `${base}/inspections/${job.id}/files?query=${encodeURIComponent(query)}`,
                  );
                  if (current === epoch.current) {
                    setListing(result);
                    setListingQuery(query);
                    setFile(null);
                  }
                });
              }}
            >
              <label>
                Buscar caminho ou conteúdo
                <input
                  value={query}
                  maxLength={120}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
              <button className="secondary-action" disabled={busy}>
                Buscar
              </button>
            </form>
            <p>{listing?.total ?? 0} arquivos encontrados</p>
            <ul className="source-files">
              {listing?.files.map((item) => (
                <li key={item.path}>
                  <button
                    className="button-link"
                    disabled={busy}
                    onClick={() => {
                      const current = epoch.current;
                      void act(async () => {
                        const result = await apiRequest<FileView>(
                          `${base}/inspections/${job!.id}/file?path=${encodeURIComponent(item.path)}`,
                        );
                        if (current === epoch.current) setFile(result);
                      });
                    }}
                  >
                    {item.path}
                  </button>
                </li>
              ))}
            </ul>
            {listing?.nextOffset != null && (
              <button
                className="button-link"
                disabled={busy}
                onClick={() => {
                  const current = epoch.current;
                  void act(async () => {
                    const result = await apiRequest<FileList>(
                      `${base}/inspections/${job!.id}/files?query=${encodeURIComponent(listingQuery)}&offset=${listing.nextOffset}`,
                    );
                    if (current === epoch.current)
                      setListing((previous) => ({
                        ...result,
                        files: [...(previous?.files ?? []), ...result.files],
                      }));
                  });
                }}
              >
                Mais arquivos
              </button>
            )}
            {file && (
              <div>
                <strong>
                  {file.path} · posição {file.offset}
                </strong>
                <pre>{file.content}</pre>
                {file.nextOffset !== null && (
                  <button
                    className="button-link"
                    disabled={busy}
                    onClick={() => {
                      const current = epoch.current;
                      void act(async () => {
                        const result = await apiRequest<FileView>(
                          `${base}/inspections/${job!.id}/file?path=${encodeURIComponent(file.path)}&offset=${file.nextOffset}`,
                        );
                        if (current === epoch.current) setFile(result);
                      });
                    }}
                  >
                    Próximo trecho
                  </button>
                )}
              </div>
            )}
          </details>
          <details>
            <summary>Limites e cuidados</summary>
            {inspection.report.warnings.map((warning) => (
              <p key={warning}>{warning}</p>
            ))}
            <p>
              Até 1.000 arquivos, 256 KB por arquivo e 20 MB por inspeção. Até
              10 novas inspeções por usuário em 24 horas.
            </p>
          </details>
        </div>
      )}
    </>
  );
}
