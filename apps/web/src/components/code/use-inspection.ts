"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  apiRequest,
  errorMessage,
} from "../../infrastructure/agent/api-client";

export type InspectionJob = {
  id: string;
  status: "PENDENTE" | "PROCESSANDO" | "CONCLUIDA" | "FALHOU";
  repository: string;
  branch: string;
  commitSha: string | null;
  totalFiles: number;
  processedFiles: number;
  errorCode: string | null;
  attempts: number;
};

export type InspectionReport = {
  repository?: string;
  branch?: string;
  commitSha?: string;
  hasExistingTerraform?: boolean;
  warnings?: string[];
  modules?: Array<[string, number]>;
  signals?: Record<string, { count: number; paths: string[] }>;
  coverage?: {
    treeFiles: number;
    eligibleFiles: number;
    indexedFiles: number;
    excludedFiles: number;
    deferredFiles: number;
    unreadableFiles: number;
    completeEligible: boolean;
  };
};

export type InspectionSnapshot = { id: string; report: InspectionReport };

export const INSPECTION_ERRORS: Record<string, string> = {
  CANCELLED: "A indexação foi cancelada.",
  CONNECTION_CHANGED:
    "A conexão com o repositório mudou ou o projeto foi excluído. Conecte o repositório de novo.",
  TREE_TOO_LARGE:
    "O repositório tem mais de 20 mil entradas ou o GitHub truncou a árvore. A base não foi indexada.",
  NO_ELIGIBLE_FILES: "Não encontramos arquivos de texto compatíveis para ler.",
  RETRY_EXHAUSTED:
    "Não foi possível concluir depois das tentativas automáticas. Inicie outra indexação.",
  GITHUB_403:
    "O GitHub limitou o acesso. Confira as permissões e os limites da instalação do App.",
  GITHUB_404:
    "Repositório ou commit indisponível. Confira o acesso do GitHub App ao repositório.",
};

export function isRunning(job: InspectionJob | null): boolean {
  return job?.status === "PENDENTE" || job?.status === "PROCESSANDO";
}

/** Polls the latest inspection of a project while it runs. */
export function useInspection(projectId: string, enabled = true) {
  const base = `/projects/${projectId}/terraform`;
  const [job, setJob] = useState<InspectionJob | null | undefined>(undefined);
  // undefined: not loaded yet; null: the API has no snapshot for this project.
  const [snapshot, setSnapshot] = useState<
    InspectionSnapshot | null | undefined
  >(undefined);
  const [error, setError] = useState("");
  // A 4xx means retrying will not help (e.g. the connection changed).
  const [halted, setHalted] = useState(false);
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  const epoch = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    const current = ++epoch.current;
    const controller = new AbortController();
    let timer: number | undefined;
    const poll = async () => {
      try {
        const next = await apiRequest<InspectionJob | null>(
          `${base}/inspections/latest`,
          { signal: controller.signal },
          15000,
        );
        if (current !== epoch.current) return;
        setJob(next);
        setError("");
        if (next?.status === "CONCLUIDA") {
          const result = await apiRequest<InspectionSnapshot | null>(
            `${base}/inspection`,
            { signal: controller.signal },
          );
          if (current === epoch.current) setSnapshot(result);
        } else if (isRunning(next)) {
          timer = window.setTimeout(() => void poll(), 1500);
        }
      } catch (cause) {
        if (controller.signal.aborted || current !== epoch.current) return;
        setError(
          errorMessage(
            cause,
            "Não foi possível consultar o progresso da indexação.",
          ),
        );
        if (
          cause instanceof ApiError &&
          cause.status >= 400 &&
          cause.status < 500
        ) {
          setHalted(true);
          return;
        }
        timer = window.setTimeout(() => void poll(), 6000);
      }
    };
    setHalted(false);
    void poll();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [base, enabled, revision]);

  return { job, snapshot, error, halted, reload };
}
