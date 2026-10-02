"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Check,
  Circle,
  CircleCheck,
  Clock,
  Database,
  FileCode,
  Folder,
  GitBranch,
  Globe,
  Image as ImageIcon,
  KeyRound,
  Layers,
  LoaderCircle,
  Webhook,
  type LucideIcon,
} from "lucide-react";
import {
  apiRequest,
  errorMessage,
} from "../../infrastructure/agent/api-client";
import {
  ensureActiveSession,
  isAgentEnabled,
  latestSession,
  sendAgentMessage,
} from "../../infrastructure/agent/agent-client";
import {
  detectStack,
  fileRows,
  infraSignals,
  STACK_QUERIES,
  type FileRow,
} from "../../lib/code-signals";
import { formatInteger } from "../../lib/format";
import { codeKickoffMessage, isKickoffMessage } from "../../lib/kickoff";
import { useRequiredSession } from "../auth/auth-provider";
import { FlowHeader } from "../flow/flow-header";
import { FullScreenStatus } from "../ui/full-screen-status";
import { INSPECTION_ERRORS, isRunning, useInspection } from "./use-inspection";
import styles from "./code.module.css";

type FileList = { files: { path: string }[]; total: number };

const SIGNAL_ICONS: Record<string, LucideIcon> = {
  payments: Webhook,
  storage: ImageIcon,
  queue: Clock,
  cache: Layers,
  scheduledJobs: Clock,
  postgres: Database,
  authentication: KeyRound,
  firebase: Globe,
};

const PLACEHOLDER_ROWS = [
  { depth: 0, folder: true, width: 46 },
  { depth: 1, folder: false, width: 58 },
  { depth: 1, folder: true, width: 34 },
  { depth: 0, folder: true, width: 42 },
  { depth: 1, folder: false, width: 72 },
  { depth: 1, folder: false, width: 52 },
  { depth: 0, folder: true, width: 48 },
  { depth: 1, folder: false, width: 66 },
  { depth: 0, folder: false, width: 40 },
  { depth: 0, folder: false, width: 36 },
  { depth: 0, folder: false, width: 30 },
];

type AgentState = "idle" | "running" | "done" | "error";

export function IndexingScreen({ projectId }: { projectId: string }) {
  const session = useRequiredSession();
  if (!session) return <FullScreenStatus />;
  return <Indexing projectId={projectId} />;
}

function Indexing({ projectId }: { projectId: string }) {
  const router = useRouter();
  const { job, snapshot, error: pollError, reload } = useInspection(projectId);
  const [rows, setRows] = useState<FileRow[] | null>(null);
  const [stack, setStack] = useState<string[] | null>(null);
  const [agent, setAgent] = useState<AgentState>("idle");
  const [agentError, setAgentError] = useState("");
  const [actionError, setActionError] = useState("");
  const [retrying, setRetrying] = useState(false);
  const [consent, setConsent] = useState(false);
  const agentStarted = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const base = `/projects/${projectId}/terraform`;

  useEffect(() => () => abort.current?.abort(), []);

  // After indexing: list files and recognize the stack.
  useEffect(() => {
    if (job?.status !== "CONCLUIDA" || snapshot === undefined) return;
    const controller = new AbortController();
    const init = { signal: controller.signal };
    void (async () => {
      try {
        const [first, ...searches] = await Promise.all([
          apiRequest<FileList>(`${base}/inspections/${job.id}/files`, init),
          ...STACK_QUERIES.map((query) =>
            apiRequest<FileList>(
              `${base}/inspections/${job.id}/files?query=${encodeURIComponent(query)}`,
              init,
            ).catch(() => ({ files: [], total: 0 })),
          ),
        ]);
        if (controller.signal.aborted) return;
        setRows(fileRows(first.files.map((file) => file.path)));
        const paths = [first, ...searches].flatMap((list) =>
          list.files.map((file) => file.path),
        );
        setStack(detectStack(paths, snapshot?.report.signals));
      } catch {
        if (controller.signal.aborted) return;
        setRows([]);
        setStack(detectStack([], snapshot?.report.signals));
      }
    })();
    return () => controller.abort();
  }, [base, job?.id, job?.status, snapshot]);

  async function runAgent() {
    if (agent === "running") return;
    const controller = new AbortController();
    abort.current = controller;
    setAgent("running");
    setAgentError("");
    try {
      if (!(await isAgentEnabled(controller.signal)))
        throw new Error(
          "O consultor de IA está desligado nesta API. Ative AGENT_ENABLED e GLM_API_KEY para gerar a proposta.",
        );
      const existing = await latestSession(projectId, controller.signal);
      const answered = existing?.turns.some(
        (turn) =>
          turn.status === "COMPLETED" &&
          (isKickoffMessage(turn.userMessage) || existing.draft),
      );
      if (!answered) {
        const agentSession =
          existing?.status === "ACTIVE"
            ? existing
            : await ensureActiveSession(projectId, controller.signal);
        await sendAgentMessage(
          agentSession.id,
          codeKickoffMessage(),
          crypto.randomUUID(),
          controller.signal,
        );
      }
      setAgent("done");
    } catch (cause) {
      if (controller.signal.aborted) return;
      setAgent("error");
      setAgentError(
        errorMessage(
          cause,
          "Não foi possível montar a proposta. Tente de novo.",
        ),
      );
    }
  }

  useEffect(() => {
    if (stack && !agentStarted.current) {
      agentStarted.current = true;
      void runAgent();
    }
    // Starts once, when the stack is known; runAgent guards re-entry itself.
  }, [stack]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (agent !== "done") return;
    const timer = window.setTimeout(
      () => router.replace(`/projetos/${projectId}`),
      1600,
    );
    return () => window.clearTimeout(timer);
  }, [agent, projectId, router]);

  async function cancel() {
    abort.current?.abort();
    if (job && isRunning(job)) {
      await apiRequest(`${base}/inspections/${job.id}/cancel`, {
        method: "POST",
      }).catch(() => undefined);
    }
    router.push("/");
  }

  async function retryInspection() {
    setRetrying(true);
    setActionError("");
    try {
      await apiRequest(
        `${base}/inspect`,
        {
          method: "POST",
          body: JSON.stringify({ consentToAnalyzeCode: true }),
        },
        15000,
      );
      setRows(null);
      setStack(null);
      agentStarted.current = false;
      setAgent("idle");
      reload();
    } catch (cause) {
      setActionError(
        errorMessage(cause, "Não foi possível reiniciar a indexação."),
      );
    } finally {
      setRetrying(false);
    }
  }

  const status = job?.status;
  const done = status === "CONCLUIDA";
  const failed = status === "FALHOU";
  const total = job?.totalFiles ?? 0;
  const processed = job?.processedFiles ?? 0;
  const progress = done
    ? 100
    : total
      ? Math.min(99, Math.round((processed / total) * 100))
      : 0;
  const ratio = done ? 1 : total ? processed / total : 0;
  const signals = useMemo(
    () => infraSignals(snapshot?.report.signals),
    [snapshot],
  );

  const steps: Array<{ label: string; state: "done" | "current" | "pending" }> =
    [
      {
        label: "Clonar",
        state: total > 0 || done ? "done" : failed ? "pending" : "current",
      },
      {
        label: "Indexar arquivos",
        state: done ? "done" : total > 0 && !failed ? "current" : "pending",
      },
      {
        label: "Detectar stack",
        state: stack ? "done" : done ? "current" : "pending",
      },
      {
        label: "Propor infra",
        state:
          agent === "done"
            ? "done"
            : agent === "running"
              ? "current"
              : "pending",
      },
    ];

  if (job === undefined)
    return <FullScreenStatus label="Consultando a indexação…" />;

  const title = done
    ? "Indexação concluída"
    : failed
      ? "A indexação parou"
      : "Indexando a codebase";
  const subtitle = failed
    ? (INSPECTION_ERRORS[job?.errorCode ?? ""] ??
      "Não foi possível concluir a leitura. Confira a conexão com o GitHub e tente de novo.")
    : agent === "done"
      ? "Abrindo a proposta de infraestrutura…"
      : agent === "running"
        ? "Montando a proposta de infraestrutura…"
        : done
          ? "Reconhecendo a stack do projeto…"
          : "Ao terminar, seguimos direto para a proposta de infraestrutura.";

  return (
    <div className={styles.screen}>
      <FlowHeader
        brand="mark"
        exitLabel="Cancelar"
        onExit={() => void cancel()}
      >
        {job ? (
          <>
            <span className={styles.repoTitle}>{job.repository}</span>
            <span className={styles.branchChip}>
              <GitBranch size={13} aria-hidden="true" />
              {job.branch}
            </span>
          </>
        ) : (
          <span className={styles.headerTitle}>Indexação</span>
        )}
      </FlowHeader>

      {job === null ? (
        <div className={styles.pickScroll}>
          <div className={styles.pickInner}>
            <div className={styles.pickIntro}>
              <h1>Nenhuma indexação recente</h1>
              <p>
                A leitura anterior expirou ou ainda não foi feita. Indexe o
                repositório deste projeto para seguir para a proposta.
              </p>
            </div>
            <label className={`${styles.consent} ${styles.consentCard}`}>
              <span className="checkbox">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(event) => setConsent(event.target.checked)}
                />
                <span>
                  <Check size={12} strokeWidth={3} aria-hidden="true" />
                </span>
              </span>
              <span>
                Autorizo indexar o código e enviar trechos filtrados à IA
                (Z.ai/GLM) quando o consultor pedir. O código não é executado, e
                a filtragem pode não remover todos os segredos.
              </span>
            </label>
            {actionError ? (
              <p className="notice notice-error" role="alert">
                {actionError}{" "}
                <Link href="/projetos/novo/codigo">
                  Importar outro repositório
                </Link>
              </p>
            ) : null}
            <div className={styles.inlineActions}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!consent || retrying}
                onClick={() => void retryInspection()}
              >
                {retrying ? (
                  <LoaderCircle size={16} className="spin" aria-hidden="true" />
                ) : null}
                Indexar repositório
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className={styles.indexLayout}>
          <section className={styles.tree} aria-label="Arquivos">
            <div className={styles.treeHead}>
              <span>Arquivos</span>
              <span className="mono">
                {total
                  ? `${formatInteger(processed)} / ${formatInteger(total)}`
                  : "preparando…"}
              </span>
            </div>
            <div className={styles.treeBody}>
              {rows
                ? rows.map((row) => (
                    <span
                      key={row.key}
                      className={styles.fileRow}
                      data-state="done"
                      style={{ paddingLeft: 8 + row.depth * 24 }}
                    >
                      {row.folder ? (
                        <Folder size={14} aria-hidden="true" />
                      ) : (
                        <FileCode size={14} aria-hidden="true" />
                      )}
                      <span className={styles.fileName}>{row.name}</span>
                      <Check
                        size={14}
                        className={styles.fileStatus}
                        aria-hidden="true"
                      />
                    </span>
                  ))
                : PLACEHOLDER_ROWS.map((row, index) => {
                    const start = index / PLACEHOLDER_ROWS.length;
                    const end = (index + 1) / PLACEHOLDER_ROWS.length;
                    const state =
                      ratio >= end || done
                        ? "done"
                        : ratio >= start && !failed
                          ? "current"
                          : "pending";
                    return (
                      <span
                        key={index}
                        className={styles.fileRow}
                        data-state={state}
                        style={{ paddingLeft: 8 + row.depth * 24 }}
                        aria-hidden="true"
                      >
                        {row.folder ? (
                          <Folder size={14} />
                        ) : (
                          <FileCode size={14} />
                        )}
                        <span
                          className={styles.fileBar}
                          style={{ width: `${row.width}%` }}
                        />
                        {state === "done" ? (
                          <Check size={14} className={styles.fileStatus} />
                        ) : state === "current" ? (
                          <LoaderCircle
                            size={14}
                            className={`spin ${styles.fileStatusOn}`}
                          />
                        ) : null}
                      </span>
                    );
                  })}
              {rows && snapshot?.report.coverage ? (
                <span className={styles.treeMore}>
                  {formatInteger(snapshot.report.coverage.indexedFiles)}{" "}
                  arquivos indexados de{" "}
                  {formatInteger(snapshot.report.coverage.treeFiles)} no
                  repositório
                </span>
              ) : null}
            </div>
          </section>

          <div className={styles.indexMain}>
            <section className={styles.progressCard} aria-live="polite">
              <div className={styles.progressHead}>
                <div>
                  <h1>{title}</h1>
                  <p>{subtitle}</p>
                </div>
                <span className={styles.percent}>{progress}%</span>
              </div>
              <div
                className={styles.bar}
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress}
                aria-label="Progresso da indexação"
              >
                <span
                  style={{ width: `${progress}%` }}
                  data-failed={failed || undefined}
                />
              </div>
              <ul className={styles.indexSteps}>
                {steps.map((step) => {
                  const Icon =
                    step.state === "done"
                      ? CircleCheck
                      : step.state === "current"
                        ? LoaderCircle
                        : Circle;
                  return (
                    <li key={step.label} data-state={step.state}>
                      <Icon
                        size={18}
                        className={
                          step.state === "current" ? "spin" : undefined
                        }
                        aria-hidden="true"
                      />
                      {step.label}
                    </li>
                  );
                })}
              </ul>
              {snapshot?.report.hasExistingTerraform ? (
                <p className="notice notice-warn">
                  Este repositório já tem arquivos Terraform. A proposta será
                  gerada, mas a versão atual não altera a infraestrutura
                  existente automaticamente.
                </p>
              ) : null}
              {pollError ? (
                <p className="notice notice-warn" role="status">
                  {pollError} Tentando de novo em instantes.
                </p>
              ) : null}
              {failed ? (
                <div className={styles.inlineActions}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={retrying}
                    onClick={() => void retryInspection()}
                  >
                    {retrying ? (
                      <LoaderCircle size={16} className="spin" />
                    ) : null}
                    Indexar de novo
                  </button>
                  <span className={styles.inlineNote}>
                    Usa a mesma autorização de leitura que você deu ao importar.
                  </span>
                </div>
              ) : null}
              {actionError ? (
                <p className="notice notice-error" role="alert">
                  {actionError}
                </p>
              ) : null}
            </section>

            <div className={styles.cards}>
              <section className={styles.infoCard}>
                <h2>Stack detectada</h2>
                {stack ? (
                  stack.length ? (
                    <div className={styles.tags}>
                      {stack.map((item) => (
                        <span key={item} className={styles.tag}>
                          {item}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className={styles.muted}>
                      Não reconhecemos frameworks conhecidos. A IA vai ler os
                      arquivos para entender o projeto.
                    </p>
                  )
                ) : (
                  <p className={styles.muted}>
                    Lendo package.json e arquivos de configuração…
                  </p>
                )}
              </section>
              <section className={styles.infoCard}>
                <h2>Sinais para a infra</h2>
                {stack ? (
                  signals.length ? (
                    <ul className={styles.signals}>
                      {signals.map((signal) => {
                        const Icon = SIGNAL_ICONS[signal.key] ?? Layers;
                        return (
                          <li key={signal.key}>
                            <Icon size={16} aria-hidden="true" />
                            <span>
                              {signal.title}
                              {signal.where ? (
                                <>
                                  {" "}
                                  em{" "}
                                  <span className="mono">{signal.where}</span>
                                </>
                              ) : null}
                              : {signal.consequence}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className={styles.muted}>
                      Nenhum sinal claro de filas, uploads ou pagamentos. A
                      proposta parte de uma aplicação web com banco de dados.
                    </p>
                  )
                ) : (
                  <p className={styles.muted}>
                    Procurando dependências externas, filas e uploads…
                  </p>
                )}
              </section>
            </div>

            {agent === "error" ? (
              <div className={styles.agentError}>
                <p className="notice notice-error" role="alert">
                  {agentError}
                </p>
                <div className={styles.inlineActions}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void runAgent()}
                  >
                    Tentar de novo
                  </button>
                  <Link
                    href={`/projetos/${projectId}`}
                    className="btn btn-secondary"
                  >
                    Abrir o projeto
                  </Link>
                </div>
              </div>
            ) : null}

            {agent === "done" ? (
              <div className={styles.doneRow}>
                <Link
                  href={`/projetos/${projectId}`}
                  className={`btn btn-primary ${styles.doneButton}`}
                >
                  Ver proposta de infra
                  <ArrowRight size={16} aria-hidden="true" />
                </Link>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
