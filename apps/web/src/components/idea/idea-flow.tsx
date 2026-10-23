"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  CircleCheck,
  Circle,
  Cpu,
  Database,
  KeyRound,
  Layers,
  LoaderCircle,
  Monitor,
  Server,
  SlidersHorizontal,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { errorMessage } from "../../infrastructure/agent/api-client";
import {
  AI_STACK_LINE,
  analyzeIdea,
  assertAgentEnabled,
  createIdeaProject,
} from "../../infrastructure/agent/idea-project";
import {
  AI_DECIDES,
  clearIdeaDraft,
  readIdeaDraft,
  saveIdeaDraft,
  type IdeaDraft,
  type StackChoice,
  type StackLayer,
} from "../../lib/idea-draft";
import { useRequiredSession } from "../auth/auth-provider";
import {
  PROJECT_NAME_MAX_LENGTH,
  PROJECT_NAME_QUESTION,
  requireProjectName,
} from "../../lib/project-name";
import { CloudMark } from "../brand/logo";
import { FlowHeader } from "../flow/flow-header";
import { Stepper } from "../flow/stepper";
import { ChoiceCard } from "../ui/choice-card";
import { FullScreenStatus } from "../ui/full-screen-status";
import styles from "./idea.module.css";

type Layer = {
  id: StackLayer;
  label: string;
  icon: LucideIcon;
  options: string[];
};

const LAYERS: Layer[] = [
  {
    id: "frontend",
    label: "Frontend",
    icon: Monitor,
    options: [
      "Next.js",
      "TanStack Router",
      "React Router",
      "Nuxt",
      "SvelteKit",
    ],
  },
  {
    id: "backend",
    label: "Backend",
    icon: Server,
    options: ["Hono", "Express", "Fastify", "Elysia", "API do Next"],
  },
  {
    id: "runtime",
    label: "Runtime",
    icon: Cpu,
    options: ["Node.js", "Bun", "Workers"],
  },
  {
    id: "db",
    label: "Banco de dados",
    icon: Database,
    options: ["PostgreSQL", "MySQL", "SQLite", "MongoDB"],
  },
  { id: "orm", label: "ORM", icon: Layers, options: ["Drizzle", "Prisma"] },
  {
    id: "auth",
    label: "Autenticação",
    icon: KeyRound,
    options: ["Better Auth", "Nenhuma"],
  },
];

const DEFAULT_STACK: StackChoice = {
  frontend: "Next.js",
  backend: "Hono",
  runtime: "Node.js",
  db: "PostgreSQL",
  orm: AI_DECIDES,
  auth: "Better Auth",
};

const STEPS = ["Ideia", "Stack", "Análise", "Aprovação"] as const;

type Mode = "ai" | "custom";
type Phase = "stack" | "analysis";

function stackLine(mode: Mode, stack: StackChoice): string {
  if (mode === "ai") return AI_STACK_LINE;
  return LAYERS.map(
    (layer) =>
      `${layer.label}: ${stack[layer.id] === AI_DECIDES ? "IA decide" : stack[layer.id]}`,
  ).join("; ");
}

export function IdeaFlow({ startWithAi }: { startWithAi: boolean }) {
  const session = useRequiredSession();
  const router = useRouter();
  const [draft, setDraft] = useState<IdeaDraft | null | undefined>(undefined);

  useEffect(() => {
    const stored = readIdeaDraft();
    if (!stored) {
      router.replace("/");
      return;
    }
    if (stored.projectId && !startWithAi) {
      // The analysis already created this project; continue where it is.
      router.replace(`/projetos/${stored.projectId}`);
      return;
    }
    setDraft(stored);
  }, [router, startWithAi]);

  if (!session || !draft) return <FullScreenStatus />;
  return <Flow draft={draft} startWithAi={startWithAi} />;
}

function Flow({
  draft,
  startWithAi,
}: {
  draft: IdeaDraft;
  startWithAi: boolean;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(startWithAi ? "ai" : "custom");
  const [stack, setStack] = useState<StackChoice>(DEFAULT_STACK);
  const [phase, setPhase] = useState<Phase>(
    startWithAi && draft.projectId ? "analysis" : "stack",
  );
  const [projectName, setProjectName] = useState(draft.projectName ?? "");
  const [step, setStep] = useState(0);
  const [error, setError] = useState("");
  const abort = useRef<AbortController | null>(null);
  const timers = useRef<number[]>([]);
  const projectId = useRef(draft.projectId ?? null);

  const clearTimers = useCallback(() => {
    timers.current.forEach((timer) => window.clearTimeout(timer));
    timers.current = [];
  }, []);

  useEffect(
    () => () => {
      abort.current?.abort();
      clearTimers();
    },
    [clearTimers],
  );

  const runAnalysis = useCallback(
    async (analysisMode: Mode, analysisStack: StackChoice) => {
      // The latest run wins: a new run cancels the previous one, which also
      // covers the development double mount of React Strict Mode.
      abort.current?.abort();
      clearTimers();
      const controller = new AbortController();
      abort.current = controller;
      setError("");
      setStep(0);
      try {
        const name = projectId.current
          ? projectName
          : requireProjectName(projectName);
        setPhase("analysis");
        await assertAgentEnabled(controller.signal);
        const line = stackLine(analysisMode, analysisStack);
        if (!projectId.current) {
          projectId.current = await createIdeaProject(
            draft.description,
            line,
            name,
            controller.signal,
          );
          saveIdeaDraft({
            ...draft,
            projectName: name,
            projectId: projectId.current,
          });
        }
        controller.signal.throwIfAborted();
        setStep(1);
        timers.current.push(window.setTimeout(() => setStep(2), 8000));
        timers.current.push(window.setTimeout(() => setStep(3), 20000));
        await analyzeIdea(projectId.current, line, controller.signal);
        if (abort.current !== controller) return;
        clearTimers();
        setStep(4);
        clearIdeaDraft();
        const id = projectId.current;
        timers.current.push(
          window.setTimeout(() => router.replace(`/projetos/${id}`), 700),
        );
      } catch (cause) {
        if (controller.signal.aborted || abort.current !== controller) return;
        clearTimers();
        setError(
          errorMessage(
            cause,
            "Não foi possível concluir a análise. Tente de novo.",
          ),
        );
      }
    },
    [clearTimers, draft, projectName, router],
  );

  useEffect(() => {
    if (!startWithAi || !draft.projectId) return;
    void runAnalysis("ai", DEFAULT_STACK);
    return () => abort.current?.abort();
    // Starts once per mount; later runs come from explicit user actions.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function exit() {
    abort.current?.abort();
    router.push("/");
  }

  const aiLayers = LAYERS.filter((layer) => stack[layer.id] === AI_DECIDES);
  const analysisLabels = [
    "Lendo a descrição do produto",
    mode === "ai" || aiLayers.length
      ? "Definindo as camadas marcadas como “IA decide”"
      : "Validando a stack escolhida",
    "Dimensionando recursos para o público estimado",
    "Montando a arquitetura e o diagrama",
  ];

  return (
    <div className={styles.screen}>
      <FlowHeader exitLabel="Sair" exitIcon onExit={exit}>
        <Stepper steps={STEPS} current={phase === "stack" ? 1 : 2} />
      </FlowHeader>

      {phase === "stack" ? (
        <>
          <div className={styles.scroll}>
            <div className={styles.intro}>
              <h1>Como definir a stack?</h1>
              <p>{draft.description}</p>
              {!projectId.current ? (
                <>
                  <label htmlFor="idea-project-name">
                    {PROJECT_NAME_QUESTION}
                  </label>
                  <input
                    id="idea-project-name"
                    className="field-input"
                    value={projectName}
                    onChange={(event) => setProjectName(event.target.value)}
                    maxLength={PROJECT_NAME_MAX_LENGTH}
                    placeholder="Nome do projeto"
                    required
                  />
                </>
              ) : null}
              {error ? (
                <p className="notice notice-error" role="alert">
                  {error}
                </p>
              ) : null}
            </div>
            <div
              className={styles.modes}
              role="radiogroup"
              aria-label="Como definir a stack"
            >
              <ChoiceCard
                icon={Sparkles}
                title="Deixar a IA decidir"
                description="Escolho tudo com base na descrição e explico cada escolha na proposta."
                selected={mode === "ai"}
                onSelect={() => setMode("ai")}
              />
              <ChoiceCard
                icon={SlidersHorizontal}
                title="Escolher minha stack"
                description="Você define cada camada. Pode deixar alguma para a IA."
                selected={mode === "custom"}
                onSelect={() => setMode("custom")}
              />
            </div>

            {mode === "custom" ? (
              <div className={styles.layers}>
                {LAYERS.map((layer) => {
                  const Icon = layer.icon;
                  const value = stack[layer.id];
                  return (
                    <fieldset key={layer.id} className={styles.layer}>
                      <legend className="visually-hidden">{layer.label}</legend>
                      <div className={styles.layerHead}>
                        <span className={styles.layerTitle}>
                          <Icon size={14} aria-hidden="true" />
                          {layer.label}
                        </span>
                        <span className={styles.layerValue}>
                          {value === AI_DECIDES ? "IA decide" : value}
                        </span>
                      </div>
                      <div className={styles.options}>
                        {[...layer.options, AI_DECIDES].map((option) => {
                          const isAi = option === AI_DECIDES;
                          const selected = value === option;
                          return (
                            <button
                              key={option}
                              type="button"
                              className={styles.option}
                              data-selected={selected || undefined}
                              data-ai={isAi || undefined}
                              aria-pressed={selected}
                              onClick={() =>
                                setStack((current) => ({
                                  ...current,
                                  [layer.id]: option,
                                }))
                              }
                            >
                              {isAi ? (
                                <Sparkles size={12} aria-hidden="true" />
                              ) : null}
                              {isAi ? "IA decide" : option}
                            </button>
                          );
                        })}
                      </div>
                    </fieldset>
                  );
                })}
              </div>
            ) : (
              <div className={styles.aiCard}>
                <span className={styles.aiCardTitle}>
                  <Sparkles size={16} aria-hidden="true" />A IA vai definir
                  todas as camadas
                </span>
                <p>
                  Frontend, backend, runtime, banco de dados, ORM e autenticação
                  serão escolhidos a partir da descrição. As escolhas aparecem
                  na proposta e podem ser alteradas antes da aprovação.
                </p>
              </div>
            )}
          </div>
          <footer className={styles.footer}>
            <div className={styles.footerInner}>
              <button type="button" className="btn btn-ghost" onClick={exit}>
                <ArrowLeft size={16} aria-hidden="true" />
                Voltar
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!projectId.current && !projectName.trim()}
                onClick={() => void runAnalysis(mode, stack)}
              >
                Continuar para análise
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            </div>
          </footer>
        </>
      ) : (
        <div className={styles.analysisWrap}>
          <section className={styles.analysis} aria-live="polite">
            <div className={styles.analysisHead}>
              <CloudMark size={44} />
              <div>
                <h1>{error ? "A análise parou" : "Analisando seu projeto"}</h1>
                <p>
                  {error
                    ? "Nada foi perdido. Você pode tentar de novo."
                    : "Costuma levar menos de um minuto."}
                </p>
              </div>
            </div>
            <div
              className={styles.track}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={4}
              aria-valuenow={step}
              aria-label="Progresso da análise"
            >
              <span style={{ width: `${(step / 4) * 100}%` }} />
            </div>
            <ul className={styles.analysisSteps}>
              {analysisLabels.map((label, index) => {
                const state =
                  index < step
                    ? "done"
                    : index === step && !error
                      ? "current"
                      : "pending";
                const Icon =
                  state === "done"
                    ? CircleCheck
                    : state === "current"
                      ? LoaderCircle
                      : Circle;
                return (
                  <li key={label} data-state={state}>
                    <Icon
                      size={18}
                      className={state === "current" ? "spin" : undefined}
                      aria-hidden="true"
                    />
                    {label}
                  </li>
                );
              })}
            </ul>
            {error ? (
              <div className={styles.analysisError}>
                <p className="notice notice-error" role="alert">
                  {error}
                </p>
                <div className={styles.analysisActions}>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => {
                      setError("");
                      setPhase("stack");
                    }}
                  >
                    <ArrowLeft size={16} aria-hidden="true" />
                    Voltar para a stack
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void runAnalysis(mode, stack)}
                  >
                    Tentar de novo
                  </button>
                </div>
              </div>
            ) : null}
            <div className={styles.summary}>
              {LAYERS.map((layer) => {
                const value = mode === "ai" ? AI_DECIDES : stack[layer.id];
                return value === AI_DECIDES ? (
                  <span key={layer.id} className={styles.tag} data-ai>
                    <Sparkles size={12} aria-hidden="true" />
                    {layer.label}
                  </span>
                ) : (
                  <span key={layer.id} className={styles.tag}>
                    {value}
                  </span>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
