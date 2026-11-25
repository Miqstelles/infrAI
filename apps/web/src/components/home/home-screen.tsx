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
import { useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import type { Session } from "@supabase/supabase-js";
import {
  AppWindow,
  ArrowUp,
  Database,
  FileImage,
  FolderGit2,
  History,
  Lightbulb,
  Menu,
  LogOut,
  Paperclip,
  SlidersHorizontal,
  Sparkles,
  Square,
  SquarePen,
  Zap,
} from "lucide-react";
import type { ProjectSummary } from "../../infrastructure/agent/api-client";
import { useApiResource } from "../../infrastructure/agent/use-api-resource";
import {
  IDEA_REPLY,
  NO_CODE_REPLY,
  openingReply,
  saysHasCode,
} from "../../lib/chat-opening";
import {
  answerDiscovery,
  beginDiscovery,
  needsIdeaDiscovery,
  type Discovery,
} from "../../lib/idea-discovery";
import { readIdeaDraft } from "../../lib/idea-draft";
import { completeGitHubPopup } from "../../infrastructure/github/github-popup";
import { StackPicker } from "./stack-picker";
import { isKickoffMessage } from "../../lib/kickoff";
import {
  PROJECT_NAME_MAX_LENGTH,
  PROJECT_NAME_QUESTION,
  requireProjectName,
} from "../../lib/project-name";
import { proposalFromDraft } from "../../lib/proposal";
import { RichText } from "../approval/rich-text";
import { firstName, signOut, useRequiredSession } from "../auth/auth-provider";
import { CloudMark } from "../brand/logo";
import { GitHubIcon } from "../brand/github-icon";
import { ChoiceCard } from "../ui/choice-card";
import { FullScreenStatus } from "../ui/full-screen-status";
import { ThemeToggle } from "../ui/theme-toggle";
import { ProposalCard, ThinkingBlock } from "./idea-analysis";
import { Sidebar } from "./sidebar";
import { useIdeaChat } from "./use-idea-chat";
import { useTyping } from "./use-typing";
import styles from "./home.module.css";

const ApprovalScreen = dynamic(() =>
  import("../approval/approval-screen").then((module) => module.ApprovalScreen),
);
const RepositoryPicker = dynamic(() =>
  import("../code/repository-picker").then((module) => module.RepositoryPicker),
);
const MIN_IDEA_LENGTH = 10;

const IDEA_SUGGESTIONS = [
  {
    icon: AppWindow,
    title: "Landing page estática no S3",
    prompt:
      "Quero uma landing page estática simples no Amazon S3 para divulgar um produto.",
  },
  {
    icon: Zap,
    title: "API serverless na AWS",
    prompt: "Quero uma API de tarefas com API Gateway, AWS Lambda e DynamoDB.",
  },
  {
    icon: Database,
    title: "App web com PostgreSQL",
    prompt:
      "Quero um app de agendamentos com login para clientes e PostgreSQL.",
  },
  {
    icon: FileImage,
    title: "Processamento de imagens",
    prompt:
      "Quero um serviço que gere miniaturas de imagens enviadas ao Amazon S3.",
  },
];

function greeting(date: Date): string {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return "Bom dia";
  if (hour >= 12 && hour < 18) return "Boa tarde";
  return "Boa noite";
}

export function HomeScreen() {
  const session = useRequiredSession();
  if (!session) return <FullScreenStatus />;
  return <Home session={session} />;
}

function Home({ session }: { session: Session }) {
  const router = useRouter();
  const params = useSearchParams();
  const selectedProjectId = params.get("projeto");
  const delivery = params.get("entrega");
  const importing = params.get("fluxo") === "codigo";
  const [customStack, setCustomStack] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const closeHistory = useCallback(() => setHistoryOpen(false), []);
  const { data, error, reload } = useApiResource<{
    projects: ProjectSummary[];
  }>("/projects", session.user.id);
  const projects = data?.projects ?? null;
  const latest = data?.projects[0];
  const [text, setText] = useState("");
  const [sentText, setSentText] = useState<string | null>(null);
  const [discovery, setDiscovery] = useState<Discovery | null>(null);
  const [hint, setHint] = useState("");
  const [salutation, setSalutation] = useState("Olá");
  /** The user's answer to "who picks the stack", once the AI was chosen. */
  const [decision, setDecision] = useState<string | null>(null);
  const [projectName, setProjectName] = useState<string | null>(null);
  const [pendingStackLine, setPendingStackLine] = useState<
    string | undefined
  >();
  /** The "no code yet" answer, asked when the idea says the product exists. */
  const [codeAnswer, setCodeAnswer] = useState<string | null>(null);
  const { typing, type: typeReply, stop: stopTyping } = useTyping();
  const chat = useIdeaChat(reload);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const replyRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const name = firstName(session.user);
  const hasText = text.trim().length > 0;
  const opening = useMemo(
    () => (sentText === null ? null : openingReply(sentText)),
    [sentText],
  );
  const discovering = discovery !== null && discovery.description === null;
  const ideaDescription = discovery?.description ?? sentText;
  const askingCode = !discovery && !!opening?.existing && codeAnswer === null;
  const askingName = decision !== null && projectName === null;

  const turns = chat.session?.turns ?? [];
  const kickoffTurn = turns.findLast((turn) =>
    isKickoffMessage(turn.userMessage),
  );
  const followUps = turns.filter((turn) => !isKickoffMessage(turn.userMessage));
  const draft = chat.session?.draft ?? null;
  const proposal = useMemo(
    () => (draft ? proposalFromDraft(draft) : null),
    [draft],
  );
  const thinking = chat.thinking;
  const analyzing = !!thinking && thinking.finishedAt === null;
  const analysisFailed =
    !!thinking && !analyzing && (!!thinking.error || !kickoffTurn?.answer);
  const canFollowUp = !!chat.session && !chat.busy;
  // The proposal closes the latest answer, until a new request is on its way.
  const cardAfter =
    proposal && chat.projectId && !chat.pending
      ? (followUps[followUps.length - 1]?.id ?? kickoffTurn?.id)
      : undefined;

  const preface:
    Array<{ role: "user" | "assistant"; text: string }> | undefined =
    selectedProjectId === chat.projectId && sentText
      ? [
          { role: "user", text: sentText },
          ...(discovery
            ? discovery.turns.flatMap((turn) => [
                { role: "assistant" as const, text: turn.question },
                { role: "user" as const, text: turn.answer },
              ])
            : [
                {
                  role: "assistant" as const,
                  text: opening?.reply ?? IDEA_REPLY,
                },
              ]),
          ...(codeAnswer
            ? [
                { role: "user" as const, text: codeAnswer },
                { role: "assistant" as const, text: NO_CODE_REPLY },
              ]
            : []),
          ...(decision ? [{ role: "user" as const, text: decision }] : []),
          ...(projectName
            ? [
                { role: "assistant" as const, text: PROJECT_NAME_QUESTION },
                { role: "user" as const, text: projectName },
              ]
            : []),
        ]
      : undefined;

  useEffect(() => {
    setSalutation(greeting(new Date()));
    const result = new URLSearchParams(window.location.search).get(
      "publication",
    );
    return (
      completeGitHubPopup(
        undefined,
        result === "cancelled" || result === "failed" ? result : "published",
      ) ?? undefined
    );
  }, []);

  useEffect(() => {
    if (params.get("fluxo") !== "stack") return;
    const stored = readIdeaDraft();
    if (stored?.projectId) {
      window.history.replaceState(
        null,
        "",
        `/?projeto=${encodeURIComponent(stored.projectId)}`,
      );
      return;
    }
    if (stored) {
      setSentText(stored.description);
      setCustomStack(true);
    }
  }, [params]);

  function openProject(projectId: string) {
    closeHistory();
    stopTyping();
    window.history.pushState(
      null,
      "",
      `/?projeto=${encodeURIComponent(projectId)}`,
    );
  }

  function importRepository() {
    stopTyping();
    setText("");
    window.history.pushState(null, "", "/?fluxo=codigo");
  }

  useEffect(() => {
    if (sentText === null) composerRef.current?.focus();
    else replyRef.current?.focus();
  }, [sentText, analyzing]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [
    decision,
    projectName,
    discovery,
    codeAnswer,
    typing,
    thinking?.step,
    thinking?.finishedAt,
    turns.length,
    chat.pending,
  ]);

  function reset() {
    setHistoryOpen(false);
    window.history.pushState(null, "", "/");
    chat.reset();
    setCustomStack(false);
    stopTyping();
    setDiscovery(null);
    setCodeAnswer(null);
    setDecision(null);
    setProjectName(null);
    setPendingStackLine(undefined);
    setSentText(null);
    setText("");
    setHint("");
  }

  function startIdea(
    mode: "ai" | "custom",
    reply?: string,
    stackLine?: string,
  ) {
    if (!ideaDescription || discovering) return;
    if (mode === "ai") {
      setDecision(reply ?? "Pode decidir a stack por mim.");
      setPendingStackLine(stackLine);
      setText("");
      setHint("");
      setCustomStack(false);
      return;
    }
    setCustomStack(true);
    setText("");
  }

  function answerNoCode(reply: string) {
    setCodeAnswer(reply);
    setText("");
    typeReply(NO_CODE_REPLY);
  }

  function followUp(value: string) {
    if (!canFollowUp) return;
    setText("");
    void chat.send(value).then((sent) => {
      if (!sent) setText((current) => current || value);
    });
  }

  function send() {
    const value = text.trim();
    if (!value) return;
    if (importing) {
      reset();
      beginIdeaMessage(value);
      return;
    }
    if (askingName && ideaDescription) {
      try {
        const chosenName = requireProjectName(value);
        setProjectName(chosenName);
        setText("");
        setHint("");
        chat.start(ideaDescription, chosenName, pendingStackLine);
      } catch (cause) {
        setHint((cause as Error).message);
      }
      return;
    }
    if (decision !== null) {
      followUp(value);
      return;
    }
    if (sentText !== null) {
      // The scripted reply is still being "typed".
      if (typing) return;
      if (discovering) {
        const next = answerDiscovery(discovery, value);
        setDiscovery(next);
        setText("");
        typeReply(next.description ? IDEA_REPLY : next.question);
        return;
      }
      if (askingCode && saysHasCode(value)) importRepository();
      else if (askingCode) answerNoCode(value);
      else if (/c[óo]digo|repo|github/i.test(value)) importRepository();
      else if (/decid|ia escolh|tanto faz/i.test(value)) startIdea("ai", value);
      else startIdea("custom");
      return;
    }
    beginIdeaMessage(value);
  }

  function beginIdeaMessage(value: string) {
    const needsDiscovery =
      !openingReply(value).existing && needsIdeaDiscovery(value);
    if (!needsDiscovery && value.length < MIN_IDEA_LENGTH) {
      setHint("Conte um pouco mais: o que o produto faz e para quem.");
      return;
    }
    setHint("");
    setSentText(value);
    setText("");
    const nextDiscovery = needsDiscovery ? beginDiscovery() : null;
    setDiscovery(nextDiscovery);
    typeReply(nextDiscovery?.question ?? openingReply(value).reply);
  }

  /** The "who picks the stack" turn, with its choices until one is made. */
  function stackQuestion(reply: string, offerImport: boolean) {
    return (
      <div className={styles.aiRow}>
        <CloudMark size={30} />
        <div className={styles.aiBody}>
          <p>{reply}</p>
          {decision === null && !customStack ? (
            <>
              <div className={styles.choices}>
                <ChoiceCard
                  icon={Sparkles}
                  title="Deixar a IA decidir"
                  description="Escolho tudo com base na descrição e explico cada escolha na proposta."
                  onSelect={() => startIdea("ai")}
                />
                <ChoiceCard
                  icon={SlidersHorizontal}
                  title="Escolher minha stack"
                  description="Você define cada camada. Pode deixar alguma para a IA."
                  onSelect={() => startIdea("custom")}
                />
              </div>
              {offerImport ? (
                <span className={styles.alternative}>
                  Já tem código?{" "}
                  <button
                    type="button"
                    className="text-link"
                    onClick={importRepository}
                  >
                    Importar repositório do GitHub
                  </button>
                </span>
              ) : null}
            </>
          ) : null}
          {customStack && decision === null ? (
            <StackPicker
              onContinue={(line) =>
                startIdea("ai", `Minha stack: ${line}`, line)
              }
            />
          ) : null}
        </div>
      </div>
    );
  }

  const typingRow = (
    <div className={styles.pendingRow} role="status">
      <CloudMark size={30} />
      <span className={styles.typing} aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
      <span className="visually-hidden">A IA está digitando</span>
    </div>
  );

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    send();
  }

  function selectSuggestion(prompt: string) {
    setText(prompt);
    setHint("");
    composerRef.current?.focus();
  }

  function onComposerKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      send();
    }
  }

  async function logout() {
    await signOut();
    router.replace("/login?modo=entrar");
  }

  return (
    <div className={styles.layout}>
      <Sidebar
        user={session.user}
        projects={projects}
        error={error}
        onNew={reset}
        onReload={reload}
        onSelect={openProject}
        activeProjectId={selectedProjectId}
        expanded={historyOpen}
        onClose={closeHistory}
      />
      {historyOpen ? (
        <button
          type="button"
          className={styles.historyBackdrop}
          aria-label="Fechar histórico"
          onClick={() => setHistoryOpen(false)}
        />
      ) : null}
      <main className={styles.main} inert={historyOpen}>
        <div className={styles.mobileBar}>
          <button
            type="button"
            className="icon-btn"
            aria-label="Abrir histórico de conversas"
            aria-expanded={historyOpen}
            aria-controls="chat-history"
            onClick={() => setHistoryOpen(true)}
          >
            <Menu size={20} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={reset}
            aria-label="infrAI, início"
          >
            <CloudMark size={26} />
          </button>
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            onClick={reset}
            aria-label="Nova conversa"
          >
            <SquarePen size={16} />
          </button>
          <ThemeToggle size="sm" />
          <button
            type="button"
            className="icon-btn icon-btn-sm icon-btn-ghost"
            onClick={() => void logout()}
            aria-label="Sair da conta"
          >
            <LogOut size={16} />
          </button>
        </div>

        {selectedProjectId ? (
          <ApprovalScreen
            key={selectedProjectId}
            projectId={selectedProjectId}
            embedded
            initialDelivery={
              delivery === "terraform" || delivery === "codebase"
                ? delivery
                : undefined
            }
            correctionCode={params.get("corrigir") ?? undefined}
            onNew={reset}
            preface={preface}
          />
        ) : sentText === null && !importing ? (
          <div className={styles.idle}>
            <div className={styles.greeting}>
              <CloudMark size={44} />
              <h1>
                {salutation}
                {name ? `, ${name}` : ""}
              </h1>
            </div>

            <form className={styles.composer} onSubmit={onSubmit}>
              <label htmlFor="home-idea" className="visually-hidden">
                Descreva o que você quer colocar no ar
              </label>
              <textarea
                id="home-idea"
                ref={composerRef}
                rows={3}
                maxLength={3500}
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={onComposerKey}
                placeholder="Descreva o que você quer colocar no ar…"
              />
              <div className={styles.composerBar}>
                <div className={styles.tools}>
                  <button
                    type="button"
                    className={styles.attach}
                    aria-disabled="true"
                    title="Anexos ainda não estão disponíveis"
                    aria-label="Anexar arquivo (ainda não disponível)"
                    onClick={(event) => event.preventDefault()}
                  >
                    <Paperclip size={16} />
                  </button>
                  <button
                    type="button"
                    onClick={importRepository}
                    className={styles.connect}
                  >
                    <GitHubIcon size={15} />
                    Conectar repositório
                  </button>
                </div>
                <button
                  type="submit"
                  className={styles.send}
                  data-active={hasText || undefined}
                  aria-label="Enviar ideia"
                >
                  <ArrowUp size={18} />
                </button>
              </div>
            </form>
            {hint ? (
              <p className={styles.hint} role="status">
                {hint}
              </p>
            ) : null}

            <section
              className={styles.suggestions}
              aria-labelledby="idea-suggestions"
            >
              <h2 id="idea-suggestions">Sugestões para começar</h2>
              <div className={styles.suggestionGrid}>
                {IDEA_SUGGESTIONS.map(({ icon: Icon, title, prompt }) => (
                  <button
                    key={title}
                    type="button"
                    className={styles.suggestion}
                    onClick={() => selectSuggestion(prompt)}
                  >
                    <Icon size={18} aria-hidden="true" />
                    {title}
                  </button>
                ))}
              </div>
            </section>

            <div className={styles.chips}>
              <button
                type="button"
                onClick={importRepository}
                className={styles.chip}
              >
                <FolderGit2
                  size={16}
                  className={styles.chipBrand}
                  aria-hidden="true"
                />
                Já tenho o código
              </button>
              {latest ? (
                <button
                  type="button"
                  onClick={() => openProject(latest.id)}
                  className={`${styles.chip} ${styles.chipMuted}`}
                >
                  <History size={16} aria-hidden="true" />
                  Retomar {latest.name}
                </button>
              ) : null}
            </div>
            <span className={styles.note}>
              Nada é provisionado sem a sua aprovação.
            </span>
          </div>
        ) : (
          <>
            <div className={styles.chatHeader}>
              <span>{projectName ?? "Nova conversa"}</span>
            </div>
            <div className={styles.thread} aria-live="polite">
              {sentText ? (
                <div className={styles.userRow}>
                  <div className={styles.userBubble}>{sentText}</div>
                </div>
              ) : null}
              {importing ? (
                <div className={styles.aiRow}>
                  <CloudMark size={30} />
                  <div className={styles.aiBody}>
                    <RepositoryPicker
                      embedded
                      callback={{
                        connected: params.get("github") === "connected",
                      }}
                      onStarted={openProject}
                    />
                    <button
                      type="button"
                      className="text-link"
                      onClick={() => window.history.pushState(null, "", "/")}
                    >
                      Continuar com uma ideia
                    </button>
                  </div>
                </div>
              ) : discovery ? (
                <>
                  {discovery.turns.map((turn, index) => (
                    <Fragment key={index}>
                      <div className={styles.aiRow}>
                        <CloudMark size={30} />
                        <div className={styles.aiBody}>
                          <p>{turn.question}</p>
                        </div>
                      </div>
                      <div className={styles.userRow}>
                        <div className={styles.userBubble}>{turn.answer}</div>
                      </div>
                    </Fragment>
                  ))}
                  {typing ? (
                    typingRow
                  ) : discovering ? (
                    <div className={styles.aiRow}>
                      <CloudMark size={30} />
                      <div className={styles.aiBody}>
                        <p>{discovery.question}</p>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className={styles.aiRow}>
                        <CloudMark size={30} />
                        <div className={styles.aiBody}>
                          <p>Com suas respostas, a ideia ficou assim:</p>
                          <RichText text={discovery.description!} />
                        </div>
                      </div>
                      {stackQuestion(IDEA_REPLY, true)}
                    </>
                  )}
                </>
              ) : typing && codeAnswer === null ? (
                typingRow
              ) : opening?.existing ? (
                <div className={styles.aiRow}>
                  <CloudMark size={30} />
                  <div className={styles.aiBody}>
                    <p>{opening.reply}</p>
                    {codeAnswer === null ? (
                      <div className={styles.choices}>
                        <ChoiceCard
                          icon={FolderGit2}
                          title="Sim, importar do GitHub"
                          description="Conecto sua conta, leio o código e recomendo a infra para ele."
                          onSelect={() => importRepository()}
                        />
                        <ChoiceCard
                          icon={Lightbulb}
                          title="Ainda não tenho código"
                          description="Começamos pela ideia e escolhemos a stack juntos."
                          onSelect={() =>
                            answerNoCode("Ainda não tenho código.")
                          }
                        />
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : (
                stackQuestion(opening?.reply ?? IDEA_REPLY, true)
              )}

              {codeAnswer !== null ? (
                <>
                  <div className={styles.userRow}>
                    <div className={styles.userBubble}>{codeAnswer}</div>
                  </div>
                  {typing ? typingRow : stackQuestion(NO_CODE_REPLY, false)}
                </>
              ) : null}

              {decision !== null ? (
                <>
                  <div className={styles.userRow}>
                    <div className={styles.userBubble}>{decision}</div>
                  </div>
                  <div className={styles.aiRow}>
                    <CloudMark size={30} />
                    <div className={styles.aiBody}>
                      <p>{PROJECT_NAME_QUESTION}</p>
                    </div>
                  </div>
                  {projectName !== null ? (
                    <div className={styles.userRow}>
                      <div className={styles.userBubble}>{projectName}</div>
                    </div>
                  ) : null}
                  {thinking ? (
                    <div className={styles.aiRow}>
                      <CloudMark
                        size={30}
                        className={analyzing ? "pulse" : undefined}
                      />
                      <div className={styles.aiBody}>
                        {thinking ? (
                          <ThinkingBlock
                            thinking={thinking}
                            calls={kickoffTurn?.calls ?? []}
                          />
                        ) : null}
                        {analysisFailed ? (
                          <>
                            <p className="notice notice-error" role="alert">
                              {thinking?.error ||
                                "Não consegui concluir a análise. Nada foi perdido."}
                            </p>
                            <button
                              type="button"
                              className={styles.inlineAction}
                              onClick={() => void chat.retry()}
                            >
                              <Sparkles size={14} aria-hidden="true" />
                              Tentar de novo
                            </button>
                          </>
                        ) : !analyzing && kickoffTurn?.answer ? (
                          <RichText text={kickoffTurn.answer} />
                        ) : null}
                        {proposal &&
                        chat.projectId &&
                        cardAfter === kickoffTurn?.id ? (
                          <ProposalCard
                            proposal={proposal}
                            projectId={chat.projectId}
                            onReview={openProject}
                          />
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                  {followUps.map((turn) => (
                    <Fragment key={turn.id}>
                      <div className={styles.userRow}>
                        <div className={styles.userBubble}>
                          {turn.userMessage}
                        </div>
                      </div>
                      <div className={styles.aiRow}>
                        <CloudMark size={30} />
                        <div className={styles.aiBody}>
                          {turn.answer ? (
                            <RichText text={turn.answer} />
                          ) : (
                            <p className={styles.failed}>
                              Não consegui concluir esta resposta. Envie a
                              mensagem de novo.
                            </p>
                          )}
                          {proposal &&
                          chat.projectId &&
                          cardAfter === turn.id ? (
                            <ProposalCard
                              proposal={proposal}
                              projectId={chat.projectId}
                              onReview={openProject}
                            />
                          ) : null}
                        </div>
                      </div>
                    </Fragment>
                  ))}

                  {chat.pending ? (
                    <>
                      <div className={styles.userRow}>
                        <div className={styles.userBubble}>{chat.pending}</div>
                      </div>
                      <div className={styles.pendingRow} role="status">
                        <CloudMark size={30} className="pulse" />
                        <span>
                          {proposal
                            ? "Ajustando a proposta…"
                            : "Analisando sua resposta…"}
                        </span>
                      </div>
                    </>
                  ) : null}
                </>
              ) : null}
              <div ref={endRef} />
            </div>
            <div className={styles.replyWrap}>
              {hint ? (
                <p className={styles.hint} role="status">
                  {hint}
                </p>
              ) : null}
              {chat.error ? (
                <p className="notice notice-error" role="alert">
                  {chat.error}
                </p>
              ) : null}
              <form className={styles.reply} onSubmit={onSubmit}>
                <label htmlFor="home-reply" className="visually-hidden">
                  Sua resposta
                </label>
                <textarea
                  rows={2}
                  onKeyDown={onComposerKey}
                  id="home-reply"
                  ref={replyRef}
                  value={text}
                  maxLength={askingName ? PROJECT_NAME_MAX_LENGTH : 4000}
                  onChange={(event) => setText(event.target.value)}
                  placeholder={
                    importing
                      ? "Descreva uma ideia ou selecione um repositório acima…"
                      : askingName
                        ? "Digite o nome do projeto…"
                        : typing
                          ? "A IA está digitando…"
                          : discovering
                            ? "Conte um pouco sobre o que você quer resolver…"
                            : askingCode
                              ? "Responda “sim” ou “ainda não”"
                              : decision === null
                                ? "Responda “decida por mim” ou “quero escolher”"
                                : chat.busy
                                  ? "A IA está pensando…"
                                  : "Pedir mudança à IA…"
                  }
                />
                {chat.busy ? (
                  <button
                    type="button"
                    className={styles.send}
                    data-size="sm"
                    data-stop
                    onClick={chat.interrupt}
                    aria-label="Interromper a IA"
                  >
                    <Square size={13} fill="currentColor" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    className={styles.send}
                    data-size="sm"
                    data-active={
                      (hasText &&
                        !typing &&
                        (decision === null || askingName || canFollowUp)) ||
                      undefined
                    }
                    aria-label="Enviar resposta"
                  >
                    <ArrowUp size={16} />
                  </button>
                )}
              </form>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
