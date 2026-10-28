"use client";
import { useEffect, useState } from "react";
import { formatMonthlyCost, type CostEstimate } from "../../lib/cost-estimate";
import styles from "./cost-estimate-panel.module.css";

const statuses = {
  ESTIMATED: "Estimado",
  PARTIAL: "Parcial",
  FREE: "Sem custo direto",
  UNSUPPORTED: "Não coberto",
  UNKNOWN: "Faltam dados",
};
const warnings = {
  USAGE_ASSUMPTIONS:
    "Parte do custo depende de premissas de consumo, como tráfego e requisições.",
  UNKNOWN_USAGE: "O consumo não informado ficou fora do subtotal.",
  UNSUPPORTED_RESOURCES:
    "Recursos não cobertos pelo Infracost ficaram fora do subtotal.",
  SCAN_DIAGNOSTICS: "A análise encontrou limitações e pode estar incompleta.",
  NO_PRICED_RESOURCES:
    "Não foi possível calcular preços para os recursos desta entrega.",
};
export function CostEstimatePanel({
  estimate,
  valid,
  disabled = false,
  estimating = false,
  onEstimate,
}: {
  estimate: CostEstimate | null | undefined;
  valid: boolean;
  disabled?: boolean;
  estimating?: boolean;
  onEstimate?: ((region: string) => Promise<void>) | undefined;
}) {
  const [region, setRegion] = useState(estimate?.awsRegion ?? "us-east-1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (estimate?.awsRegion) setRegion(estimate.awsRegion);
  }, [estimate?.awsRegion]);
  const available =
    !!estimate && ["ESTIMATED", "PARTIAL"].includes(estimate.status);
  async function calculate() {
    if (!onEstimate || busy || !valid) return;
    setBusy(true);
    setError("");
    try {
      await onEstimate(region.trim());
    } catch {
      setError("Não foi possível atualizar a estimativa. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className={styles.panel}
      aria-label="Estimativa de custo da infraestrutura"
    >
      <div className={styles.heading}>
        <div>
          <h3>
            {estimate?.status === "PARTIAL"
              ? "Subtotal mensal estimado"
              : "Custo mensal estimado"}
          </h3>
          <p>Calculado pelo Infracost a partir dos arquivos Terraform.</p>
        </div>
        {available ? (
          <strong className={styles.total}>
            {formatMonthlyCost(estimate.totalMonthlyCost)}
            <span>/mês</span>
          </strong>
        ) : null}
      </div>
      {!valid ? (
        <p>Disponível após corrigir e validar os arquivos Terraform.</p>
      ) : estimating ? (
        <p role="status">
          Consultando a estimativa de custo dos arquivos gerados…
        </p>
      ) : !estimate ? (
        <p>Ainda não há uma estimativa para esta entrega.</p>
      ) : !available ? (
        <p>
          A estimativa está indisponível para esta entrega. Os arquivos
          continuam disponíveis.
        </p>
      ) : (
        <>
          <p>
            {estimate.coverage.estimated} recursos estimados ·{" "}
            {estimate.coverage.free} sem custo direto ·{" "}
            {estimate.coverage.unestimated} sem estimativa
          </p>
          {estimate.warnings.length ? (
            <ul>
              {estimate.warnings.map((w) => (
                <li key={w}>{warnings[w]}</li>
              ))}
            </ul>
          ) : null}
          <details>
            <summary>Detalhamento por recurso</summary>
            <div className={styles.tableScroll}>
              <table>
                <caption>
                  Valores mensais em USD · região de referência:{" "}
                  {estimate.awsRegion}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Recurso</th>
                    <th scope="col">Cobertura</th>
                    <th scope="col">Mensal</th>
                  </tr>
                </thead>
                <tbody>
                  {estimate.resources.map((r, i) => (
                    <tr key={`${r.address}-${i}`}>
                      <th scope="row">
                        <code>{r.address}</code>
                        {r.address === r.type && r.count
                          ? ` · ${r.count} recurso(s)`
                          : ""}
                      </th>
                      <td>{statuses[r.status]}</td>
                      <td>{formatMonthlyCost(r.monthlyCost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          <p className={styles.note}>
            Referência em USD; não representa uma fatura. Consumo real, impostos
            e condições da conta podem alterar o valor. Calculado em{" "}
            {new Date(estimate.estimatedAt).toLocaleString("pt-BR")}.
          </p>
        </>
      )}
      {valid && onEstimate ? (
        <>
          <form
            className={styles.controls}
            onSubmit={(e) => {
              e.preventDefault();
              void calculate();
            }}
          >
            <label>
              Região AWS para estimar
              <input
                aria-label="Região AWS para estimar"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                required
                maxLength={40}
                pattern="[a-z]{2}(-[a-z]+)+-[0-9]"
                placeholder="us-east-1"
                disabled={busy || disabled || estimating}
              />
            </label>
            <button
              className="btn btn-secondary"
              type="submit"
              disabled={busy || disabled || estimating}
            >
              {busy || estimating
                ? "Consultando preços…"
                : available
                  ? "Atualizar estimativa"
                  : "Estimar custo"}
            </button>
          </form>
          <p className={styles.note}>
            A região é usada apenas nesta estimativa; os arquivos não são
            alterados.
          </p>
        </>
      ) : null}
      {error ? (
        <p role="alert" className="notice notice-error">
          {error}
        </p>
      ) : null}
    </section>
  );
}

export function CostEstimateSummary({
  estimate,
  estimating = false,
  onDetails,
}: {
  estimate: CostEstimate | null | undefined;
  estimating?: boolean;
  onDetails: () => void;
}) {
  const priced =
    !!estimate && ["ESTIMATED", "PARTIAL"].includes(estimate.status);
  return (
    <div className={styles.summary} role="status" aria-live="polite">
      <span>
        {estimating ? (
          "Consultando custos da infraestrutura…"
        ) : priced ? (
          <>
            {estimate.status === "PARTIAL"
              ? "Subtotal mensal estimado"
              : "Custo mensal estimado"}
            :{" "}
            <strong>{formatMonthlyCost(estimate.totalMonthlyCost)}/mês</strong>
          </>
        ) : estimate ? (
          "Estimativa de custo indisponível"
        ) : (
          "Estimativa de custo pendente"
        )}
      </span>
      <button type="button" className="text-link" onClick={onDetails}>
        Ver custos
      </button>
    </div>
  );
}
