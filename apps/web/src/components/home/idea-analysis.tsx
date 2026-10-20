"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ChevronDown,
  Circle,
  CircleAlert,
  CircleCheck,
  LoaderCircle,
  Sparkles,
} from "lucide-react";
import type { AgentSession } from "../../infrastructure/agent/api-client";
import { formatUsd } from "../../lib/format";
import type { Proposal } from "../../lib/proposal";
import type { Thinking } from "./use-idea-chat";
import styles from "./analysis.module.css";

const STEPS = [
  "Lendo a descrição do produto",
  "Escolhendo a stack de cada camada",
  "Dimensionando recursos para o público estimado",
  "Calculando custo e montando o diagrama",
];

const TOOL_LABELS: Record<string, string> = {
  consultar_projeto: "Leu o contexto do projeto",
  buscar_catalogo: "Consultou o catálogo de preços da AWS",
  buscar_codigo: "Leu trechos do código",
  propor_plano: "Montou a proposta com custo",
  propor_arquitetura_sem_custo: "Montou a proposta sem custo",
};

type Call = AgentSession["turns"][number]["calls"][number];

function toolLines(calls: Call[]): string[] {
  const lines: Array<{ label: string; count: number }> = [];
  for (const call of calls) {
    const label = TOOL_LABELS[call.name] ?? call.name;
    const last = lines[lines.length - 1];
    if (last?.label === label) last.count += 1;
    else lines.push({ label, count: 1 });
  }
  return lines.map(({ label, count }) =>
    count > 1 ? `${label} (${count}×)` : label,
  );
}

function seconds(from: number, to: number): number {
  return Math.max(1, Math.round((to - from) / 1000));
}

/** Collapsible reasoning trail, like the "thinking" block of a chat model. */
export function ThinkingBlock({
  thinking,
  calls,
}: {
  thinking: Thinking;
  calls: Call[];
}) {
  const running = thinking.finishedAt === null;
  const failed = !!thinking.error;
  const [open, setOpen] = useState(true);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!running) {
      setOpen(failed);
      return;
    }
    setOpen(true);
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running, failed]);

  const elapsed = seconds(thinking.startedAt, thinking.finishedAt ?? now);
  const label = running
    ? "Pensando"
    : failed
      ? "A análise parou"
      : `Pensou por ${elapsed}s`;
  const tools = toolLines(calls);
  const HeadIcon = running ? LoaderCircle : failed ? CircleAlert : Sparkles;

  return (
    <div
      className={styles.thinking}
      data-state={running ? "running" : failed ? "failed" : "done"}
    >
      <button
        type="button"
        className={styles.thinkingHead}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <HeadIcon
          size={15}
          className={running ? "spin" : undefined}
          aria-hidden="true"
        />
        <span>
          {label}
          {/* Kept out of the live thread, or readers announce every tick. */}
          {running ? <span aria-hidden="true"> · {elapsed}s</span> : null}
        </span>
        <ChevronDown
          size={15}
          className={styles.chevron}
          data-open={open || undefined}
          aria-hidden="true"
        />
      </button>
      {open ? (
        <div className={styles.thinkingBody}>
          <ul className={styles.steps}>
            {STEPS.map((step, index) => {
              const state =
                index < thinking.step
                  ? "done"
                  : index === thinking.step && running
                    ? "current"
                    : "pending";
              const Icon =
                state === "done"
                  ? CircleCheck
                  : state === "current"
                    ? LoaderCircle
                    : Circle;
              return (
                <li key={step} data-state={state}>
                  <Icon
                    size={14}
                    className={state === "current" ? "spin" : undefined}
                    aria-hidden="true"
                  />
                  {step}
                </li>
              );
            })}
          </ul>
          {!running && tools.length ? (
            <ul className={styles.tools} aria-label="Ferramentas usadas">
              {tools.map((tool, index) => (
                <li key={index}>{tool}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Summary of the draft that leads to the full review and approval. */
export function ProposalCard({
  proposal,
  projectId,
  onReview,
}: {
  proposal: Proposal;
  projectId: string;
  onReview?: ((projectId: string) => void) | undefined;
}) {
  return (
    <div className={styles.card}>
      <div className={styles.cardHead}>
        <span className={styles.cardTitle}>Proposta de infraestrutura</span>
        <span className="status-pill status-warn">Aguardando aprovação</span>
      </div>
      <div className={styles.cardFacts}>
        <span className={styles.cardTotal}>
          {proposal.total !== null ? formatUsd(proposal.total) : "Não estimado"}
          {proposal.total !== null ? <small>/mês</small> : null}
        </span>
        <span className={styles.cardMeta}>
          {proposal.items.length} recursos
          {proposal.region ? ` · ${proposal.region}` : ""}
        </span>
      </div>
      {proposal.stack.length ? (
        <div className={styles.cardStack}>
          {proposal.stack.map((item) => (
            <span key={item} className={styles.stackTag}>
              {item}
            </span>
          ))}
        </div>
      ) : null}
      <div className={styles.cardFoot}>
        {onReview ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onReview(projectId)}
          >
            Revisar proposta <ArrowRight size={16} aria-hidden="true" />
          </button>
        ) : (
          <Link href={`/?projeto=${projectId}`} className="btn btn-primary">
            Revisar proposta <ArrowRight size={16} aria-hidden="true" />
          </Link>
        )}
        <span>Nada é provisionado sem a sua aprovação.</span>
      </div>
    </div>
  );
}
