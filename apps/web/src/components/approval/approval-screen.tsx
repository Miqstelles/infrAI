"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { InspectionProgress } from "../code/inspection-progress";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowUp,
  Check,
  LoaderCircle,
  Maximize2,
  Minimize2,
  PackageCheck,
  Sparkles,
} from "lucide-react";
import {
  errorMessage,
  type AgentSession,
  type ProjectDetail,
  type DiagramEdit,
} from "../../infrastructure/agent/api-client";
import {
  confirmDraft,
  createSession,
  getSession,
  isAgentEnabled,
  isSessionLocked,
  latestSession,
  sendAgentMessage,
  saveDiagram,
} from "../../infrastructure/agent/agent-client";
import { useApiResource } from "../../infrastructure/agent/use-api-resource";
import {
  latestCodebase,
  type CodebaseArtifact,
} from "../../infrastructure/codebase/codebase-client";
import { formatCompactNumber } from "../../lib/format";
import {
  codeKickoffMessage,
  ideaKickoffMessage,
  isKickoffMessage,
  SUGGESTIONS,
} from "../../lib/kickoff";
import {
  diffProposals,
  latestRecommendation,
  proposalFromDraft,
  proposalFromRecommendation,
  sameProposal,
  type ChangeKind,
  type Proposal,
  type ProposalDiff,
} from "../../lib/proposal";
import { terraformPreview } from "../../lib/terraform-preview";
import { generationCorrection } from "../../lib/terraform-messages";
import { useRequiredSession } from "../auth/auth-provider";
import { CloudMark } from "../brand/logo";
import { useInspection } from "../code/use-inspection";
import { FullScreenStatus } from "../ui/full-screen-status";
import { ThemeToggle } from "../ui/theme-toggle";
import { ApprovalDialog } from "./approval-dialog";
import { ArchitectureDiagram } from "./architecture-diagram";
import { ChatDeployments } from "./chat-deployments";
import { ResourcesTable } from "./resources-table";
import { RichText } from "./rich-text";
import { TerraformView } from "./terraform-view";
import { CostEstimateSummary } from "./cost-estimate-panel";
import { useTerraformDelivery } from "./use-terraform-delivery";
import styles from "./approval.module.css";

const CodebaseScreen = dynamic(() =>
  import("../codebase/codebase-screen").then((module) => module.CodebaseScreen),
);

type Tab = "diagram" | "res" | "tf";
type Pending = { text: string; kickoff: boolean };

type ApprovalScreenProps = {
  projectId: string;
  correctionCode?: string | undefined;
  embedded?: boolean | undefined;
  initialDelivery?: "codebase" | "terraform" | undefined;
  onNew?: (() => void) | undefined;
  preface?: Array<{ role: "user" | "assistant"; text: string }> | undefined;
};

export function ApprovalScreen({
  projectId,
  correctionCode,
  embedded,
  initialDelivery,
  onNew,
  preface,
}: ApprovalScreenProps) {
  const session = useRequiredSession();
  if (!session) return <FullScreenStatus />;
  return (
    <Approval
      projectId={projectId}
      ownerId={session.user.id}
      correctionCode={correctionCode}
      embedded={embedded}
      initialDelivery={initialDelivery}
      onNew={onNew}
      preface={preface}
    />
  );
}

function stackFromDescription(description: string): string {
  return (
    description.match(/^Stack: (.+?)\.?$/m)?.[1] ??
    "todas as camadas: IA decide"
  );
}

function Approval({
  projectId,
  ownerId,
  correctionCode,
  embedded,
  initialDelivery,
  onNew,
  preface,
}: ApprovalScreenProps & { ownerId: string }) {
  const [showCodebase, setShowCodebase] = useState(!!initialDelivery);
  const [codebaseDelivery, setCodebaseDelivery] = useState<{
    scope: string;
    artifact: CodebaseArtifact | null;
  } | null>(null);
  const autoAnalysis = useRef(false);
  const router = useRouter();
  const {
    data: project,
    error: projectError,
    reload: reloadProject,
  } = useApiResource<ProjectDetail>(`/projects/${projectId}`, ownerId);
  const isCode = project?.origin === "EXISTING_CODEBASE";
  const inspection = useInspection(projectId, isCode);
  const delivery = useTerraformDelivery(projectId, isCode);

  const [agentEnabled, setAgentEnabled] = useState<boolean | null>(null);
  const [session, setSession] = useState<AgentSession | null | undefined>(
    undefined,
  );
  const [loadError, setLoadError] = useState("");
  const [loadRevision, setLoadRevision] = useState(0);
  const [chatError, setChatError] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [text, setText] = useState("");
  const [correctionNote, setCorrectionNote] = useState("");
  const [focusCorrection, setFocusCorrection] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const preparedCorrection = useRef<string | null>(null);
  const [tab, setTab] = useState<Tab>("diagram");
  const [expanded, setExpanded] = useState(false);
  const [editingDiagram, setEditingDiagram] = useState(false);
  const [savingDiagram, setSavingDiagram] = useState(false);
  const [panelHeight, setPanelHeight] = useState(0);
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!expanded) return;
    const panel = panelRef.current;
    if (!panel) return;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.focus({ preventScroll: true });
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        if (editingDiagram) return;
        event.preventDefault();
        event.stopPropagation();
        setExpanded(false);
      } else if (event.key === "Tab") {
        const controls = Array.from(
          panel!.querySelectorAll<HTMLElement>(
            'button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((element) => element.getClientRects().length > 0);
        const first = controls[0];
        const last = controls.at(-1);
        if (
          event.shiftKey &&
          (document.activeElement === first || document.activeElement === panel)
        ) {
          event.preventDefault();
          last?.focus();
        } else if (
          !event.shiftKey &&
          (document.activeElement === last || document.activeElement === panel)
        ) {
          event.preventDefault();
          first?.focus();
        }
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
        previousFocus.focus({ preventScroll: true });
    };
  }, [expanded, editingDiagram]);
  const [diffs, setDiffs] = useState<Record<string, ProposalDiff>>({});
  const [familyChanges, setFamilyChanges] = useState<
    Record<string, ChangeKind>
  >({});
  const [itemChanges, setItemChanges] = useState<Record<string, ChangeKind>>(
    {},
  );
  const [modalOpen, setModalOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [footerError, setFooterError] = useState("");
  const abort = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const reviewRef = useRef<HTMLDivElement>(null);
  const shownProposalId = useRef<string | null>(null);
  const deliveryRef = useRef<HTMLDivElement>(null);
  const codebaseRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setShowCodebase(!!initialDelivery);
  }, [initialDelivery]);

  useEffect(() => {
    const controller = new AbortController();
    const fail = (cause: unknown) => {
      if (!controller.signal.aborted)
        setLoadError(
          errorMessage(cause, "Não foi possível carregar a conversa."),
        );
    };
    void isAgentEnabled(controller.signal).then(setAgentEnabled).catch(fail);
    void latestSession(projectId, controller.signal)
      .then(setSession)
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setSession(null);
        fail(cause);
      });
    return () => {
      controller.abort();
      abort.current?.abort();
    };
  }, [projectId, loadRevision]);

  // A PROCESSING turn is live only while its lease holds; otherwise the
  // server stopped mid-turn and the turn is treated as interrupted.
  const sessionLocked = isSessionLocked(session ?? null);
  const remoteProcessing =
    !pending &&
    sessionLocked &&
    !!session?.turns.some((turn) => turn.status === "PROCESSING");
  const sessionId = session?.id;
  useEffect(() => {
    if (!remoteProcessing || !sessionId) return;
    const timer = window.setInterval(() => {
      void getSession(sessionId)
        .then(setSession)
        .catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [remoteProcessing, sessionId]);

  const recommendation = latestRecommendation(project);
  const proposal = useMemo<Proposal | null>(() => {
    if (session?.draft) return proposalFromDraft(session.draft);
    return project ? proposalFromRecommendation(project) : null;
  }, [project, session?.draft]);
  const confirmedId =
    session?.confirmedRecommendationId ??
    (recommendation?.status === "CONCLUIDA" ? recommendation.id : null);
  const awaiting = !!session?.draft && !session.confirmedRecommendationId;
  const approved =
    session !== undefined && !!proposal && !awaiting && !!confirmedId;
  const codebaseScope =
    approved && !isCode ? `${ownerId}:${projectId}:${confirmedId}` : null;
  const codebaseArtifact =
    codebaseScope && codebaseDelivery?.scope === codebaseScope
      ? codebaseDelivery.artifact
      : null;
  const codebaseVisible = showCodebase || !!codebaseArtifact;
  const rememberCodebase = useCallback(
    (artifact: CodebaseArtifact | null) => {
      if (codebaseScope)
        setCodebaseDelivery({ scope: codebaseScope, artifact });
    },
    [codebaseScope],
  );
  useEffect(() => {
    if (!embedded || !codebaseScope || codebaseVisible) return;
    const controller = new AbortController();
    void latestCodebase(projectId, controller.signal)
      .then((artifact) => {
        if (!controller.signal.aborted) rememberCodebase(artifact);
      })
      .catch(() => {
        // The delivery screen can retry the lookup when opened explicitly.
        if (!controller.signal.aborted) rememberCodebase(null);
      });
    return () => controller.abort();
  }, [embedded, codebaseScope, codebaseVisible, projectId, rememberCodebase]);
  const locked = !pending && sessionLocked;
  const inspectionReady =
    inspection.job?.status === "CONCLUIDA" && !!inspection.snapshot;
  const inspectionFailed =
    inspection.job === null ||
    inspection.job?.status === "FALHOU" ||
    inspection.halted ||
    (inspection.job?.status === "CONCLUIDA" && inspection.snapshot === null);
  const hasExistingTerraform =
    !!inspection.snapshot?.report.hasExistingTerraform;
  const canChat =
    agentEnabled === true &&
    !pending &&
    !locked &&
    !editingDiagram &&
    !savingDiagram;
  const turns = session?.turns ?? [];

  const requestCorrection = useCallback(
    (prompt: string) => {
      setModalOpen(false);
      const next = text.includes(prompt)
        ? text
        : text.trim()
          ? `${text} ${prompt}`
          : prompt;
      if (next.length > 4000) {
        setChatError(
          "Seu pedido já está quase no limite de texto. Envie ou reduza a mensagem antes de preparar a correção.",
        );
        setCorrectionNote("");
      } else {
        setText(next);
        setChatError("");
        setCorrectionNote(
          "Pedido de correção preparado. Revise a mensagem e envie para a IA.",
        );
      }
      setFocusCorrection(true);
    },
    [text],
  );

  useEffect(() => {
    if (
      !project ||
      !correctionCode ||
      preparedCorrection.current === correctionCode
    )
      return;
    const correction = generationCorrection(correctionCode);
    if (!correction) return;
    preparedCorrection.current = correctionCode;
    requestCorrection(correction.prompt);
    if (embedded) {
      const url = new URL(window.location.href);
      url.searchParams.delete("corrigir");
      window.history.replaceState(null, "", url);
    } else router.replace(`/?projeto=${projectId}`, { scroll: false });
  }, [correctionCode, project, projectId, requestCorrection, router]);

  useEffect(() => {
    if (!focusCorrection || modalOpen || !composerRef.current) return;
    composerRef.current.focus();
    composerRef.current.scrollIntoView({ block: "nearest" });
    setFocusCorrection(false);
  }, [focusCorrection, modalOpen, project]);

  const generationEntry = initialDelivery === "terraform";
  const proposalId =
    proposal && session !== undefined
      ? (session?.draftId ?? recommendation?.id ?? null)
      : null;
  useEffect(() => {
    if (
      embedded &&
      proposalId &&
      proposalId !== shownProposalId.current &&
      reviewRef.current
    ) {
      shownProposalId.current = proposalId;
      setTab("diagram");
      if (!generationEntry)
        reviewRef.current.scrollIntoView({ block: "start" });
      return;
    }
    endRef.current?.scrollIntoView({ block: "end" });
  }, [embedded, generationEntry, proposalId, turns.length, pending]);

  const deliveryReady = !!project && !!proposal && session !== undefined;
  useEffect(() => {
    if (!embedded || !generationEntry || !deliveryReady) return;
    const target = !approved ? reviewRef : isCode ? deliveryRef : codebaseRef;
    target.current?.scrollIntoView({ block: "start" });
    target.current?.focus({ preventScroll: true });
  }, [
    approved,
    deliveryReady,
    embedded,
    generationEntry,
    isCode,
    codebaseVisible,
  ]);
  useEffect(() => {
    if (embedded && approved && modalOpen)
      (codebaseVisible && !isCode
        ? codebaseRef
        : deliveryRef
      ).current?.scrollIntoView({ block: "start" });
  }, [embedded, approved, modalOpen, isCode, codebaseVisible]);

  async function send(raw: string, kickoff = false) {
    const message = raw.trim();
    if (!message || !canChat) return;
    setCorrectionNote("");
    // A fresh id per attempt: reusing one after a failed turn would only
    // return that failed turn again.
    const requestId = crypto.randomUUID();
    const controller = new AbortController();
    abort.current = controller;
    const previous = proposal;
    setPending({ text: message, kickoff });
    setText("");
    setChatError("");
    let current = session && session.status === "ACTIVE" ? session : null;
    try {
      if (!current) {
        current = await createSession(projectId, controller.signal);
        setSession(current);
      }
      const next = await sendAgentMessage(
        current.id,
        message,
        requestId,
        controller.signal,
      );
      const lastTurn = next.turns[next.turns.length - 1];
      if (next.draft && previous && lastTurn) {
        const nextProposal = proposalFromDraft(next.draft);
        if (!sameProposal(previous, nextProposal)) {
          const diff = diffProposals(previous, nextProposal);
          setDiffs((value) => ({ ...value, [lastTurn.id]: diff }));
          setFamilyChanges(diff.families);
          setItemChanges(diff.items);
        }
      }
      setSession(next);
    } catch (cause) {
      if (controller.signal.aborted) {
        setChatError("Pedido interrompido. Nenhuma proposta foi confirmada.");
      } else {
        setChatError(
          errorMessage(cause, "Não foi possível enviar. Tente de novo."),
        );
        if (!kickoff) setText(message);
      }
      if (current)
        void getSession(current.id)
          .then(setSession)
          .catch(() => undefined);
    } finally {
      if (abort.current === controller) abort.current = null;
      setPending(null);
    }
  }

  function kickoff() {
    if (!project) return;
    void send(
      isCode
        ? codeKickoffMessage()
        : ideaKickoffMessage(stackFromDescription(project.description)),
      true,
    );
  }

  useEffect(() => {
    if (
      !embedded ||
      !isCode ||
      !inspectionReady ||
      session === undefined ||
      turns.length ||
      !canChat ||
      !!loadError ||
      !!confirmedId ||
      autoAnalysis.current
    )
      return;
    autoAnalysis.current = true;
    kickoff();
  }, [
    embedded,
    isCode,
    inspectionReady,
    session,
    turns.length,
    canChat,
    loadError,
    confirmedId,
  ]);

  function generate(recommendationId: string | null, force: boolean) {
    if (
      !isCode ||
      !recommendationId ||
      hasExistingTerraform ||
      !inspectionReady
    )
      return;
    if (delivery.busy) return;
    if (force) {
      // A new approval makes the current artifact obsolete.
      delivery.markStale();
      // The API returns a running job instead of starting another one, so
      // wait for it to finish; the dialog then offers to generate again.
      if (delivery.rawGenerating) return;
    } else if (
      delivery.artifact ||
      delivery.generating ||
      delivery.waitingPrevious
    )
      return;
    void delivery.prepare(recommendationId);
  }

  async function approve() {
    if (editingDiagram || savingDiagram) return;
    setExpanded(false);
    if (approved) {
      setModalOpen(true);
      if (embedded)
        (codebaseVisible && !isCode
          ? codebaseRef
          : deliveryRef
        ).current?.scrollIntoView({
          block: "start",
          behavior: "smooth",
        });
      generate(confirmedId, false);
      return;
    }
    if (!session?.draftId || confirming) return;
    setConfirming(true);
    setFooterError("");
    try {
      const next = await confirmDraft(session.id, session.draftId);
      setSession(next);
      reloadProject();
      setModalOpen(true);
      generate(next.confirmedRecommendationId, true);
    } catch (cause) {
      setFooterError(
        errorMessage(cause, "Não foi possível aprovar. Tente de novo."),
      );
      // The draft may have changed in another tab: show the current one.
      void getSession(session.id)
        .then(setSession)
        .catch(() => undefined);
    } finally {
      setConfirming(false);
    }
  }

  async function saveDiagramEdit(edit: DiagramEdit) {
    if (!session?.draftId || savingDiagram || pending || locked)
      throw new Error("Aguarde a conversa terminar e tente salvar novamente.");
    setSavingDiagram(true);
    try {
      const next = await saveDiagram(session, edit);
      const nextProposal = next.draft ? proposalFromDraft(next.draft) : null;
      if (proposal && nextProposal && !sameProposal(proposal, nextProposal)) {
        const diff = diffProposals(proposal, nextProposal);
        setFamilyChanges(diff.families);
        setItemChanges(diff.items);
        if (next.id !== session.id || next.draftId !== session.draftId)
          delivery.markStale();
      }
      setSession(next);
      setModalOpen(false);
      reloadProject();
    } finally {
      setSavingDiagram(false);
    }
  }

  if (!project)
    return projectError ? (
      <div className={styles.fatal}>
        <CloudMark size={40} />
        <h1>Não foi possível abrir este projeto</h1>
        <p>{projectError}</p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={reloadProject}
        >
          Tentar novamente
        </button>
        {embedded && onNew ? (
          <button type="button" className="btn btn-secondary" onClick={onNew}>
            Nova conversa
          </button>
        ) : (
          <Link href="/" className="btn btn-secondary">
            Voltar ao início
          </Link>
        )}
      </div>
    ) : (
      <FullScreenStatus label="Carregando o projeto…" />
    );

  const usedSuggestions = new Set(turns.map((turn) => turn.userMessage.trim()));
  const suggestions =
    awaiting && session?.status === "ACTIVE" && !pending && agentEnabled
      ? SUGGESTIONS.filter((item) => !usedSuggestions.has(item.text))
      : [];
  const analyzing =
    !!pending ||
    (sessionLocked && turns.some((turn) => turn.status === "PROCESSING"));
  const lastTurn = turns[turns.length - 1];
  const interrupted =
    !proposal &&
    !analyzing &&
    !!lastTurn &&
    (lastTurn.status === "FAILED" ||
      (lastTurn.status === "PROCESSING" && !sessionLocked));

  const status = approved
    ? { label: "Aprovada", tone: "status-success" }
    : awaiting
      ? { label: "Aguardando aprovação", tone: "status-warn" }
      : analyzing
        ? { label: "Em análise", tone: "status-neutral" }
        : { label: "Sem proposta", tone: "status-neutral" };

  const usersSpec = proposal?.estimatedUsers
    ? `${formatCompactNumber(proposal.estimatedUsers)}/mês`
    : "web · mobile";
  // Generated files belong to the approved version, never to a newer draft.
  const files =
    approved &&
    (delivery.artifact?.valid || delivery.artifact?.acceptedWithErrors)
      ? delivery.artifact.files
      : null;

  const review = (
    <section
      id={embedded ? "chat-proposal" : undefined}
      ref={panelRef}
      className={styles.panel}
      data-expanded={expanded || undefined}
      role={expanded ? "dialog" : undefined}
      aria-modal={expanded || undefined}
      tabIndex={expanded ? -1 : undefined}
      aria-label="Proposta de infraestrutura"
    >
      <div className={styles.tabs}>
        <div
          role="tablist"
          aria-label="Visões da proposta"
          className={styles.tabList}
        >
          {(
            [
              ["diagram", "Diagrama"],
              ["res", "Recursos"],
              ["tf", "Terraform"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={styles.tab}
              disabled={editingDiagram || savingDiagram}
              onClick={() => setTab(id)}
            >
              {label}
              {id === "res" && proposal ? (
                <span className={styles.tabCount}>{proposal.items.length}</span>
              ) : null}
            </button>
          ))}
        </div>
        <span className={`status-pill ${status.tone} ${styles.status}`}>
          {status.label}
        </span>
        {embedded ? (
          <button
            type="button"
            className={styles.expandPanel}
            disabled={editingDiagram || savingDiagram}
            aria-label={
              expanded ? "Voltar ao chat" : "Expandir proposta em tela cheia"
            }
            aria-expanded={expanded}
            aria-controls="chat-proposal"
            onClick={() => {
              if (!expanded)
                setPanelHeight(panelRef.current?.offsetHeight ?? 0);
              setExpanded((value) => !value);
            }}
          >
            {expanded ? (
              <Minimize2 size={16} aria-hidden="true" />
            ) : (
              <Maximize2 size={16} aria-hidden="true" />
            )}
            {expanded ? "Voltar ao chat" : "Expandir"}
          </button>
        ) : null}
      </div>

      {files ? (
        <CostEstimateSummary
          estimate={delivery.artifact?.costEstimate}
          estimating={delivery.busy === "cost"}
          onDetails={() => setTab("tf")}
        />
      ) : null}
      <div className={styles.tabBody} role="tabpanel">
        {!proposal ? (
          <EmptyProposal
            analyzing={analyzing}
            waitingCode={isCode && !inspectionReady}
            codeFailed={inspectionFailed}
            hasTurns={turns.length > 0}
            interrupted={interrupted}
            projectId={projectId}
          />
        ) : tab === "diagram" ? (
          <ArchitectureDiagram
            proposal={proposal}
            familyChanges={familyChanges}
            itemChanges={itemChanges}
            usersSpec={usersSpec}
            onSave={
              session?.draftId && session.draft ? saveDiagramEdit : undefined
            }
            onEditingChange={setEditingDiagram}
            editDisabled={!!pending || locked || confirming || savingDiagram}
          />
        ) : tab === "res" ? (
          <ResourcesTable proposal={proposal} changes={itemChanges} />
        ) : (
          <TerraformView
            files={files}
            costEstimate={delivery.artifact?.costEstimate ?? null}
            costEstimating={delivery.busy === "cost"}
            onEstimateCost={delivery.estimateCost}
            acceptedWithErrors={!!delivery.artifact?.acceptedWithErrors}
            previewLines={terraformPreview(project.name, proposal)}
          />
        )}
      </div>

      <footer className={styles.footer}>
        <span className={styles.count}>
          {proposal ? `${proposal.items.length} recursos · ` : ""}Nada é
          aplicado na sua conta.
        </span>
        <button
          type="button"
          className={`btn btn-primary ${styles.approve}`}
          disabled={
            !proposal ||
            confirming ||
            editingDiagram ||
            savingDiagram ||
            !!pending ||
            locked ||
            (awaiting && session?.status !== "ACTIVE")
          }
          onClick={() => void approve()}
        >
          {confirming ? (
            <LoaderCircle size={16} className="spin" aria-hidden="true" />
          ) : approved ? (
            <PackageCheck size={16} aria-hidden="true" />
          ) : (
            <Check size={16} aria-hidden="true" />
          )}
          {approved ? "Ver entrega" : "Aprovar infraestrutura"}
        </button>
        {footerError ? (
          <p
            className={`notice notice-error ${styles.footerError}`}
            role="alert"
          >
            {footerError}
          </p>
        ) : null}
      </footer>
    </section>
  );

  const deployArtifactId =
    isCode &&
    approved &&
    delivery.artifact?.valid &&
    delivery.artifact.recommendationId === confirmedId &&
    !delivery.generating
      ? delivery.artifact.id
      : undefined;
  const deliveryView = proposal ? (
    <ApprovalDialog
      open={embedded ? approved : modalOpen}
      inline={embedded}
      onOpenCodebase={
        embedded
          ? () => {
              setShowCodebase(true);
              const url = new URL(window.location.href);
              url.searchParams.set("entrega", "codebase");
              window.history.replaceState(null, "", url);
            }
          : undefined
      }
      onClose={() => setModalOpen(false)}
      onGoHome={() => (onNew ? onNew() : router.push("/"))}
      onReviewFiles={() => {
        setModalOpen(false);
        setTab("tf");
        if (embedded)
          reviewRef.current?.scrollIntoView({
            block: "start",
            behavior: "smooth",
          });
      }}
      projectName={project.name}
      projectId={projectId}
      origin={isCode ? "code" : "idea"}
      proposal={proposal}
      repository={inspection.job?.repository ?? null}
      delivery={delivery}
      canOpenCodebase={
        !embedded ||
        (!codebaseVisible && codebaseDelivery?.scope === codebaseScope)
      }
      deployArtifactId={deployArtifactId}
      hasExistingTerraform={hasExistingTerraform}
      canGenerate={!!confirmedId && inspectionReady && !hasExistingTerraform}
      onGenerate={() => generate(confirmedId, true)}
      canRequestCorrection={canChat}
      onRequestCorrection={requestCorrection}
    />
  ) : null;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void send(text);
  }

  return (
    <div className={`${styles.screen} ${embedded ? styles.embedded : ""}`}>
      <aside className={styles.chat} aria-label="Conversa com a IA">
        <header className={styles.chatHeader}>
          {embedded ? null : (
            <Link
              href="/"
              className="icon-btn icon-btn-sm icon-btn-ghost"
              aria-label="Voltar ao início"
            >
              <ArrowLeft size={16} />
            </Link>
          )}
          <CloudMark size={24} />
          <span className={styles.projectName} title={project.name}>
            {project.name}
          </span>
          <ThemeToggle size="sm" />
        </header>

        <div className={styles.messages} aria-live="polite">
          {session === undefined ? (
            <div className={styles.pendingRow} role="status">
              <CloudMark size={26} className="pulse" />
              <span>Carregando a conversa…</span>
            </div>
          ) : null}

          {embedded && preface ? (
            preface.map((message, index) =>
              message.role === "user" ? (
                <div key={`preface-${index}`} className={styles.userRow}>
                  <div className={styles.userBubble}>{message.text}</div>
                </div>
              ) : (
                <AiMessage key={`preface-${index}`}>
                  <RichText text={message.text} />
                </AiMessage>
              ),
            )
          ) : embedded ? (
            <div className={styles.userRow}>
              <div className={styles.userBubble}>
                {project.description.replace(/\n\nStack:[\s\S]*$/, "")}
              </div>
            </div>
          ) : null}
          {session !== undefined && !turns.length && !pending ? (
            <AiMessage>
              {isCode && !inspectionReady ? (
                <InspectionProgress
                  projectId={projectId}
                  inspection={inspection}
                />
              ) : approved ? (
                <p>
                  Esta é a proposta aprovada para{" "}
                  <span className="mono">{project.name}</span>. Peça um ajuste
                  para abrir uma nova versão.
                </p>
              ) : (
                <>
                  <p>
                    Ainda não há proposta para{" "}
                    <span className="mono">{project.name}</span>. Posso analisar{" "}
                    {isCode ? "o repositório" : "a ideia"} agora.
                  </p>
                  <button
                    type="button"
                    className={styles.inlineAction}
                    disabled={!canChat}
                    onClick={kickoff}
                  >
                    <Sparkles size={14} aria-hidden="true" />
                    Gerar proposta
                  </button>
                </>
              )}
            </AiMessage>
          ) : null}

          {turns.map((turn, index) => {
            const kickoffTurn = isKickoffMessage(turn.userMessage);
            const diff = diffs[turn.id];
            return (
              <Fragment key={turn.id}>
                {!kickoffTurn ? (
                  <div className={styles.userRow}>
                    <div className={styles.userBubble}>{turn.userMessage}</div>
                  </div>
                ) : null}
                {turn.status === "PROCESSING" && sessionLocked ? (
                  <PendingRow
                    label={
                      kickoffTurn
                        ? "Analisando o projeto…"
                        : proposal
                          ? "Ajustando a proposta…"
                          : "Analisando sua resposta…"
                    }
                  />
                ) : turn.answer ? (
                  <AiMessage>
                    <RichText text={turn.answer} />
                    {diff?.lines.length ? (
                      <div className={styles.diff}>
                        {diff.lines.map((line, lineIndex) => (
                          <span
                            key={lineIndex}
                            className={styles.diffLine}
                            data-sign={line.sign}
                          >
                            <span className={styles.diffLabel}>
                              {line.sign} {line.label}
                            </span>
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {diff && diff.hiddenLines > 0 ? (
                      <p className={styles.note}>
                        Mais {diff.hiddenLines} mudanças na aba Recursos.
                      </p>
                    ) : null}
                  </AiMessage>
                ) : (
                  <AiMessage>
                    <p className={styles.failed}>
                      Não consegui concluir esta resposta. Envie a mensagem de
                      novo.
                    </p>
                  </AiMessage>
                )}
              </Fragment>
            );
          })}

          {interrupted ? (
            <AiMessage>
              <p>
                A análise anterior não terminou. Posso tentar de novo agora.
              </p>
              <button
                type="button"
                className={styles.inlineAction}
                disabled={!canChat}
                onClick={kickoff}
              >
                <Sparkles size={14} aria-hidden="true" />
                Gerar proposta
              </button>
            </AiMessage>
          ) : null}

          {pending ? (
            <>
              {!pending.kickoff ? (
                <div className={styles.userRow}>
                  <div className={styles.userBubble}>{pending.text}</div>
                </div>
              ) : null}
              <PendingRow
                label={
                  pending.kickoff
                    ? "Analisando o projeto…"
                    : proposal
                      ? "Ajustando a proposta…"
                      : "Analisando sua resposta…"
                }
                onInterrupt={() => abort.current?.abort()}
              />
            </>
          ) : null}
          {embedded && proposal ? (
            <div
              ref={reviewRef}
              className={styles.artifact}
              tabIndex={generationEntry ? -1 : undefined}
              style={expanded ? { minHeight: panelHeight } : undefined}
            >
              {review}
            </div>
          ) : null}
          {embedded && approved ? (
            <div
              ref={deliveryRef}
              className={styles.artifact}
              tabIndex={generationEntry ? -1 : undefined}
            >
              {deliveryView}
            </div>
          ) : null}
          {embedded && codebaseVisible && approved && !isCode ? (
            <div
              ref={codebaseRef}
              className={styles.artifact}
              tabIndex={generationEntry ? -1 : undefined}
            >
              <CodebaseScreen
                key={confirmedId ?? projectId}
                projectId={projectId}
                embedded
                initialArtifact={codebaseArtifact ?? undefined}
                scrollOnLoad={showCodebase}
                onArtifactChange={rememberCodebase}
                onRequestCorrection={(prompt) => {
                  setShowCodebase(false);
                  const url = new URL(window.location.href);
                  url.searchParams.delete("entrega");
                  window.history.replaceState(null, "", url);
                  requestCorrection(prompt);
                }}
              />
            </div>
          ) : null}
          {embedded && approved ? (
            <ChatDeployments projectId={projectId} ownerId={ownerId} />
          ) : null}
          <div ref={endRef} />
        </div>

        <div className={styles.composerArea}>
          {suggestions.length ? (
            <div className={styles.suggestions}>
              {suggestions.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className={styles.suggestion}
                  disabled={!canChat}
                  onClick={() => void send(item.text)}
                >
                  <Sparkles size={11} aria-hidden="true" />
                  {item.label}
                </button>
              ))}
            </div>
          ) : null}
          {agentEnabled === false ? (
            <p className="notice notice-warn">
              O consultor de IA está desligado nesta API. Ative AGENT_ENABLED e
              GLM_API_KEY para conversar.
            </p>
          ) : session?.status === "CLOSED" ? (
            <p className={styles.chatNote}>
              {session.confirmedRecommendationId
                ? "Proposta aprovada. Um novo pedido abre outra versão para você aprovar."
                : "A conversa anterior foi encerrada. Uma nova mensagem começa outra conversa."}
            </p>
          ) : locked ? (
            <p className={styles.chatNote}>
              Uma resposta ainda está sendo concluída…
            </p>
          ) : null}
          {chatError || loadError ? (
            <p className="notice notice-error" role="alert">
              {chatError || loadError}{" "}
              {loadError && !chatError ? (
                <button
                  type="button"
                  className="text-link"
                  onClick={() => {
                    setLoadError("");
                    setLoadRevision((value) => value + 1);
                  }}
                >
                  Tentar de novo
                </button>
              ) : null}
            </p>
          ) : null}
          {correctionNote ? (
            <p className={styles.chatNote} role="status">
              {correctionNote}
            </p>
          ) : null}
          <form className={styles.composer} onSubmit={onSubmit}>
            <label htmlFor="change-request" className="visually-hidden">
              Pedir mudança à IA
            </label>
            <textarea
              rows={2}
              onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  void send(text);
                }
              }}
              ref={composerRef}
              id="change-request"
              value={text}
              maxLength={4000}
              disabled={agentEnabled === false}
              onChange={(event) => setText(event.target.value)}
              placeholder="Pedir mudança à IA…"
            />
            <button
              type="submit"
              className={styles.send}
              data-active={(text.trim() && canChat) || undefined}
              disabled={!text.trim() || !canChat}
              aria-label="Enviar pedido"
            >
              <ArrowUp size={16} />
            </button>
          </form>
        </div>
      </aside>

      {!embedded ? review : null}

      {!embedded ? deliveryView : null}
    </div>
  );
}

function AiMessage({ children }: { children: React.ReactNode }) {
  return (
    <div className={styles.aiRow}>
      <CloudMark size={26} />
      <div className={styles.aiBody}>{children}</div>
    </div>
  );
}

function PendingRow({
  label,
  onInterrupt,
}: {
  label: string;
  onInterrupt?: () => void;
}) {
  return (
    <div className={styles.pendingRow} role="status">
      <CloudMark size={26} className="pulse" />
      <span>{label}</span>
      {onInterrupt ? (
        <button
          type="button"
          className={styles.interrupt}
          onClick={onInterrupt}
        >
          Interromper
        </button>
      ) : null}
    </div>
  );
}

function EmptyProposal({
  analyzing,
  waitingCode,
  hasTurns,
  interrupted,
  codeFailed,
  projectId,
}: {
  analyzing: boolean;
  waitingCode: boolean;
  codeFailed: boolean;
  hasTurns: boolean;
  interrupted: boolean;
  projectId: string;
}) {
  return (
    <div className={styles.empty}>
      {analyzing ? (
        <>
          <LoaderCircle size={28} className="spin" aria-hidden="true" />
          <h2>Montando a proposta</h2>
          <p>O diagrama e os recursos aparecem aqui quando a IA terminar.</p>
        </>
      ) : waitingCode ? (
        <>
          <CloudMark size={36} />
          <h2>
            {codeFailed ? "A leitura do código parou" : "Lendo o repositório"}
          </h2>
          <p>
            {codeFailed
              ? "Indexe o repositório de novo para que a IA monte a proposta."
              : "A proposta começa quando a indexação do código terminar."}
          </p>
          <Link
            href={`/projetos/${projectId}/indexacao`}
            className="btn btn-secondary"
          >
            {codeFailed ? "Indexar de novo" : "Acompanhar indexação"}
          </Link>
        </>
      ) : interrupted ? (
        <>
          <CloudMark size={36} />
          <h2>A análise foi interrompida</h2>
          <p>Peça a proposta de novo no chat ao lado. Nada foi confirmado.</p>
        </>
      ) : hasTurns ? (
        <>
          <CloudMark size={36} />
          <h2>A IA precisa de mais detalhes</h2>
          <p>
            Responda no chat ao lado para receber a proposta de arquitetura com
            diagrama e recursos.
          </p>
        </>
      ) : (
        <>
          <CloudMark size={36} />
          <h2>Ainda não há proposta</h2>
          <p>
            Peça a análise no chat ao lado. Nada é provisionado sem a sua
            aprovação.
          </p>
        </>
      )}
    </div>
  );
}
