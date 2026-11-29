"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import { prepareGitHubPopup } from "../../infrastructure/github/github-popup";
import { useRouter } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import {
  Download,
  ExternalLink,
  LoaderCircle,
  ArrowLeft,
  Check,
  Sparkles,
} from "lucide-react";
import {
  apiRequest,
  errorMessage,
  type ProjectDetail,
} from "../../infrastructure/agent/api-client";
import {
  latestCodebase,
  deployableCodebaseId,
  prepareCodebase,
  publishCodebase,
  estimateCodebaseCost,
  continueCodebaseWithErrors,
  type CodebaseArtifact,
  type ScaffoldStack,
} from "../../infrastructure/codebase/codebase-client";
import { useRequiredSession } from "../auth/auth-provider";
import { useGitHubConnection } from "../code/use-github-connection";
import { GitHubIcon } from "../brand/github-icon";
import { FullScreenStatus } from "../ui/full-screen-status";
import { FlowHeader } from "../flow/flow-header";
import { createZip, downloadBlob } from "../../lib/zip";
import styles from "./codebase.module.css";
import { RepairChoice, ValidationIssues } from "../approval/repair-choice";
import { CostEstimatePanel } from "../approval/cost-estimate-panel";
import { DeployLink } from "../deployments/deploy-link";
import { AutomaticCostEstimates } from "../../lib/cost-estimate";
import {
  CODEBASE_STACK_CHOICES as CHOICES,
  DEFAULT_CODEBASE_STACK as DEFAULT_STACK,
  codebaseRepositoryName,
  codebaseStackFromDescription,
  isAiGuidedCodebase,
} from "../../lib/codebase-setup";
import { latestRecommendation } from "../../lib/proposal";
import {
  generationCorrection,
  generationStage,
  generationError,
} from "../../lib/terraform-messages";

const ERRORS: Record<string, string> = {
  GITHUB_PR_PERMISSIONS_REQUIRED:
    "Aprove Pull requests como Read and write na instalação do GitHub App e autorize a publicação novamente.",
  GITHUB_ACCOUNT_CHANGED:
    "Autorize a mesma conta GitHub que você conectou ao projeto.",
  GITHUB_PERMISSIONS_REQUIRED:
    "Aprove Administration e Contents como Read and write na instalação do GitHub App e tente novamente.",
  GITHUB_ACCESS_REJECTED:
    "O GitHub recusou o acesso. Confira as permissões do App e autorize novamente.",
  GITHUB_REPOSITORY_ACCESS_REQUIRED:
    "Autorize o novo repositório nas configurações da instalação do GitHub App e retome a entrega. Para inclusão automática, o App precisa de GitHub App installation repository access: write.",
  REPOSITORY_CONFLICT:
    "Já existe um repositório com esse nome ou o destino mudou. Nenhum arquivo existente foi substituído.",
  REPOSITORY_CHANGED:
    "O repositório mudou durante a publicação. Confira o GitHub antes de tentar novamente.",
  PUBLICATION_INTERRUPTED:
    "A publicação foi interrompida. Autorize novamente para retomar a mesma entrega.",
};
type CodebaseProps = {
  projectId: string;
  embedded?: boolean | undefined;
  initialArtifact?: CodebaseArtifact | undefined;
  scrollOnLoad?: boolean | undefined;
  onRequestCorrection?: ((prompt: string) => void) | undefined;
  onArtifactChange?: ((artifact: CodebaseArtifact | null) => void) | undefined;
};
export function CodebaseScreen({
  projectId,
  embedded,
  initialArtifact,
  scrollOnLoad,
  onRequestCorrection,
  onArtifactChange,
}: CodebaseProps) {
  const session = useRequiredSession();
  return session ? (
    <Codebase
      key={projectId}
      projectId={projectId}
      session={session}
      embedded={embedded}
      initialArtifact={initialArtifact}
      scrollOnLoad={scrollOnLoad}
      onRequestCorrection={onRequestCorrection}
      onArtifactChange={onArtifactChange}
    />
  ) : (
    <FullScreenStatus />
  );
}
function Codebase({
  projectId,
  session,
  embedded,
  initialArtifact,
  scrollOnLoad = true,
  onRequestCorrection,
  onArtifactChange,
}: CodebaseProps & { session: Session }) {
  const router = useRouter();
  const github = useGitHubConnection(session, { connected: false });
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [artifact, setArtifact] = useState<CodebaseArtifact | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadRevision, setLoadRevision] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<
    "prepare" | "publish" | "continue" | "cost" | null
  >(null);
  const [repositoryName, setRepositoryName] = useState("");
  const [isPrivate, setPrivate] = useState(true);
  const [stack, setStack] = useState<ScaffoldStack>(DEFAULT_STACK);
  const [consent, setConsent] = useState(false);
  const [activePath, setActivePath] = useState("package.json");
  const [editing, setEditing] = useState(false);
  const restoredArtifact = useRef(initialArtifact);
  const autoGenerationStarted = useRef(false);
  const deliverySequence = useRef(0);
  const automaticCosts = useRef(new AutomaticCostEstimates());
  const container = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const observedGeneration = useRef(false);
  useEffect(() => {
    if (!embedded || !loaded || !scrollOnLoad) return;
    const frame = window.requestAnimationFrame(() =>
      container.current?.scrollIntoView({ block: "start", behavior: "smooth" }),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [embedded, loaded, scrollOnLoad]);
  const publicationPopup = useRef<Window | null>(null);
  const publicationCleanup = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      publicationCleanup.current?.();
    },
    [],
  );
  useEffect(() => {
    let active = true;
    setLoaded(false);
    setLoadFailed(false);
    setError("");
    const publication = new URLSearchParams(window.location.search).get(
      "publication",
    );
    if (publication === "cancelled")
      setError(
        "A autorização do GitHub foi cancelada. A codebase continua disponível para revisão.",
      );
    else if (publication === "failed")
      setError(
        "Não foi possível concluir a publicação. Confira o aviso da entrega e autorize novamente.",
      );
    void Promise.allSettled([
      apiRequest<ProjectDetail>(`/projects/${projectId}`),
      loadRevision === 0 && restoredArtifact.current
        ? restoredArtifact.current
        : latestCodebase(projectId),
    ])
      .then(([projectResult, artifactResult]) => {
        if (!active) return;
        if (
          projectResult.status === "rejected" ||
          artifactResult.status === "rejected"
        ) {
          setLoadFailed(true);
          const cause =
            projectResult.status === "rejected"
              ? projectResult.reason
              : artifactResult.status === "rejected"
                ? artifactResult.reason
                : null;
          const message = errorMessage(
            cause,
            "Não foi possível carregar a entrega.",
          );
          setError(
            message === "Internal server error"
              ? "Não foi possível carregar a entrega. Tente novamente."
              : message,
          );
        }
        if (projectResult.status !== "fulfilled") return;
        const project = projectResult.value;
        const artifact =
          artifactResult.status === "fulfilled" ? artifactResult.value : null;
        setProject(project);
        setArtifact(artifact);
        setRepositoryName(
          artifact?.repositoryName ??
            codebaseRepositoryName(project.name, project.id),
        );
        setStack(
          artifact?.stack ??
            codebaseStackFromDescription(
              project.description,
              latestRecommendation(project)?.alternatives[0]?.architectureSpec
                ?.codebaseStack,
            ),
        );
        setPrivate(artifact?.private ?? true);
      })
      .catch((cause) => {
        if (active) {
          setLoadFailed(true);
          setError(
            errorMessage(cause, "Não foi possível carregar a codebase."),
          );
        }
      })
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [projectId, loadRevision]);
  useEffect(() => {
    setConsent(false);
  }, [artifact?.contentHash, editing]);
  useEffect(() => {
    if (loaded && !loadFailed) onArtifactChange?.(artifact);
  }, [artifact, loaded, loadFailed, onArtifactChange]);
  useEffect(() => {
    if (artifact?.status === "READY" && artifact.terraformIncluded)
      setActivePath("infra/terraform/main.tf");
  }, [artifact?.status, artifact?.terraformIncluded]);
  useEffect(() => {
    if (busy === "continue") return;
    if (
      artifact?.status !== "PUBLISHING" &&
      artifact?.status !== "GENERATING" &&
      busy !== "publish"
    )
      return;
    let active = true;
    const timer = window.setInterval(() => {
      const current = deliverySequence.current;
      void latestCodebase(projectId)
        .then((value) => {
          if (active && current === deliverySequence.current) {
            setArtifact(value);
            if (value?.status === "PUBLISHED") {
              setBusy(null);
              publicationCleanup.current?.();
              publicationPopup.current?.close();
            }
          }
        })
        .catch(() => undefined);
    }, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [artifact?.status, projectId, busy]);
  const approvedRecommendation = latestRecommendation(project);
  const approvedAlternative = approvedRecommendation?.alternatives[0];
  const canGenerate =
    approvedRecommendation?.status === "CONCLUIDA" && !!approvedAlternative;
  const guided = isAiGuidedCodebase(project?.description ?? "");
  const activeInstallations =
    github.installations?.filter((item) => item.status === "ACTIVE") ?? [];
  const soleInstallationId =
    activeInstallations.length === 1 ? (activeInstallations[0]?.id ?? "") : "";
  const selectedInstallation = activeInstallations.find(
    (item) => item.id === github.installationId,
  );
  useEffect(() => {
    if (soleInstallationId && github.installationId !== soleInstallationId)
      github.setInstallationId(soleInstallationId);
  }, [soleInstallationId, github.installationId, github.setInstallationId]);
  const generate = useCallback(
    async (event?: FormEvent) => {
      event?.preventDefault();
      if (busy || loadFailed) return;
      if (!approvedRecommendation || !approvedAlternative || !canGenerate) {
        setError(
          "Aprove uma arquitetura no consultor antes de gerar o pacote com Terraform.",
        );
        return;
      }
      if ((!artifact || editing) && !selectedInstallation) {
        setError("Conecte uma conta do GitHub e escolha o destino da entrega.");
        return;
      }
      autoGenerationStarted.current = true;
      setError("");
      setBusy("prepare");
      try {
        const preservedArtifact = artifact && !editing ? artifact : null;
        const next = await prepareCodebase(projectId, {
          installationId: preservedArtifact
            ? preservedArtifact.installationId
            : github.installationId,
          repositoryName: preservedArtifact
            ? preservedArtifact.repositoryName
            : repositoryName,
          private: preservedArtifact ? preservedArtifact.private : isPrivate,
          ...(preservedArtifact
            ? { stack: preservedArtifact.stack }
            : !guided || editing
              ? { stack }
              : {}),
          recommendationId: approvedRecommendation.id,
          alternativeId: approvedAlternative.id,
        });
        setArtifact(next);
        setStack(next.stack);
        setRepositoryName(next.repositoryName);
        setPrivate(next.private);
        setEditing(false);
        setActivePath("package.json");
      } catch (cause) {
        setError(errorMessage(cause, "Não foi possível gerar a codebase."));
      } finally {
        setBusy(null);
      }
    },
    [
      projectId,
      approvedRecommendation,
      approvedAlternative,
      canGenerate,
      busy,
      loadFailed,
      artifact,
      selectedInstallation,
      github.installationId,
      repositoryName,
      isPrivate,
      stack,
      guided,
      editing,
    ],
  );
  useEffect(() => {
    if (
      autoGenerationStarted.current ||
      !loaded ||
      loadFailed ||
      artifact ||
      editing ||
      !guided ||
      !canGenerate ||
      project?.origin !== "GREENFIELD" ||
      github.loading ||
      github.error ||
      error ||
      busy ||
      !soleInstallationId ||
      github.installationId !== soleInstallationId
    )
      return;
    // A single attempt per entry, including React's development effect replay.
    // Existing artifacts and failed reads must never trigger a fresh generation.
    autoGenerationStarted.current = true;
    void generate();
  }, [
    loaded,
    loadFailed,
    artifact,
    editing,
    guided,
    canGenerate,
    project?.origin,
    github.loading,
    github.error,
    error,
    busy,
    soleInstallationId,
    github.installationId,
    generate,
  ]);
  async function publish() {
    if (
      !artifact ||
      !consent ||
      busy ||
      artifact.status !== "READY" ||
      !artifact.terraformIncluded
    )
      return;
    const popup = window.open(
      "about:blank",
      "infrai-github-publication",
      "popup=yes,width=960,height=760",
    );
    if (!popup) {
      setError(
        "Permita a janela de autorização do GitHub no navegador e tente novamente.",
      );
      return;
    }
    publicationPopup.current = popup;
    setBusy("publish");
    setError("");
    try {
      publicationCleanup.current?.();
      publicationCleanup.current = prepareGitHubPopup(popup, (message) => {
        publicationCleanup.current?.();
        const url = new URL(window.location.href);
        if (
          message.publication === "cancelled" ||
          message.publication === "failed"
        )
          url.searchParams.set("publication", message.publication);
        else url.searchParams.delete("publication");
        window.history.replaceState(null, "", url);
        setBusy(null);
        setLoadRevision((value) => value + 1);
      });
      const { startUrl } = await publishCodebase(projectId, artifact);
      if (popup.closed)
        throw new Error(
          "A janela do GitHub foi fechada. Autorize novamente para continuar.",
        );
      popup.location.replace(startUrl);
    } catch (cause) {
      setError(
        errorMessage(cause, "Não foi possível abrir a autorização do GitHub."),
      );
      popup.close();
      publicationCleanup.current?.();
      setBusy(null);
    }
  }
  const file =
    artifact?.files.find((file) => file.path === activePath) ??
    artifact?.files[0];
  const published = artifact?.status === "PUBLISHED";
  async function estimateCost(awsRegion?: string) {
    if (busy || !artifact) return;
    setBusy("cost");
    deliverySequence.current++;
    setError("");
    try {
      setArtifact(await estimateCodebaseCost(projectId, artifact, awsRegion));
    } catch (cause) {
      setError(errorMessage(cause, "Não foi possível estimar os custos."));
      throw cause;
    } finally {
      setBusy(null);
    }
  }
  useEffect(() => {
    if (
      busy ||
      !artifact ||
      !["READY", "PUBLISHED"].includes(artifact.status) ||
      !automaticCosts.current.claim({
        ...artifact,
        valid: artifact.terraformIncluded && !artifact.acceptedWithErrors,
      })
    )
      return;
    void estimateCost(artifact.costEstimate?.awsRegion).catch(() => {});
  }, [artifact, busy]);
  async function continueWithErrors() {
    if (busy || !artifact?.repair?.canContinue) return;
    setBusy("continue");
    deliverySequence.current++;
    setError("");
    try {
      setArtifact(await continueCodebaseWithErrors(projectId, artifact));
    } catch (cause) {
      setError(
        errorMessage(cause, "Não foi possível preparar os arquivos com erros."),
      );
    } finally {
      setBusy(null);
    }
  }
  const generating = artifact?.status === "GENERATING";
  const generationFailed = artifact?.status === "FAILED";
  const correction = generationFailed
    ? generationCorrection(artifact?.errorCode)
    : null;
  const publishing = artifact?.status === "PUBLISHING" && !artifact.canRetry;
  const deployArtifactId = deployableCodebaseId(
    artifact,
    approvedRecommendation?.id,
  );
  useEffect(() => {
    if (!embedded) return;
    if (generating) observedGeneration.current = true;
    if (deployArtifactId && observedGeneration.current && actionsRef.current) {
      observedGeneration.current = false;
      actionsRef.current.scrollIntoView({ block: "end" });
    }
  }, [deployArtifactId, embedded, generating]);
  const deployLink = deployArtifactId ? (
    <DeployLink projectId={projectId} artifactId={deployArtifactId} />
  ) : null;
  const guidedStarting =
    guided &&
    !artifact &&
    !editing &&
    canGenerate &&
    !error &&
    !github.error &&
    (github.loading ||
      (!autoGenerationStarted.current && !!soleInstallationId) ||
      busy === "prepare");
  if (!loaded) return <FullScreenStatus label="Carregando a codebase…" />;
  return (
    <div ref={container} className={embedded ? styles.embedded : styles.page}>
      {!embedded ? (
        <FlowHeader
          exitLabel="Voltar à proposta"
          onExit={() => router.push(`/projetos/${projectId}`)}
        >
          Entrega do projeto
        </FlowHeader>
      ) : null}
      <section className={styles.main}>
        {!embedded ? (
          <Link href={`/?projeto=${projectId}`} className={styles.back}>
            <ArrowLeft size={15} /> {project?.name ?? "Voltar ao projeto"}
          </Link>
        ) : null}
        <header className={styles.heading}>
          <h1>
            {published
              ? "Seu projeto está no GitHub"
              : guidedStarting
                ? "Preparando a base do seu projeto"
                : guided && artifact
                  ? "Revise a base do seu projeto"
                  : "Crie a base do seu projeto"}
          </h1>
          <p>
            {published
              ? "A codebase inicial foi publicada na conta conectada."
              : guided
                ? "A IA define a stack a partir da proposta aprovada. Você revisa os arquivos e autoriza a publicação no GitHub."
                : "Gere a codebase com o Terraform da arquitetura aprovada, revise os arquivos e publique a entrega no GitHub."}
          </p>
        </header>
        {error || github.error ? (
          <p className="notice notice-error" role="alert">
            {error || github.error}
          </p>
        ) : null}
        {!project || loadFailed ? (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setLoadRevision((current) => current + 1)}
          >
            Tentar carregar novamente
          </button>
        ) : project.origin !== "GREENFIELD" ? (
          <p className="notice">
            Esta entrega é para ideias sem código. A entrega do seu repositório
            está na proposta.
          </p>
        ) : guidedStarting ? (
          <section className={styles.delivery} aria-live="polite">
            <p className="notice" role="status">
              <LoaderCircle className="spin" size={16} aria-hidden="true" />{" "}
              {github.loading
                ? "Verificando a conexão com o GitHub…"
                : "Definindo a stack e preparando os arquivos da aplicação…"}
            </p>
            {selectedInstallation ? (
              <p className={styles.help}>
                Destino da entrega: {selectedInstallation.accountLogin}/
                {repositoryName}, como repositório privado. Você pode alterar o
                destino antes de publicar.
              </p>
            ) : null}
            <p className={styles.help}>
              Terraform da arquitetura aprovada: {approvedAlternative?.name}.{" "}
              {embedded ? (
                <a href="#chat-proposal">Ver proposta</a>
              ) : (
                <Link href={`/?projeto=${projectId}`}>Ver proposta</Link>
              )}
            </p>
          </section>
        ) : !artifact || editing ? (
          <form
            onSubmit={(event) => void generate(event)}
            className={styles.form}
          >
            <div className={styles.formTitle}>
              <h2>
                {guided && !editing
                  ? "Onde entregar o projeto?"
                  : "Destino no GitHub"}
              </h2>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={github.connecting}
                onClick={() =>
                  void github.install(!!github.installations?.length)
                }
              >
                <GitHubIcon size={16} />
                {github.connecting
                  ? "Conectando…"
                  : github.installations?.length
                    ? "Reconectar GitHub"
                    : "Conectar GitHub"}
              </button>
            </div>
            {guided && !editing ? (
              <p className={styles.help}>
                {activeInstallations.length
                  ? "Confirme a conta e o nome do repositório. A IA cuida das escolhas técnicas."
                  : "Conecte o GitHub para preparar a entrega. A IA cuida das escolhas técnicas."}
              </p>
            ) : null}
            <p className={styles.help}>
              {canGenerate
                ? `Terraform da arquitetura aprovada: ${approvedAlternative?.name}.`
                : "Aprove uma arquitetura para incluir o Terraform na entrega."}{" "}
              {embedded ? (
                <a href="#chat-proposal">Ver proposta</a>
              ) : (
                <Link href={`/?projeto=${projectId}`}>Ver proposta</Link>
              )}
            </p>
            <div className={styles.grid}>
              <label>
                Conta conectada
                <select
                  value={github.installationId}
                  onChange={(e) => github.setInstallationId(e.target.value)}
                  required
                  disabled={github.loading || !!busy}
                >
                  <option value="">Selecione uma conta</option>
                  {activeInstallations.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.accountLogin}
                      {item.accountType === "ORGANIZATION"
                        ? " · organização"
                        : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Nome do novo repositório
                <input
                  value={repositoryName}
                  onChange={(e) => setRepositoryName(e.target.value)}
                  pattern="[a-z0-9][a-z0-9-]{0,99}"
                  maxLength={100}
                  required
                  disabled={!!busy}
                  autoComplete="off"
                />
                <span>Use letras minúsculas, números e hífens.</span>
              </label>
              <label>
                Visibilidade
                <select
                  value={isPrivate ? "private" : "public"}
                  onChange={(e) => setPrivate(e.target.value === "private")}
                  disabled={!!busy}
                >
                  <option value="private">Privado</option>
                  <option value="public">Público</option>
                </select>
              </label>
            </div>
            {!guided || editing ? (
              <>
                <h2>Stack da codebase inicial</h2>
                <p className={styles.help}>
                  Revise as tecnologias antes de gerar. O Better-T-Stack
                  verifica se a combinação é compatível.
                </p>
                <div className={styles.grid}>
                  {(Object.keys(CHOICES) as (keyof ScaffoldStack)[]).map(
                    (key) => (
                      <label key={key}>
                        {CHOICES[key].label}
                        <select
                          value={stack[key]}
                          disabled={!!busy}
                          onChange={(e) =>
                            setStack((current) => ({
                              ...current,
                              [key]: e.target.value,
                              ...(key === "backend"
                                ? {
                                    runtime:
                                      e.target.value === "self" ||
                                      e.target.value === "none"
                                        ? "none"
                                        : current.runtime === "none"
                                          ? "node"
                                          : current.runtime,
                                  }
                                : key === "database" &&
                                    e.target.value === "none"
                                  ? { orm: "none", auth: "none" }
                                  : {}),
                            }))
                          }
                        >
                          {CHOICES[key].items.map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                    ),
                  )}
                </div>
              </>
            ) : null}
            <p className={styles.help}>
              Você recebe a estrutura inicial da aplicação e o Terraform
              validado em infra/terraform/. As funcionalidades do produto e o
              provisionamento da nuvem ficam para as próximas etapas.
            </p>
            <div className={styles.actions}>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={
                  !!busy ||
                  github.loading ||
                  !selectedInstallation ||
                  !canGenerate
                }
              >
                {busy === "prepare" ? (
                  <LoaderCircle className="spin" size={16} />
                ) : null}
                {busy === "prepare"
                  ? "Gerando codebase…"
                  : guided && !editing
                    ? "Preparar projeto com a IA"
                    : "Gerar codebase e Terraform"}
              </button>
              {editing ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setEditing(false)}
                >
                  Manter versão anterior
                </button>
              ) : null}
            </div>
          </form>
        ) : (
          <section className={styles.delivery}>
            <div className={styles.destination}>
              <div>
                <h2>
                  {artifact.accountLogin}/{artifact.repositoryName}
                </h2>
                <p>
                  {artifact.private
                    ? "Repositório privado"
                    : "Repositório público"}{" "}
                  · {artifact.files.length} arquivos ·{" "}
                  {artifact.terraformFileCount || 0} arquivos TF ·
                  Better-T-Stack
                  {deployArtifactId ? " · Terraform validado" : null}
                </p>
              </div>
              <div className={styles.actions}>
                <button
                  className="btn btn-secondary"
                  type="button"
                  disabled={!artifact.terraformIncluded}
                  onClick={() =>
                    downloadBlob(
                      createZip(artifact.files),
                      `${artifact.repositoryName}.zip`,
                    )
                  }
                >
                  <Download size={16} />
                  Baixar ZIP
                </button>
                {!artifact.repositoryUrl && !publishing && !generating ? (
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => setEditing(true)}
                  >
                    Alterar stack ou destino
                  </button>
                ) : null}
              </div>
            </div>
            <section
              className={styles.stackSummary}
              aria-label="Stack da codebase"
            >
              <h2>Stack da entrega</h2>
              <dl>
                {(Object.keys(CHOICES) as (keyof ScaffoldStack)[]).map(
                  (key) => (
                    <div key={key}>
                      <dt>{CHOICES[key].label}</dt>
                      <dd>
                        {CHOICES[key].items.find(
                          ([value]) => value === artifact.stack[key],
                        )?.[1] ?? artifact.stack[key]}
                      </dd>
                    </div>
                  ),
                )}
              </dl>
            </section>
            {generating ? (
              <p className="notice" role="status">
                <LoaderCircle size={16} className="spin" />{" "}
                {generationStage(artifact.stage)}. A publicação será liberada
                quando todo o pacote estiver validado.
              </p>
            ) : null}
            <RepairChoice
              repair={artifact.repair}
              busy={!!busy}
              onContinue={() => void continueWithErrors()}
            />
            {artifact.acceptedWithErrors ? (
              <div className="notice" role="status">
                <strong>Terraform com erros pendentes.</strong>
                <p>
                  Você optou por continuar sem concluir a validação. Corrija os
                  arquivos antes de aplicar.
                </p>
                <ValidationIssues issues={artifact.diagnostics ?? []} />
              </div>
            ) : null}
            {artifact.terraformIncluded ? (
              <CostEstimatePanel
                estimate={artifact.costEstimate}
                valid={!artifact.acceptedWithErrors}
                disabled={!!busy}
                estimating={busy === "cost"}
                onEstimate={estimateCost}
              />
            ) : null}
            <div className={styles.preview}>
              <nav aria-label="Arquivos da codebase">
                <select
                  aria-label="Arquivo para revisar"
                  value={file?.path ?? ""}
                  onChange={(e) => setActivePath(e.target.value)}
                >
                  {artifact.files.map((file) => (
                    <option key={file.path} value={file.path}>
                      {file.path}
                    </option>
                  ))}
                </select>
              </nav>
              <pre tabIndex={0} aria-label={`Conteúdo de ${file?.path}`}>
                {file?.content}
              </pre>
            </div>
            {artifact.errorCode || generationFailed ? (
              <p className="notice notice-error" role="alert">
                {(generationFailed
                  ? generationError(artifact.errorCode)
                  : ERRORS[artifact.errorCode ?? ""]) ??
                  "Não foi possível concluir a publicação. Confira a conexão e tente de novo."}
                {correction ? (
                  <span className={styles.generationRecovery}>
                    {onRequestCorrection ? (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => onRequestCorrection(correction.prompt)}
                      >
                        <Sparkles size={16} aria-hidden="true" />
                        Revisar com a IA
                      </button>
                    ) : (
                      <Link
                        className="btn btn-secondary"
                        href={`/?projeto=${projectId}&corrigir=${correction.code}`}
                      >
                        Revisar com a IA
                      </Link>
                    )}
                    <span>
                      O pedido será preenchido no chat para você revisar e
                      enviar.
                    </span>
                  </span>
                ) : null}
              </p>
            ) : null}
            {published && artifact.repositoryUrl ? (
              <div className={styles.result} role="status">
                <Check size={20} />
                <p>
                  {artifact.pullRequestUrl
                    ? "O Terraform foi entregue em um pull request para revisão."
                    : artifact.terraformIncluded
                      ? "Codebase e Terraform publicados. Siga o README para configurar o ambiente e revisar a infraestrutura."
                      : "A codebase foi publicada sem Terraform pela versão anterior. Gere os arquivos para adicioná-los por pull request."}
                </p>
                <a
                  className="btn btn-primary"
                  href={artifact.pullRequestUrl ?? artifact.repositoryUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink size={16} />
                  {artifact.pullRequestUrl
                    ? "Ver pull request"
                    : "Ver no GitHub"}
                </a>
                {deployLink}
                {!artifact.terraformIncluded ? (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={!!busy || !canGenerate}
                    onClick={() => void generate()}
                  >
                    Gerar Terraform para este repositório
                  </button>
                ) : null}
              </div>
            ) : generating ? null : generationFailed ||
              !artifact.terraformIncluded ? (
              <div className={styles.actions}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!!busy || !canGenerate}
                  onClick={() => void generate()}
                >
                  {busy ? <LoaderCircle className="spin" size={16} /> : null}
                  Gerar Terraform e revisar pacote
                </button>
                {embedded ? (
                  <a href="#chat-proposal">Ver arquitetura aprovada</a>
                ) : (
                  <Link href={`/?projeto=${projectId}`}>
                    Ver arquitetura aprovada
                  </Link>
                )}
              </div>
            ) : publishing ? (
              <p className="notice" role="status">
                <LoaderCircle size={16} className="spin" /> Publicando no
                GitHub…
              </p>
            ) : (
              <>
                {artifact.repositoryUrl ? (
                  <p className="notice">
                    {artifact.deliveryMode === "TERRAFORM_PR"
                      ? "O Terraform será enviado por pull request ao repositório já publicado."
                      : "O repositório já foi criado. A próxima autorização retoma a entrega dos mesmos arquivos."}
                  </p>
                ) : null}
                <label className={styles.consent}>
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                    disabled={!!busy}
                  />
                  <span>
                    {artifact.deliveryMode === "TERRAFORM_PR"
                      ? "Revisei o Terraform e autorizo abrir um pull request em "
                      : "Revisei a codebase e o Terraform e autorizo publicar o pacote em "}
                    {artifact.accountLogin}/{artifact.repositoryName}, como
                    repositório {artifact.private ? "privado" : "público"}.
                  </span>
                </label>
                <div ref={actionsRef} className={styles.actions}>
                  <button
                    className="btn btn-primary"
                    disabled={!consent || !!busy}
                    onClick={() => void publish()}
                  >
                    {busy === "publish" ? (
                      <LoaderCircle className="spin" size={16} />
                    ) : (
                      <GitHubIcon size={16} />
                    )}{" "}
                    {artifact.deliveryMode === "TERRAFORM_PR"
                      ? "Autorizar e abrir pull request"
                      : artifact.repositoryUrl
                        ? "Autorizar e retomar publicação"
                        : "Autorizar e publicar no GitHub"}
                  </button>
                  {deployLink}
                  <p className={styles.help}>
                    O GitHub confirma a conta antes de publicar.
                  </p>
                </div>
              </>
            )}
          </section>
        )}
        {busy === "publish" ? (
          <p className={styles.help}>
            Conclua a autorização na janela do GitHub.{" "}
            <button
              type="button"
              className="text-link"
              onClick={() => {
                publicationPopup.current?.close();
                publicationCleanup.current?.();
                setBusy(null);
                setLoadRevision((value) => value + 1);
              }}
            >
              Fechar autorização e voltar à revisão
            </button>
          </p>
        ) : null}
      </section>
    </div>
  );
}
