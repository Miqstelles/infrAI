"use client";

import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import {
  ArrowUp,
  FolderGit2,
  History,
  Lightbulb,
  LogOut,
  Paperclip,
  SlidersHorizontal,
  Sparkles,
  Square,
  SquarePen,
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
import { saveIdeaDraft } from "../../lib/idea-draft";
import { isKickoffMessage } from "../../lib/kickoff";
import { projectNameFromIdea } from "../../lib/project-name";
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

const MIN_IDEA_LENGTH = 10;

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
  const { data, error, reload } = useApiResource<{
    projects: ProjectSummary[];
  }>("/projects");
  const projects = data?.projects ?? (error ? [] : null);
  const latest = data?.projects[0];
  const [text, setText] = useState("");
  const [sentText, setSentText] = useState<string | null>(null);
  const [discovery, setDiscovery] = useState<Discovery | null>(null);
  const [hint, setHint] = useState("");
  const [salutation, setSalutation] = useState("Olá");
  /** The user's answer to "who picks the stack", once the AI was chosen. */
  const [decision, setDecision] = useState<string | null>(null);
  /** The "no code yet" answer, asked when the idea says the product exists. */
  const [codeAnswer, setCodeAnswer] = useState<string | null>(null);
  const { typing, type: typeReply, stop: stopTyping } = useTyping();
  const chat = useIdeaChat(reload);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const replyRef = useRef<HTMLInputElement>(null);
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

  useEffect(() => {
    setSalutation(greeting(new Date()));
  }, []);

  useEffect(() => {
    if (sentText === null) composerRef.current?.focus();
    else replyRef.current?.focus();
  }, [sentText, analyzing]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [
    decision,
    discovery,
    codeAnswer,
    typing,
    thinking?.step,
    thinking?.finishedAt,
    turns.length,
    chat.pending,
  ]);

  function reset() {
    chat.reset();
    stopTyping();
    setDiscovery(null);
    setCodeAnswer(null);
    setDecision(null);
    setSentText(null);
    setText("");
    setHint("");
  }

  function startIdea(mode: "ai" | "custom", reply?: string) {
    if (!ideaDescription || discovering) return;
    if (mode === "ai") {
      // The analysis runs right here in the conversation.
      setDecision(reply ?? "Pode decidir a stack por mim.");
      setText("");
      chat.start(ideaDescription);
      return;
    }
    saveIdeaDraft({ description: ideaDescription });
    router.push("/projetos/novo/ideia");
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
      if (askingCode && saysHasCode(value))
        router.push("/projetos/novo/codigo");
      else if (askingCode) answerNoCode(value);
      else if (/c[óo]digo|repo|github/i.test(value))
        router.push("/projetos/novo/codigo");
      else if (/decid|ia escolh|tanto faz/i.test(value)) startIdea("ai", value);
      else startIdea("custom");
      return;
    }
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
          {decision === null ? (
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
                  <Link href="/projetos/novo/codigo">
                    Importar repositório do GitHub
                  </Link>
                </span>
              ) : null}
            </>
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
      />
      <main className={styles.main}>
        <div className={styles.mobileBar}>
          <Link href="/" aria-label="infrAI, início">
            <CloudMark size={26} />
          </Link>
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            onClick={reset}
            aria-label="Nova recomendação"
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

        {sentText === null ? (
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
                  <Link href="/projetos/novo/codigo" className={styles.connect}>
                    <GitHubIcon size={15} />
                    Conectar repositório
                  </Link>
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

            <div className={styles.chips}>
              <Link href="/projetos/novo/codigo" className={styles.chip}>
                <FolderGit2
                  size={16}
                  className={styles.chipBrand}
                  aria-hidden="true"
                />
                Já tenho o código
              </Link>
              {latest ? (
                <Link
                  href={`/projetos/${latest.id}`}
                  className={`${styles.chip} ${styles.chipMuted}`}
                >
                  <History size={16} aria-hidden="true" />
                  Retomar {latest.name}
                </Link>
              ) : null}
            </div>
            <span className={styles.note}>
              Nada é provisionado sem a sua aprovação.
            </span>
          </div>
        ) : (
          <>
            <div className={styles.chatHeader}>
              <span>
                {chat.projectId && sentText
                  ? projectNameFromIdea(ideaDescription ?? sentText)
                  : "Nova recomendação"}
              </span>
            </div>
            <div className={styles.thread} aria-live="polite">
              <div className={styles.userRow}>
                <div className={styles.userBubble}>{sentText}</div>
              </div>
              {discovery ? (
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
                          onSelect={() => router.push("/projetos/novo/codigo")}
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
                        />
                      ) : null}
                    </div>
                  </div>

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
                        <span>Ajustando a proposta…</span>
                      </div>
                    </>
                  ) : null}
                </>
              ) : null}
              <div ref={endRef} />
            </div>
            <div className={styles.replyWrap}>
              {chat.error ? (
                <p className="notice notice-error" role="alert">
                  {chat.error}
                </p>
              ) : null}
              <form className={styles.reply} onSubmit={onSubmit}>
                <label htmlFor="home-reply" className="visually-hidden">
                  Sua resposta
                </label>
                <input
                  id="home-reply"
                  ref={replyRef}
                  value={text}
                  maxLength={4000}
                  onChange={(event) => setText(event.target.value)}
                  placeholder={
                    typing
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
                        (decision === null || canFollowUp)) ||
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
