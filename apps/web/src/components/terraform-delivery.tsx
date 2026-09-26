"use client";
import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../infrastructure/agent/api-client";
import { getSupabaseBrowserClient } from "../infrastructure/auth/supabase-browser";

type Inspection = {
  id: string;
  report: {
    repository: string;
    branch: string;
    commitSha: string;
    files: Array<{ path: string; content: string; truncated: boolean }>;
    warnings: string[];
    hasExistingTerraform: boolean;
  };
};
type Preview = {
  id: string;
  contentHash: string;
  files: Array<{ path: string; content: string }>;
  baseCommitSha: string;
  baseBranch: string;
  headBranch: string;
  status: string;
  pullRequestUrl: string | null;
  valid: boolean;
};

export function TerraformDelivery({
  projectId,
  recommendationId,
  onInspected,
}: {
  projectId: string;
  recommendationId?: string | null | undefined;
  onInspected: () => void;
}) {
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [consent, setConsent] = useState(false);
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const epoch = useRef(0);
  const inFlight = useRef(false);
  const base = `/projects/${projectId}/terraform`;
  useEffect(() => {
    const current = ++epoch.current;
    setInspection(null);
    setPreview(null);
    setApproved(false);
    setConsent(false);
    setError("");
    void Promise.all([
      apiRequest<Inspection | null>(`${base}/inspection`),
      apiRequest<Preview | null>(`${base}/latest`),
    ])
      .then(([source, artifact]) => {
        if (current !== epoch.current) return;
        setInspection(source);
        setPreview(artifact);
      })
      .catch((cause) => {
        if (current === epoch.current)
          setError(
            cause instanceof Error
              ? cause.message
              : "Não foi possível carregar a entrega.",
          );
      });
    const auth = getSupabaseBrowserClient()?.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT" || event === "SIGNED_IN") {
        epoch.current++;
        setInspection(null);
        setPreview(null);
        setConsent(false);
        setApproved(false);
      }
    });
    return () => {
      epoch.current++;
      auth?.data.subscription.unsubscribe();
    };
  }, [base]);
  async function action(kind: "inspect" | "prepare" | "publish" | "refresh") {
    if (inFlight.current) return;
    inFlight.current = true;
    const current = epoch.current;
    setBusy(kind);
    setError("");
    try {
      if (kind === "inspect") {
        const next = await apiRequest<Inspection>(
          `${base}/inspect`,
          {
            method: "POST",
            body: JSON.stringify({ consentToAnalyzeCode: consent }),
          },
          75000,
        );
        if (current !== epoch.current) return;
        setInspection(next);
        setApproved(false);
        onInspected();
      } else {
        const next =
          kind === "refresh"
            ? await apiRequest<Preview | null>(`${base}/latest`)
            : await apiRequest<Preview>(
                kind === "prepare"
                  ? `${base}/prepare`
                  : `${base}/${preview!.id}/publish`,
                {
                  method: "POST",
                  body: JSON.stringify(
                    kind === "prepare"
                      ? { recommendationId }
                      : {
                          confirm: approved,
                          contentHash: preview!.contentHash,
                        },
                  ),
                },
                150000,
              );
        if (current !== epoch.current) return;
        setPreview(next);
        setApproved(false);
      }
    } catch (cause) {
      if (current === epoch.current)
        setError(
          cause instanceof Error
            ? cause.message
            : "Operação interrompida. Atualize o estado antes de repetir.",
        );
    } finally {
      inFlight.current = false;
      if (current === epoch.current) setBusy("");
    }
  }
  return (
    <section className="terraform-delivery" aria-labelledby="terraform-title">
      <p className="eyebrow">Do código ao pull request · AWS</p>
      <h2 id="terraform-title">Terraform e GitHub.</h2>
      <p>
        Leia o código, aprove a arquitetura no consultor e revise os arquivos. O
        PR será um rascunho em uma nova branch, sem deploy ou merge automático.
      </p>
      {error && (
        <p className="consultant-error" role="alert">
          {error}
        </p>
      )}
      <ol className="terraform-steps">
        <li>
          <h3>1. Ler código do GitHub</h3>
          <label className="terraform-consent">
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
              disabled={!!busy}
            />{" "}
            Autorizo a leitura limitada de arquivos e o envio dos trechos
            filtrados à Z.ai/GLM na conversa. O filtro não garante remover todos
            os segredos.
          </label>
          <button
            className="secondary-action"
            disabled={!consent || !!busy}
            onClick={() => void action("inspect")}
          >
            {busy === "inspect"
              ? "Lendo arquivos…"
              : inspection
                ? "Atualizar leitura do código"
                : "Ler código do GitHub"}
          </button>
          {inspection && (
            <details>
              <summary>
                {inspection.report.files.length} arquivos lidos · commit{" "}
                {inspection.report.commitSha.slice(0, 8)}
              </summary>
              <p>
                {inspection.report.repository} · {inspection.report.branch}.
                Leitura parcial; confira os trechos antes de enviar uma mensagem
                ao consultor.
              </p>
              {inspection.report.files.map((file) => (
                <details key={file.path}>
                  <summary>
                    {file.path}
                    {file.truncated ? " (trecho)" : ""}
                  </summary>
                  <pre>{file.content}</pre>
                </details>
              ))}
              {inspection.report.warnings.map((warning) => (
                <p key={warning}>{warning}</p>
              ))}
            </details>
          )}
        </li>
        <li>
          <h3>2. Gerar e validar Terraform</h3>
          <p>
            {recommendationId
              ? "Arquitetura confirmada. O gerador suporta EC2, RDS PostgreSQL, S3 e CloudWatch. Rede e deploy da aplicação exigem configuração manual."
              : "Após ler o código, peça uma arquitetura AWS ao consultor e confirme a proposta para habilitar a geração."}
          </p>
          <button
            className="secondary-action"
            disabled={!inspection || !recommendationId || !!busy}
            onClick={() => void action("prepare")}
          >
            {busy === "prepare" ? "Gerando e validando…" : "Gerar arquivos AWS"}
          </button>
        </li>
        <li>
          <h3>3. Revisar e abrir PR</h3>
          {preview ? (
            <>
              <p>
                Branch: <code>{preview.headBranch}</code>
                <br />
                Base: {preview.baseBranch} · {preview.baseCommitSha.slice(0, 8)}
                <br />
                Validação Terraform concluída. Nenhum recurso aplicado.
              </p>
              {preview.files.map((file) => (
                <details key={file.path}>
                  <summary>{file.path}</summary>
                  <pre>{file.content}</pre>
                </details>
              ))}
              {preview.pullRequestUrl ? (
                <a
                  className="primary-action"
                  href={preview.pullRequestUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Ver pull request no GitHub
                </a>
              ) : (
                <>
                  <label className="terraform-consent">
                    <input
                      type="checkbox"
                      checked={approved}
                      disabled={!!busy}
                      onChange={(event) => setApproved(event.target.checked)}
                    />{" "}
                    Revisei os arquivos e autorizo criar esta branch e abrir um
                    PR em rascunho. Os workflows existentes no repositório podem
                    ser acionados.
                  </label>
                  <button
                    className="primary-action"
                    disabled={!approved || !!busy}
                    onClick={() => void action("publish")}
                  >
                    {busy === "publish"
                      ? "Abrindo PR…"
                      : "Aprovar arquivos e abrir PR"}
                  </button>
                </>
              )}
            </>
          ) : (
            <p>
              Os arquivos aparecerão aqui após a geração. A conversa sozinha
              nunca abre um PR.
            </p>
          )}
          <button
            className="button-link"
            disabled={!!busy}
            onClick={() => void action("refresh")}
          >
            Atualizar estado da entrega
          </button>
        </li>
      </ol>
      {busy && (
        <p role="status">
          {busy === "prepare"
            ? "A validação pode levar até 2 minutos."
            : "Operação em andamento…"}
        </p>
      )}
    </section>
  );
}
