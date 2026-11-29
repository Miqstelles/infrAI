"use client";

import { useEffect, useState } from "react";
import {
  Check,
  ChevronRight,
  CircleAlert,
  LoaderCircle,
  X,
} from "lucide-react";
import {
  activeDeployment,
  deploymentEndpoint,
  deploymentStatus,
  getDeploymentPlanLog,
  type DeploymentRun,
} from "../../infrastructure/deployments/deployments-client";
import styles from "./deployments.module.css";

const relative = new Intl.RelativeTimeFormat("pt-BR", { numeric: "auto" });
const applyLogPrefix = "Terraform apply: ";

export function timeAgo(date: string) {
  const seconds = Math.round((new Date(date).getTime() - Date.now()) / 1000);
  const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ];
  for (const [unit, size] of units)
    if (Math.abs(seconds) >= size)
      return relative.format(Math.round(seconds / size), unit);
  return "agora há pouco";
}

export function Elapsed({ since }: { since: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const update = () =>
      setSeconds(
        Math.max(
          0,
          Math.floor((Date.now() - new Date(since).getTime()) / 1000),
        ),
      );
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [since]);
  return (
    <span className={styles.elapsed}>
      {Math.floor(seconds / 60)}min {String(seconds % 60).padStart(2, "0")}s
    </span>
  );
}

/** Three-stage progress bar for the run that is in flight. */
export function PublishSteps({
  run,
  site,
  lambda = false,
}: {
  run: DeploymentRun;
  site: boolean;
  lambda?: boolean;
}) {
  const labels =
    run.operation === "DESTROY"
      ? ["Planejar remoção", "Remover recursos", "Concluído"]
      : site
        ? ["Compilar e planejar", "Publicar na AWS", "No ar"]
        : lambda
          ? ["Compilar e planejar", "Implantar API na AWS", "Concluído"]
          : ["Planejar", "Aplicar na AWS", "Concluído"];
  const current =
    run.status === "PLANNING"
      ? 0
      : run.status === "SUCCEEDED"
        ? 3
        : run.status === "AWAITING_APPROVAL" ||
            run.status === "APPLYING" ||
            run.status === "RECOVERY_REQUIRED"
          ? 1
          : 0;
  const waiting = run.status === "AWAITING_APPROVAL";
  return (
    <ol className={styles.steps} aria-label="Etapas da publicação">
      {labels.map((label, index) => {
        const state =
          index < current
            ? "done"
            : index === current
              ? waiting
                ? "waiting"
                : "active"
              : "todo";
        return (
          <li key={label} data-state={state}>
            <span className={styles.stepBar} />
            <span className={styles.stepLabel}>
              {state === "done" ? <Check size={13} aria-hidden /> : null}
              {state === "active" ? (
                <LoaderCircle
                  className={styles.spinning}
                  size={13}
                  aria-hidden
                />
              ) : null}
              {index === 1 && waiting ? "Aguardando sua revisão" : label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function RunIcon({ run }: { run: DeploymentRun }) {
  if (activeDeployment(run))
    return (
      <LoaderCircle
        className={`${styles.spinning} ${styles.runIcon}`}
        size={16}
        aria-hidden
      />
    );
  if (run.status === "SUCCEEDED")
    return (
      <Check className={styles.runIcon} data-tone="ok" size={16} aria-hidden />
    );
  if (run.status === "FAILED")
    return (
      <X className={styles.runIcon} data-tone="error" size={16} aria-hidden />
    );
  return <CircleAlert className={styles.runIcon} size={16} aria-hidden />;
}

export function failureMessage(run: DeploymentRun) {
  if (run.status === "RECOVERY_REQUIRED")
    return "Aguardando confirmação do executor. Não inicie outra operação por fora do infrAI.";
  return (
    run.logs.findLast(
      (line) =>
        !line.startsWith("Logs privados do build: ") &&
        !line.startsWith("Inventário privado da destruição: ") &&
        !line.startsWith(applyLogPrefix) &&
        !line.startsWith("A operação não foi concluída."),
    ) ??
    "A operação falhou. Confira os registros da execução antes de tentar novamente."
  );
}

type RunActions = {
  busy: boolean;
  onApprove: (run: DeploymentRun, body: unknown) => Promise<void>;
  onCancel: (run: DeploymentRun) => Promise<void>;
  onRefresh: (run: DeploymentRun) => Promise<void>;
};

/** Collapsed list of past runs; each row opens its plan, logs and link. */
export function RunHistory({
  runs,
  environmentName,
  projectId,
  ...actions
}: RunActions & {
  runs: DeploymentRun[];
  environmentName: string;
  projectId: string;
}) {
  const [expandedRuns, setExpandedRuns] = useState<Record<string, boolean>>({});
  if (!runs.length)
    return <p className={styles.help}>Nenhuma execução neste ambiente.</p>;
  return (
    <ul className={styles.history}>
      {runs.map((run, index) => {
        const expanded = expandedRuns[run.id] ?? index === 0;
        return (
          <li key={run.id}>
            <details
              open={expanded}
              onToggle={(event) => {
                const open = event.currentTarget.open;
                if (open !== expanded)
                  setExpandedRuns((current) => ({
                    ...current,
                    [run.id]: open,
                  }));
              }}
            >
              <summary>
                <RunIcon run={run} />
                <span className={styles.historyTitle}>
                  {run.operation === "DESTROY"
                    ? "Remoção"
                    : run.siteUrl
                      ? "Publicação de site"
                      : "Deploy"}
                  <time dateTime={run.createdAt}>
                    {new Date(run.createdAt).toLocaleString("pt-BR", {
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                  </time>
                </span>
                <span className={styles.historyStatus} data-status={run.status}>
                  {deploymentStatus(run.status)}
                </span>
                <ChevronRight
                  className={styles.chevron}
                  size={16}
                  aria-hidden
                />
              </summary>
              {expanded ? (
                <div className={styles.historyBody}>
                  <RunBody
                    run={run}
                    environmentName={environmentName}
                    projectId={projectId}
                    {...actions}
                  />
                </div>
              ) : null}
            </details>
          </li>
        );
      })}
    </ul>
  );
}

export function RunBody({
  run,
  environmentName,
  projectId,
  busy,
  onApprove,
  onCancel,
  onRefresh,
}: RunActions & {
  run: DeploymentRun;
  environmentName: string;
  projectId: string;
}) {
  const [confirmation, setConfirmation] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const destructive =
    run.operation === "DESTROY" ||
    run.changes?.some(
      (change) =>
        change.actions.includes("delete") || change.actions.includes("forget"),
    );
  const actionNames: Record<string, string> = {
    create: "Criar",
    update: "Alterar",
    delete: "Excluir",
    forget: "Remover do estado",
    read: "Consultar",
    "no-op": "Manter",
  };
  const expired =
    !!run.planExpiresAt && new Date(run.planExpiresAt).getTime() <= Date.now();
  const endpoint = deploymentEndpoint(run);
  const applyLog = run.logs
    .filter((line) => line.startsWith(applyLogPrefix))
    .map((line) => line.slice(applyLogPrefix.length))
    .join("");
  const executionLogs = run.logs.filter(
    (line) => !line.startsWith(applyLogPrefix),
  );
  return (
    <div className={styles.runBody}>
      {run.errorCode ? (
        <p className={styles.error}>
          {failureMessage(run)} <small>Referência: {run.errorCode}</small>
        </p>
      ) : null}
      <TerraformPlanLog key={run.id} projectId={projectId} run={run} />
      {applyLog ? (
        <details open>
          <summary>Detalhes da falha no Terraform apply</summary>
          <pre
            className={styles.planLog}
            aria-label="Saída da falha no Terraform apply"
            tabIndex={0}
          >
            {applyLog}
          </pre>
        </details>
      ) : null}
      {endpoint ? (
        <p className={styles.runEndpoint}>
          <span className={styles.endpointLabel}>{endpoint.label}</span>
          <a href={endpoint.url} target="_blank" rel="noopener noreferrer">
            {endpoint.url}
          </a>
        </p>
      ) : null}
      {run.changes && (run.planHash || run.changes.length > 0) ? (
        <details open={run.status === "AWAITING_APPROVAL"}>
          <summary>Alterações de recursos · {run.changes.length}</summary>
          {run.changes.some((change) => change.attributes?.length) ? (
            <p className={styles.help}>
              Ações e atributos previstos. Os valores são ocultados.
            </p>
          ) : null}
          {run.changes.length ? (
            <div className={styles.tableWrap}>
              <table>
                <thead>
                  <tr>
                    <th>Recurso</th>
                    <th>Ação</th>
                  </tr>
                </thead>
                <tbody>
                  {run.changes.map((change) => (
                    <tr key={change.address}>
                      <td>
                        <code>{change.address}</code>
                        {change.attributes?.length ? (
                          <p className={styles.help}>
                            {change.attributes.join(", ")}
                          </p>
                        ) : null}
                      </td>
                      <td>
                        {change.actions
                          .map((action) => actionNames[action] ?? action)
                          .join(" → ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={styles.help}>
              Nenhuma alteração de recursos prevista.
            </p>
          )}
        </details>
      ) : null}
      <details>
        <summary>Registros da execução</summary>
        {executionLogs.length ? (
          <ol className={styles.logs}>
            {executionLogs.map((line, index) => (
              <li key={index}>
                <DeploymentLog line={line} />
              </li>
            ))}
          </ol>
        ) : (
          <p className={styles.help}>
            O executor está iniciando. Os registros aparecerão conforme a
            operação avançar.
          </p>
        )}
      </details>
      {run.status === "AWAITING_APPROVAL" ? (
        <form
          className={styles.approval}
          onSubmit={(event) => {
            event.preventDefault();
            void onApprove(run, {
              planHash: run.planHash,
              confirm: true,
              environmentName: confirmation,
              acknowledgeDataLoss: acknowledged,
            });
          }}
        >
          <p>
            Revise o plano antes de executar na AWS. Aprovação válida até{" "}
            {run.planExpiresAt
              ? new Date(run.planExpiresAt).toLocaleTimeString("pt-BR")
              : "—"}
            .
          </p>
          {run.operation === "DESTROY" ? (
            <p>
              A confirmação autoriza remover permanentemente os recursos
              listados no plano. Serviços que dependem deles podem ficar
              indisponíveis. Se o plano inclui um inventário de arquivos,
              confira nos logs as versões que serão removidas.
            </p>
          ) : null}
          {run.changes?.some(
            ({ address, actions }) =>
              address.startsWith("aws_ecr_repository.") &&
              actions.includes("delete"),
          ) ? (
            <p>
              Excluir um repositório ECR gerenciado também pode apagar as
              imagens que ele contém.
            </p>
          ) : null}
          {destructive ? (
            <label className={styles.checkbox}>
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(event) => setAcknowledged(event.target.checked)}
                required
              />
              Revisei as exclusões e o impacto nos dados, incluindo bancos e
              arquivos. Tenho os backups necessários.
            </label>
          ) : null}
          <label>
            Digite <strong>{environmentName}</strong> para confirmar
            <input
              autoComplete="off"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              required
            />
          </label>
          <div className={styles.actions}>
            <button
              className={`btn btn-primary ${destructive ? styles.destructive : ""}`}
              disabled={
                busy ||
                expired ||
                confirmation !== environmentName ||
                (!!destructive && !acknowledged)
              }
            >
              {destructive
                ? "Aprovar e executar exclusões"
                : "Aprovar e implantar"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => void onCancel(run)}
            >
              Cancelar plano
            </button>
          </div>
        </form>
      ) : null}
      {activeDeployment(run) && run.status !== "AWAITING_APPROVAL" ? (
        <button
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => void onRefresh(run)}
        >
          Verificar execução
        </button>
      ) : null}
      {run.approvedAt ? (
        <p className={styles.help}>
          Aprovado em {new Date(run.approvedAt).toLocaleString("pt-BR")}.
        </p>
      ) : null}
    </div>
  );
}

function TerraformPlanLog({
  projectId,
  run,
}: {
  projectId: string;
  run: DeploymentRun;
}) {
  const [text, setText] = useState<string | null>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const { id: runId, status, planHash } = run;
  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    const load = async () => {
      try {
        const { text: output } = await getDeploymentPlanLog(
          projectId,
          runId,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setText((previous) => output ?? previous ?? null);
        setError(false);
        if (output) return;
      } catch {
        if (controller.signal.aborted) return;
        setError(true);
      }
      if (status === "PLANNING" && !planHash)
        timer = window.setTimeout(() => void load(), 5000);
    };
    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [projectId, runId, status, planHash, retry]);
  const planning = status === "PLANNING" && !planHash;
  const fallback =
    Array.isArray(run.changes) && (run.changes.length > 0 || !!planHash)
      ? [
          "Resumo das alterações registradas",
          ...(run.changes.length
            ? run.changes.map(
                ({ address, actions }) => `${actions.join(" + ")} ${address}`,
              )
            : ["Nenhuma alteração de recursos prevista."]),
        ].join("\n")
      : "";
  const details = run.logs
    .filter(
      (line) =>
        !line.startsWith("Logs privados do build: ") &&
        !line.startsWith(applyLogPrefix),
    )
    .slice(-12)
    .join("\n");
  const output =
    text ||
    fallback ||
    (!planning && (text !== undefined || error) ? details : "");
  return (
    <section
      className={styles.planPanel}
      aria-labelledby={`terraform-plan-${runId}`}
    >
      <h3 id={`terraform-plan-${runId}`}>Terraform plan</h3>
      {output ? (
        <pre
          className={styles.planLog}
          aria-label="Saída do Terraform plan"
          tabIndex={0}
        >
          {output}
        </pre>
      ) : (
        <p className={styles.help} role="status">
          {planning
            ? "Preparando o Terraform plan…"
            : text === undefined && !error
              ? "Carregando o Terraform plan…"
              : "A execução terminou antes de gerar a saída do plano."}
        </p>
      )}
      {error ? (
        <p className={styles.help}>
          A saída salva está indisponível.{" "}
          <button
            type="button"
            className="text-link"
            onClick={() => setRetry((value) => value + 1)}
          >
            Tentar novamente
          </button>
        </p>
      ) : null}
    </section>
  );
}

function DeploymentLog({ line }: { line: string }) {
  const links = [
    {
      prefix: "Logs privados do build: ",
      label: "Ver logs completos do build na AWS ↗",
    },
    {
      prefix: "Inventário privado da destruição: ",
      label: "Revisar inventário de arquivos e versões na AWS ↗",
    },
  ];
  const link = links.find((item) => line.startsWith(item.prefix));
  if (link) {
    try {
      const url = new URL(line.slice(link.prefix.length));
      if (
        url.protocol === "https:" &&
        url.hostname === "s3.console.aws.amazon.com" &&
        url.pathname.startsWith("/s3/buckets/")
      )
        return (
          <a href={url.toString()} target="_blank" rel="noopener noreferrer">
            {link.label}
          </a>
        );
    } catch {
      /* Render unexpected log content as plain text. */
    }
  }
  return line;
}
