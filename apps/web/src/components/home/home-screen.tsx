"use client";

import {
  useEffect,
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
  LogOut,
  Paperclip,
  SlidersHorizontal,
  Sparkles,
  SquarePen,
} from "lucide-react";
import type { ProjectSummary } from "../../infrastructure/agent/api-client";
import { useApiResource } from "../../infrastructure/agent/use-api-resource";
import { saveIdeaDraft } from "../../lib/idea-draft";
import { firstName, signOut, useRequiredSession } from "../auth/auth-provider";
import { CloudMark } from "../brand/logo";
import { GitHubIcon } from "../brand/github-icon";
import { ChoiceCard } from "../ui/choice-card";
import { FullScreenStatus } from "../ui/full-screen-status";
import { ThemeToggle } from "../ui/theme-toggle";
import { Sidebar } from "./sidebar";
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
  const [hint, setHint] = useState("");
  const [salutation, setSalutation] = useState("Olá");
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const replyRef = useRef<HTMLInputElement>(null);
  const name = firstName(session.user);
  const hasText = text.trim().length > 0;

  useEffect(() => {
    setSalutation(greeting(new Date()));
  }, []);

  useEffect(() => {
    if (sentText === null) composerRef.current?.focus();
    else replyRef.current?.focus();
  }, [sentText]);

  function reset() {
    setSentText(null);
    setText("");
    setHint("");
  }

  function startIdea(mode: "ai" | "custom") {
    if (!sentText) return;
    saveIdeaDraft({ description: sentText });
    router.push(
      mode === "ai" ? "/projetos/novo/ideia?modo=ia" : "/projetos/novo/ideia",
    );
  }

  function send() {
    const value = text.trim();
    if (!value) return;
    if (sentText !== null) {
      if (/c[óo]digo|repo|github/i.test(value))
        router.push("/projetos/novo/codigo");
      else if (/decid|ia escolh|tanto faz/i.test(value)) startIdea("ai");
      else startIdea("custom");
      return;
    }
    if (value.length < MIN_IDEA_LENGTH) {
      setHint("Conte um pouco mais: o que o produto faz e para quem.");
      return;
    }
    setHint("");
    setSentText(value);
    setText("");
  }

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
              <span>Nova recomendação</span>
            </div>
            <div className={styles.thread} aria-live="polite">
              <div className={styles.userRow}>
                <div className={styles.userBubble}>{sentText}</div>
              </div>
              <div className={styles.aiRow}>
                <CloudMark size={30} />
                <div className={styles.aiBody}>
                  <p>
                    Boa ideia. Quer que eu escolha a stack ou prefere definir
                    você mesmo?
                  </p>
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
                  <span className={styles.alternative}>
                    Já tem código?{" "}
                    <Link href="/projetos/novo/codigo">
                      Importar repositório do GitHub
                    </Link>
                  </span>
                </div>
              </div>
            </div>
            <div className={styles.replyWrap}>
              <form className={styles.reply} onSubmit={onSubmit}>
                <label htmlFor="home-reply" className="visually-hidden">
                  Sua resposta
                </label>
                <input
                  id="home-reply"
                  ref={replyRef}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  placeholder="Responda “decida por mim” ou “quero escolher”"
                />
                <button
                  type="submit"
                  className={styles.send}
                  data-size="sm"
                  data-active={hasText || undefined}
                  aria-label="Enviar resposta"
                >
                  <ArrowUp size={16} />
                </button>
              </form>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
