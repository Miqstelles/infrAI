"use client";
import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../infrastructure/agent/api-client";
import { getSupabaseBrowserClient } from "../infrastructure/auth/supabase-browser";
import {
  SourceInspectionPanel,
  type Inspection,
} from "./source-inspection-panel";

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
  hasDraft = false,
  onInspected,
}: {
  projectId: string;
  recommendationId?: string | null | undefined;
  hasDraft?: boolean;
  onInspected: () => void;
}) {
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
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
    setError("");
    void apiRequest<Preview | null>(`${base}/latest`)
      .then((artifact) => {
        if (current !== epoch.current) return;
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
        setApproved(false);
      }
    });
    return () => {
      epoch.current++;
      auth?.data.subscription.unsubscribe();
    };
  }, [base]);
  async function action(kind: "prepare" | "publish" | "refresh") {
    if (inFlight.current) return;
    inFlight.current = true;
    const current = epoch.current;
    setBusy(kind);
    setError("");
    try {
      {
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
          <SourceInspectionPanel
            key={projectId}
            projectId={projectId}
            onReady={setInspection}
            onInspected={onInspected}
          />
        </li>
        <li>
          <h3>2. Gerar infra</h3>
          <p>
            Gera e valida o código Terraform para AWS. Não cria recursos na
            nuvem nem faz deploy da aplicação.
          </p>
          <div id="terraform-requirements" aria-live="polite">
            <p>
              {inspection
                ? "Código indexado e disponível para geração."
                : "Código ainda não disponível para geração. Aguarde a leitura ou conclua a inspeção na etapa 1."}
            </p>
            <p>
              {recommendationId
                ? "Arquitetura confirmada. A estimativa de custo não é obrigatória."
                : hasDraft
                  ? "Falta aprovar a proposta. Revise a arquitetura no painel do consultor e clique no botão de confirmação."
                  : "Falta uma proposta confirmada nesta conversa. Peça uma arquitetura ao consultor e depois aprove no painel de revisão. A resposta em texto da IA não confirma a proposta."}
            </p>
          </div>
          {!recommendationId && (
            <p>
              <a
                href={hasDraft ? "#consultant-proposal" : "#consultant-message"}
              >
                {hasDraft
                  ? "Revisar e aprovar proposta"
                  : "Pedir proposta no consultor"}
              </a>
            </p>
          )}
          <button
            className="secondary-action"
            aria-describedby="terraform-requirements"
            disabled={!inspection || !recommendationId || !!busy}
            onClick={() => void action("prepare")}
          >
            {busy === "prepare" ? "Gerando infra…" : "Gerar infra"}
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
