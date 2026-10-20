"use client";

import { useState } from "react";
import { LoaderCircle } from "lucide-react";
import {
  apiRequest,
  errorMessage,
} from "../../infrastructure/agent/api-client";
import { INSPECTION_ERRORS, type useInspection } from "./use-inspection";

export function InspectionProgress({
  projectId,
  inspection,
}: {
  projectId: string;
  inspection: ReturnType<typeof useInspection>;
}) {
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const job = inspection.job;
  const failed =
    job === null ||
    job?.status === "FALHOU" ||
    inspection.halted ||
    (job?.status === "CONCLUIDA" && inspection.snapshot === null);
  async function retry() {
    if (!consent || busy) return;
    setBusy(true);
    setError("");
    try {
      await apiRequest(
        `/projects/${projectId}/terraform/inspect`,
        {
          method: "POST",
          body: JSON.stringify({ consentToAnalyzeCode: true }),
        },
        15000,
      );
      inspection.reload();
    } catch (cause) {
      setError(
        errorMessage(cause, "Não foi possível iniciar a leitura do código."),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <p role="status">
        {failed ? (
          "A leitura do repositório parou."
        ) : (
          <>
            <LoaderCircle size={16} className="spin" aria-hidden="true" /> Lendo
            o repositório para preparar a proposta…
          </>
        )}
      </p>
      {job ? (
        <p>
          {job.repository} · {job.processedFiles} de {job.totalFiles} arquivos
          processados
        </p>
      ) : null}
      {failed ? (
        <>
          <p>
            {INSPECTION_ERRORS[job?.errorCode ?? ""] ??
              "Autorize uma nova leitura para continuar."}
          </p>
          <label>
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
            />{" "}
            Autorizo a leitura do código deste repositório.
          </label>
          <p>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!consent || busy}
              onClick={() => void retry()}
            >
              {busy ? "Iniciando…" : "Ler repositório novamente"}
            </button>
          </p>
        </>
      ) : null}
      {error || inspection.error ? (
        <p className="notice notice-error" role="alert">
          {error || inspection.error}
        </p>
      ) : null}
    </div>
  );
}
