"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CostEstimate } from "../../lib/cost-estimate";
import { AutomaticCostEstimates } from "../../lib/cost-estimate";
import {
  ApiError,
  apiRequest,
  errorMessage,
} from "../../infrastructure/agent/api-client";
import type {
  RepairReview,
  ValidationIssue,
} from "../../lib/generation-review";

export type TerraformArtifact = {
  id: string;
  recommendationId: string;
  contentHash: string;
  files: Array<{ path: string; content: string }>;
  baseCommitSha: string;
  baseBranch: string;
  headBranch: string;
  status: string;
  pullRequestUrl: string | null;
  valid: boolean;
  costEstimate?: CostEstimate | null;
  acceptedWithErrors?: boolean;
  diagnostics?: ValidationIssue[];
  repair?: RepairReview | null;
  generationStatus?:
    "PENDENTE" | "PROCESSANDO" | "CONCLUIDA" | "FALHOU" | (string & {});
  stage?: string;
  errorCode?: string | null;
  expiresAt?: string | null;
};

export function isGenerating(
  artifact: TerraformArtifact | null | undefined,
): boolean {
  return (
    artifact?.generationStatus === "PENDENTE" ||
    artifact?.generationStatus === "PROCESSANDO"
  );
}

function isExpired(artifact: TerraformArtifact): boolean {
  return (
    !!artifact.expiresAt &&
    !artifact.pullRequestUrl &&
    new Date(artifact.expiresAt).getTime() <= Date.now()
  );
}

function isClientError(cause: unknown): boolean {
  return cause instanceof ApiError && cause.status >= 400 && cause.status < 500;
}

/**
 * Latest Terraform generation of a project. `GET /terraform/latest` is
 * project-wide, so artifacts produced before a newer approval are marked stale
 * and expired ones are ignored: neither may be shown or published as current.
 */
export function useTerraformDelivery(projectId: string, enabled: boolean) {
  const base = `/projects/${projectId}/terraform`;
  const [raw, setRaw] = useState<TerraformArtifact | null | undefined>(
    undefined,
  );
  const [stale, setStale] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<
    "" | "prepare" | "publish" | "continue" | "cost"
  >("");
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  // Any write invalidates a slower initial read.
  const sequence = useRef(0);
  const automaticCosts = useRef(new AutomaticCostEstimates());
  const rawGenerating = isGenerating(raw);

  useEffect(() => {
    if (!enabled) return;
    const current = ++sequence.current;
    void apiRequest<TerraformArtifact | null>(`${base}/latest`)
      .then((result) => {
        if (current === sequence.current) setRaw(result);
      })
      .catch((cause: unknown) => {
        if (current !== sequence.current) return;
        setRaw(null);
        setError(
          errorMessage(cause, "Não foi possível carregar o Terraform gerado."),
        );
      });
    return () => {
      sequence.current++;
    };
  }, [base, enabled]);

  useEffect(() => {
    if (!enabled || !rawGenerating) return;
    let stopped = false;
    let timer: number | undefined;
    const poll = async () => {
      if (inFlight.current) {
        if (!stopped) timer = window.setTimeout(() => void poll(), 2500);
        return;
      }
      const current = sequence.current;
      try {
        const result = await apiRequest<TerraformArtifact | null>(
          `${base}/latest`,
        );
        if (stopped || current !== sequence.current) return;
        setRaw(result);
        setError("");
      } catch (cause) {
        if (stopped) return;
        if (isClientError(cause)) {
          // The API rejected the artifact for good: stop polling and say why.
          setRaw(null);
          setError(
            errorMessage(cause, "Não foi possível ler o Terraform gerado."),
          );
          return;
        }
        setError(
          "Não foi possível atualizar o progresso. A geração continua no servidor.",
        );
      }
      if (!stopped) timer = window.setTimeout(() => void poll(), 2500);
    };
    timer = window.setTimeout(() => void poll(), 2500);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [base, enabled, rawGenerating]);

  /** Call right after a new approval: the current artifact no longer applies. */
  const markStale = useCallback(() => {
    if (!raw) return;
    setStale((current) => new Set(current).add(raw.id));
  }, [raw]);

  const prepare = useCallback(
    async (recommendationId: string) => {
      if (inFlight.current) return;
      inFlight.current = true;
      sequence.current++;
      setBusy("prepare");
      setError("");
      try {
        const result = await apiRequest<TerraformArtifact>(
          `${base}/prepare`,
          { method: "POST", body: JSON.stringify({ recommendationId }) },
          150000,
        );
        setRaw(result);
      } catch (cause) {
        setError(
          errorMessage(
            cause,
            "Não foi possível iniciar a geração do Terraform.",
          ),
        );
      } finally {
        inFlight.current = false;
        setBusy("");
      }
    },
    [base],
  );

  const artifact =
    raw && !stale.has(raw.id) && !isExpired(raw) ? raw : raw ? null : raw;
  const waitingPrevious = !!raw && stale.has(raw.id) && rawGenerating;

  const publish = useCallback(async (): Promise<TerraformArtifact | null> => {
    if (
      inFlight.current ||
      !artifact ||
      (!artifact.valid && !artifact.acceptedWithErrors)
    )
      return null;
    inFlight.current = true;
    sequence.current++;
    setBusy("publish");
    setError("");
    try {
      const result = await apiRequest<TerraformArtifact>(
        `${base}/${artifact.id}/publish`,
        {
          method: "POST",
          body: JSON.stringify({
            confirm: true,
            contentHash: artifact.contentHash,
          }),
        },
        150000,
      );
      setRaw(result);
      return result;
    } catch (cause) {
      setError(errorMessage(cause, "Não foi possível abrir o pull request."));
      return null;
    } finally {
      inFlight.current = false;
      setBusy("");
    }
  }, [artifact, base]);

  const continueWithErrors = useCallback(async () => {
    if (inFlight.current || !artifact?.repair?.canContinue) return;
    inFlight.current = true;
    sequence.current++;
    setBusy("continue");
    setError("");
    try {
      const result = await apiRequest<TerraformArtifact>(
        `${base}/${artifact.id}/continue-with-errors`,
        {
          method: "POST",
          body: JSON.stringify({
            acceptErrors: true,
            contentHash: artifact.repair.contentHash,
          }),
        },
      );
      setRaw(result);
    } catch (cause) {
      setError(
        errorMessage(cause, "Não foi possível preparar os arquivos com erros."),
      );
    } finally {
      inFlight.current = false;
      setBusy("");
    }
  }, [artifact, base]);

  const estimateCost = useCallback(
    async (awsRegion?: string) => {
      if (inFlight.current || !artifact?.valid) return;
      inFlight.current = true;
      sequence.current++;
      setBusy("cost");
      setError("");
      try {
        setRaw(
          await apiRequest<TerraformArtifact>(
            `${base}/${artifact.id}/cost-estimate`,
            {
              method: "POST",
              body: JSON.stringify({
                contentHash: artifact.contentHash,
                awsRegion,
              }),
            },
            90000,
          ),
        );
      } catch (cause) {
        setError(errorMessage(cause, "Não foi possível estimar os custos."));
        throw cause;
      } finally {
        inFlight.current = false;
        setBusy("");
      }
    },
    [artifact, base],
  );

  useEffect(() => {
    if (
      !enabled ||
      busy ||
      inFlight.current ||
      !automaticCosts.current.claim(artifact)
    )
      return;
    void estimateCost(artifact?.costEstimate?.awsRegion).catch(() => {});
  }, [enabled, busy, artifact, estimateCost]);

  return {
    artifact,
    busy,
    error,
    generating: isGenerating(artifact),
    waitingPrevious,
    rawGenerating,
    expired: !!raw && !stale.has(raw.id) && isExpired(raw),
    markStale,
    prepare,
    publish,
    continueWithErrors,
    estimateCost,
  };
}

export type TerraformDelivery = ReturnType<typeof useTerraformDelivery>;
