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
  generationStatus?: string;
  stage?: string;
  errorCode?: string | null;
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
  const generating =
    preview?.generationStatus === "PENDENTE" ||
    preview?.generationStatus === "PROCESSANDO";
  useEffect(() => {
    if (!generating) return;
    const current = epoch.current;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const result = await apiRequest<Preview | null>(`${base}/latest`);
        if (!stopped && current === epoch.current) {
          setPreview(result);
          setError("");
        }
      } catch {
        if (!stopped && current === epoch.current)
          setError(
            "Não foi possível atualizar o progresso. A geração continua no servidor; tentando novamente.",
          );
      }
      if (!stopped && current === epoch.current)
        timer = setTimeout(() => void poll(), 2500);
    }
    timer = setTimeout(() => void poll(), 2500);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [base, generating]);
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
            disabled={!inspection || !recommendationId || !!busy || generating}
            onClick={() => void action("prepare")}
          >
            {busy === "prepare" || generating
              ? "Gerando infra…"
              : "Gerar infra"}
          </button>
          {generating && (
            <p role="status">
              {generationStage(preview?.stage)} Você pode sair e voltar: a
              geração continua no servidor.
            </p>
          )}
          {preview?.generationStatus === "FALHOU" && (
            <p role="alert" className="consultant-error">
              {generationError(preview.errorCode)} Nenhum PR foi criado.
            </p>
          )}
        </li>
        <li>
          <h3>3. Revisar e abrir PR</h3>
          {preview?.valid ? (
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

function generationStage(stage?: string) {
  const labels: Record<string, string> = {
    QUEUED: "Na fila de geração.",
    CONTEXT: "Preparando contexto do commit aprovado.",
    SCHEMA: "Consultando schema do provider AWS.",
    GENERATING: "A IA está escrevendo os arquivos Terraform.",
    REPAIRING: "A IA está corrigindo os erros de validação.",
    VALIDATING: "Verificando escopo, segurança e sintaxe do Terraform.",
  };
  return labels[stage ?? ""] ?? "Geração em andamento.";
}
function generationError(code?: string | null) {
  const labels: Record<string, string> = {
    PROVIDER_RATE_LIMIT:
      "O provedor de IA atingiu o limite de requisições. Aguarde antes de tentar novamente.",
    PROVIDER_AUTH: "A chave do provedor de IA precisa ser revisada na API.",
    PROVIDER_UNAVAILABLE:
      "O serviço de IA está indisponível. Aguarde e tente gerar a infra novamente.",
    INVALID_GENERATION_JSON:
      "A IA não conseguiu retornar a resposta no formato esperado. Tente gerar a infra novamente; não é necessário alterar a proposta por esse erro.",
    INVALID_GENERATION_FILES:
      "A IA retornou arquivos incompletos ou fora do formato permitido. Tente gerar a infra novamente. Se persistir, informe este código ao suporte: INVALID_GENERATION_FILES.",
    INVALID_JSON_OR_FILES:
      "Esta geração falhou com um diagnóstico antigo e genérico. Após atualizar a API, tente gerar a infra novamente para obter o motivo específico.",
    INVALID_RESPONSE:
      "O serviço de IA enviou uma resposta que a API não conseguiu interpretar. Tente gerar a infra novamente.",
    INCOMPLETE_RESPONSE:
      "A resposta da IA foi interrompida antes de concluir os arquivos. Tente novamente; se persistir, divida a arquitetura em uma proposta menor.",
    GENERATION_BUDGET_EXHAUSTED:
      "A geração atingiu o limite de contexto e uso da IA. Peça ao consultor uma proposta menor antes de gerar novamente.",
    GENERATION_PROGRESS_FAILED:
      "A API não conseguiu salvar o progresso da geração. Confira a conexão com o banco e tente novamente. Código: GENERATION_PROGRESS_FAILED.",
    VALIDATION_RUNTIME_FAILED:
      "Houve uma falha interna ao verificar os arquivos. Confira os logs e o ambiente da API antes de tentar novamente. Código: VALIDATION_RUNTIME_FAILED.",
    VALIDATION_FAILED:
      "O Terraform encontrou erros nos arquivos que a IA não conseguiu corrigir. Tente gerar novamente; se persistir, peça uma revisão da arquitetura.",
    DEPENDENCIES_NOT_APPROVED:
      "As dependências entre os recursos gerados não correspondem à proposta aprovada, mesmo após as tentativas de correção. Tente gerar a infra novamente; se persistir, peça ao consultor para revisar as dependências da proposta. Código: DEPENDENCIES_NOT_APPROVED.",
    SOURCE_CHANGED:
      "A inspeção mudou ou expirou. Atualize a leitura do repositório.",
    CONNECTION_CHANGED: "A conexão com GitHub mudou. Faça uma nova inspeção.",
    UNKNOWN_AWS_RESOURCE:
      "A proposta contém um recurso desconhecido na versão do provider. Peça uma proposta corrigida.",
    ARCHITECTURE_TOO_LARGE:
      "A arquitetura excedeu o limite de contexto. Peça uma proposta menor.",
    HCL_PARSER_UNAVAILABLE: "O validador HCL não está configurado na API.",
    TERRAFORM_RUNTIME_UNAVAILABLE:
      "Não foi possível preparar o Terraform/provider. Confira o binário e o acesso ao registry na API.",
    TERRAFORM_UNAVAILABLE:
      "Não foi possível executar a validação do Terraform. Confira o ambiente da API antes de tentar novamente.",
    GENERATION_EXPIRED:
      "O prazo da geração expirou. Você pode tentar novamente.",
  };
  return (
    labels[code ?? ""] ??
    `Não foi possível concluir a geração. Tente novamente; se persistir, informe este código ao suporte: ${code ?? "GENERATION_FAILED"}.`
  );
}
