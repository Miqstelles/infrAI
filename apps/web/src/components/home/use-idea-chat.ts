"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  errorMessage,
  type AgentSession,
} from "../../infrastructure/agent/api-client";
import {
  createSession,
  getSession,
  sendWhenFree,
} from "../../infrastructure/agent/agent-client";
import {
  AI_STACK_LINE,
  analyzeIdea,
  assertAgentEnabled,
  createIdeaProject,
} from "../../infrastructure/agent/idea-project";
import { isKickoffMessage } from "../../lib/kickoff";

export type Thinking = {
  startedAt: number;
  finishedAt: number | null;
  /** Estimated progress, 0 to 4; the API answers only when the turn ends. */
  step: number;
  error: string;
  awaitingAnswer?: boolean;
};

/**
 * Runs the first analysis of an idea and the follow-up requests inside the
 * home chat, so the user never leaves the conversation to see the answer.
 */
export function useIdeaChat(onProjectCreated: () => void) {
  const [projectId, setProjectId] = useState<string | null>(null);
  const [session, setSession] = useState<AgentSession | null>(null);
  const [thinking, setThinking] = useState<Thinking | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const abort = useRef<AbortController | null>(null);
  /** Bumped by every run and reset, so late responses can tell they are stale. */
  const generation = useRef(0);
  const timers = useRef<number[]>([]);
  const idea = useRef("");
  const name = useRef("");
  const stack = useRef(AI_STACK_LINE);
  const project = useRef<string | null>(null);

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

  const analyze = useCallback(async () => {
    abort.current?.abort();
    clearTimers();
    generation.current += 1;
    const controller = new AbortController();
    abort.current = controller;
    const step = (value: number) =>
      setThinking((current) => current && { ...current, step: value });
    setError("");
    setThinking({
      startedAt: Date.now(),
      finishedAt: null,
      step: 0,
      error: "",
    });
    let created = false;
    try {
      await assertAgentEnabled(controller.signal);
      if (!project.current) {
        project.current = await createIdeaProject(
          idea.current,
          stack.current,
          name.current,
          controller.signal,
        );
        setProjectId(project.current);
        created = true;
      }
      controller.signal.throwIfAborted();
      step(1);
      timers.current.push(window.setTimeout(() => step(2), 8000));
      timers.current.push(window.setTimeout(() => step(3), 20000));
      const next = await analyzeIdea(
        project.current,
        stack.current,
        controller.signal,
      );
      if (abort.current !== controller) return;
      clearTimers();
      setSession(next);
      // A failed turn still has an answer: the API's own explanation.
      const kickoff = next.turns.findLast((turn) =>
        isKickoffMessage(turn.userMessage),
      );
      const failure =
        kickoff?.status === "COMPLETED"
          ? ""
          : kickoff?.answer ||
            "Não foi possível concluir a análise. Tente de novo.";
      const awaitingAnswer =
        kickoff?.calls.some((call) => call.name === "perguntar_ao_usuario") ??
        false;
      setThinking(
        (current) =>
          current && {
            ...current,
            finishedAt: Date.now(),
            awaitingAnswer,
            ...(failure
              ? { error: failure }
              : { step: awaitingAnswer ? 1 : 4 }),
          },
      );
    } catch (cause) {
      // A newer run or a new conversation replaced this one.
      if (abort.current !== controller) return;
      clearTimers();
      const message = controller.signal.aborted
        ? "Análise interrompida. Nenhuma proposta foi confirmada."
        : errorMessage(
            cause,
            "Não foi possível concluir a análise. Tente de novo.",
          );
      setThinking(
        (current) =>
          current && { ...current, finishedAt: Date.now(), error: message },
      );
    } finally {
      if (abort.current === controller) abort.current = null;
      // Listed only now: opening the project mid-analysis would cancel it.
      if (created) onProjectCreated();
    }
  }, [clearTimers, onProjectCreated]);

  const start = useCallback(
    (description: string, projectName: string, stackLine = AI_STACK_LINE) => {
      idea.current = description;
      name.current = projectName;
      stack.current = stackLine;
      void analyze();
    },
    [analyze],
  );

  /** Resolves false when the message did not reach the consultant. */
  const send = useCallback(
    async (raw: string): Promise<boolean> => {
      const message = raw.trim();
      if (!message || !project.current || abort.current) return false;
      const controller = new AbortController();
      abort.current = controller;
      const run = ++generation.current;
      setPending(message);
      setError("");
      let current = session?.status === "ACTIVE" ? session : null;
      try {
        if (!current) {
          current = await createSession(project.current, controller.signal);
          setSession(current);
        }
        const next = await sendWhenFree(current, message, controller.signal);
        if (abort.current === controller) setSession(next);
        return true;
      } catch (cause) {
        if (abort.current !== controller) return true;
        setError(
          controller.signal.aborted
            ? "Pedido interrompido. Nenhuma proposta foi confirmada."
            : errorMessage(cause, "Não foi possível enviar. Tente de novo."),
        );
        if (current)
          void getSession(current.id)
            .then((fresh) => {
              // A retry or a new conversation may have started meanwhile.
              if (generation.current === run) setSession(fresh);
            })
            .catch(() => undefined);
        return false;
      } finally {
        if (abort.current === controller) {
          abort.current = null;
          setPending(null);
        }
      }
    },
    [session],
  );

  const interrupt = useCallback(() => abort.current?.abort(), []);

  const reset = useCallback(() => {
    const running = abort.current;
    abort.current = null;
    running?.abort();
    clearTimers();
    generation.current += 1;
    idea.current = "";
    name.current = "";
    project.current = null;
    setProjectId(null);
    setSession(null);
    setThinking(null);
    setPending(null);
    setError("");
  }, [clearTimers]);

  const analyzing = !!thinking && thinking.finishedAt === null;
  return {
    projectId,
    session,
    thinking,
    pending,
    error,
    busy: analyzing || pending !== null,
    start,
    retry: analyze,
    send,
    interrupt,
    reset,
  };
}
