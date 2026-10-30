"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Download, RefreshCw, Rocket } from "lucide-react";
import { useRequiredSession } from "../auth/auth-provider";
import { FlowHeader } from "../flow/flow-header";
import { FullScreenStatus } from "../ui/full-screen-status";
import {
  apiRequest,
  errorMessage,
} from "../../infrastructure/agent/api-client";
import {
  getDeployments,
  deploymentMutation,
  deploymentPath,
  activeDeployment,
  deploymentStatus,
  type DeploymentState,
  type DeploymentRun,
  type AwsConnection,
  usableConnection,
} from "../../infrastructure/deployments/deployments-client";
import { ConsoleConnection } from "./console-connection";
import { SsoConnection } from "./sso-connection";
import { downloadBlob } from "../../lib/zip";
import styles from "./deployments.module.css";

export function DeploymentsScreen({ projectId }: { projectId: string }) {
  const session = useRequiredSession();
  return session ? (
    <Deployments key={projectId} projectId={projectId} />
  ) : (
    <FullScreenStatus />
  );
}

function Deployments({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [consoleResume, setConsoleResume] = useState<AwsConnection | null>(
    null,
  );
  const [reconnect, setReconnect] = useState<AwsConnection | null>(null);
  const [state, setState] = useState<DeploymentState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [selected, setSelected] = useState("");
  const [artifact, setArtifact] = useState("");
  const [variables, setVariables] = useState("{}");
  const [notice, setNotice] = useState("");
  const reload = useCallback(
    async (signal?: AbortSignal) => {
      const next = await getDeployments(projectId, signal);
      if (signal?.aborted) return;
      setState(next);
      setSelected((current) =>
        next.environments.some((env) => env.id === current)
          ? current
          : (next.environments[0]?.id ?? ""),
      );
      setArtifact((current) =>
        next.artifacts.some((item) => item.id === current)
          ? current
          : (next.artifacts[0]?.id ?? ""),
      );
    },
    [projectId],
  );
  useEffect(() => {
    const controller = new AbortController();
    void reload(controller.signal).catch((cause) => {
      if (!controller.signal.aborted)
        setError(
          errorMessage(cause, "Não foi possível carregar os ambientes."),
        );
    });
    return () => controller.abort();
  }, [reload]);
  const watching = state?.environments.some((env) =>
    env.runs.some(activeDeployment),
  );
  useEffect(() => {
    if (!watching) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      void reload(controller.signal).catch(() => {});
    }, 5000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [watching, reload]);
  async function act(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      await reload();
    } catch (cause) {
      setError(errorMessage(cause, "Não foi possível concluir a operação."));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function downloadTemplate(connectionId: string) {
    const template = await apiRequest<unknown>(
      `${deploymentPath(projectId)}/connections/${connectionId}/template`,
    );
    downloadBlob(
      new Blob([JSON.stringify(template, null, 2)], {
        type: "application/json",
      }),
      "infrai-aws-connection.json",
    );
  }
  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    await act(async () => {
      const result = await deploymentMutation<{
        connection: { id: string };
        template: unknown;
      }>(projectId, "/connections", {
        accountId: data.get("accountId"),
        region: data.get("region"),
        executionPolicyArn: data.get("policy"),
      });
      downloadBlob(
        new Blob([JSON.stringify(result.template, null, 2)], {
          type: "application/json",
        }),
        "infrai-aws-connection.json",
      );
      setNotice(
        "Template baixado. Autorize a stack no CloudFormation da sua conta. Se já existe outra conexão nessa conta, selecione OidcProviderAlreadyExists=true. Depois clique em Verificar acesso.",
      );
    });
  }
  async function createEnvironment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    await act(async () => {
      const env = await deploymentMutation<{ id: string }>(
        projectId,
        "/environments",
        { connectionId: data.get("connectionId"), name: data.get("name") },
      );
      setSelected(env.id);
      form.reset();
    });
  }
  const environment = state?.environments.find((env) => env.id === selected);
  const pending = environment?.runs.find(activeDeployment);
  async function plan(operation: "DEPLOY" | "DESTROY") {
    if (!environment) return;
    await act(async () => {
      const item = state?.artifacts.find(
        (candidate) => candidate.id === artifact,
      );
      const inputs: unknown =
        operation === "DEPLOY" ? JSON.parse(variables) : {};
      await deploymentMutation(
        projectId,
        `/environments/${environment.id}/plan`,
        {
          operation,
          ...(operation === "DEPLOY"
            ? {
                artifactId: item?.id,
                sourceKind: item?.sourceKind,
                variables: inputs,
              }
            : {}),
        },
      );
      setVariables("{}");
    });
  }
  return (
    <div className={styles.page}>
      <FlowHeader
        exitLabel="Voltar ao projeto"
        onExit={() => router.push(`/?projeto=${projectId}`)}
      />
      <main className={styles.main}>
        <Link className={styles.back} href={`/?projeto=${projectId}`}>
          <ArrowLeft size={16} /> {state?.project.name ?? "Projeto"}
        </Link>
        <div className={styles.heading}>
          <div>
            <p className={styles.eyebrow}>AWS · Infraestrutura</p>
            <h1>Ambientes e deploys</h1>
            <p>Revise as mudanças e autorize a execução na sua conta AWS.</p>
          </div>
          <button
            className="btn btn-secondary"
            disabled={busy || !state}
            onClick={() => void act(() => reload())}
          >
            <RefreshCw size={16} /> Atualizar
          </button>
        </div>
        {error ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : null}
        {notice ? (
          <p role="status" className={styles.notice}>
            {notice}
          </p>
        ) : null}
        {state?.demo ? (
          <p role="status" className={styles.notice}>
            Demonstração local. Todas as operações são simuladas e não acessam a
            AWS.
          </p>
        ) : null}
        {!state && !error ? <p role="status">Carregando ambientes…</p> : null}
        {state && !state.enabled ? (
          <section className={styles.empty}>
            <h2>Deploy AWS em preparação</h2>
            <p>
              O deploy ainda precisa ser habilitado pelo administrador do infrAI
              para conectar contas e criar ambientes.
            </p>
          </section>
        ) : state ? (
          <>
            <section
              className={styles.section}
              aria-labelledby="aws-connections"
            >
              <h2 id="aws-connections">Conexões AWS</h2>
              <p className={styles.help}>
                Autorize o infrAI a gerenciar os recursos da sua conta AWS. O
                acesso utiliza credenciais temporárias e as permissões que você
                conceder.
              </p>
              <ConsoleConnection
                key={consoleResume?.id ?? "console-new"}
                projectId={projectId}
                resume={consoleResume}
                demo={state.demo ?? false}
                onChanged={() => reload()}
                onDone={() => setConsoleResume(null)}
              />
              <details open={reconnect ? true : undefined}>
                <summary>Entrar pelo SSO da empresa (opcional)</summary>
                <SsoConnection
                  key={reconnect?.id ?? "new"}
                  projectId={projectId}
                  reconnect={reconnect}
                  demo={state.demo ?? false}
                  onChanged={() => reload()}
                  onDone={() => setReconnect(null)}
                />
              </details>
              {state.connections.map((connection) => (
                <div className={styles.connection} key={connection.id}>
                  <div>
                    <strong>Conta {connection.accountId}</strong>
                    <span>
                      {connection.region} ·{" "}
                      {connection.authMode === "SSO"
                        ? `AWS SSO · ${connection.ssoRoleName} · `
                        : ""}
                      {usableConnection(connection)
                        ? "Acesso verificado"
                        : "Aguardando configuração na AWS"}
                    </span>
                  </div>
                  <div className={styles.actions}>
                    {connection.onboardingMethod === "CONSOLE" ? (
                      !connection.verifiedAt ? (
                        <button
                          className="btn btn-secondary"
                          disabled={busy}
                          onClick={() => setConsoleResume(connection)}
                        >
                          Retomar autorização
                        </button>
                      ) : null
                    ) : connection.authMode === "SSO" ? (
                      <button
                        className="btn btn-secondary"
                        disabled={busy}
                        onClick={() => setReconnect(connection)}
                      >
                        Reconectar SSO
                      </button>
                    ) : (
                      <button
                        className="btn btn-secondary"
                        disabled={busy}
                        onClick={() =>
                          void act(() => downloadTemplate(connection.id))
                        }
                      >
                        <Download size={15} /> Template
                      </button>
                    )}
                    <button
                      className="btn btn-secondary"
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          await deploymentMutation(
                            projectId,
                            `/connections/${connection.id}/verify`,
                          );
                        })
                      }
                    >
                      Verificar acesso
                    </button>
                  </div>
                </div>
              ))}
              <details>
                <summary>Conexão manual com role (avançado)</summary>
                <p className={styles.help}>
                  Baixe o template, crie a stack no CloudFormation da sua conta
                  e depois verifique o acesso aqui. Se outra conexão já
                  configurou o provedor OIDC do infrAI nessa conta, marque
                  OidcProviderAlreadyExists como true nos parâmetros da stack.
                </p>
                <form
                  className={styles.form}
                  onSubmit={(event) => void connect(event)}
                >
                  <label>
                    ID da conta AWS
                    <input
                      name="accountId"
                      required
                      pattern="[0-9]{12}"
                      maxLength={12}
                      placeholder="12 dígitos"
                      inputMode="numeric"
                    />
                  </label>
                  <label>
                    Região
                    <input name="region" required placeholder="sa-east-1" />
                  </label>
                  <label className={styles.wide}>
                    ARN da policy de execução
                    <input
                      name="policy"
                      required
                      placeholder="arn:aws:iam::123456789012:policy/InfraIDeployment"
                    />
                    <small>
                      Escolha na AWS uma policy com as permissões dos recursos
                      que pretende gerenciar. Revise o template antes de criar a
                      stack.
                    </small>
                  </label>
                  <button className="btn btn-primary" disabled={busy}>
                    Preparar conexão e baixar template
                  </button>
                </form>
              </details>
            </section>
            <section className={styles.section} aria-labelledby="environments">
              <h2 id="environments">Ambientes</h2>
              {!state.environments.length ? (
                <p className={styles.help}>
                  Crie um ambiente após verificar a conexão. Cada ambiente
                  mantém seu próprio estado e histórico.
                </p>
              ) : (
                <div
                  className={styles.tabs}
                  role="group"
                  aria-label="Selecionar ambiente"
                >
                  {state.environments.map((env) => (
                    <button
                      key={env.id}
                      type="button"
                      aria-pressed={selected === env.id}
                      onClick={() => setSelected(env.id)}
                    >
                      {env.name}
                    </button>
                  ))}
                </div>
              )}
              <details
                open={
                  !state.environments.length &&
                  state.connections.some(usableConnection)
                }
              >
                <summary>Criar ambiente</summary>
                <form
                  className={styles.form}
                  onSubmit={(event) => void createEnvironment(event)}
                >
                  <label>
                    Nome do ambiente
                    <input
                      name="name"
                      required
                      maxLength={80}
                      placeholder="Ex.: desenvolvimento"
                    />
                  </label>
                  <label>
                    Conexão AWS
                    <select name="connectionId" required defaultValue="">
                      <option value="" disabled>
                        Selecione uma conexão verificada
                      </option>
                      {state.connections
                        .filter(usableConnection)
                        .map((connection) => (
                          <option key={connection.id} value={connection.id}>
                            {connection.accountId} · {connection.region}
                          </option>
                        ))}
                    </select>
                  </label>
                  <button
                    className="btn btn-primary"
                    disabled={busy || !state.connections.some(usableConnection)}
                  >
                    Criar ambiente
                  </button>
                </form>
              </details>
            </section>
            {environment ? (
              <section
                className={styles.section}
                aria-labelledby="current-environment"
              >
                <div className={styles.sectionHeading}>
                  <div>
                    <h2 id="current-environment">{environment.name}</h2>
                    <p className={styles.help}>
                      Conta {environment.connection.accountId} ·{" "}
                      {environment.connection.region}
                    </p>
                  </div>
                  <span className={styles.badge}>
                    {environment.needsReview
                      ? "Revisar estado"
                      : environment.hasResources
                        ? "Infraestrutura implantada"
                        : "Sem implantação ativa"}
                  </span>
                </div>
                {environment.needsReview ? (
                  <p className={styles.notice}>
                    Uma execução pode ter alterado parte dos recursos. Gere um
                    novo plano para consultar o estado atual antes de continuar.
                  </p>
                ) : null}
                {!pending ? (
                  <div className={styles.deployForm}>
                    <label>
                      Pacote Terraform validado
                      <select
                        value={artifact}
                        onChange={(event) => setArtifact(event.target.value)}
                      >
                        <option value="" disabled>
                          Selecione um pacote
                        </option>
                        {state.artifacts.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.sourceKind === "codebase"
                              ? "Codebase"
                              : "Terraform"}{" "}
                            · {new Date(item.createdAt).toLocaleString("pt-BR")}
                          </option>
                        ))}
                      </select>
                    </label>
                    {!state.artifacts.length ? (
                      <p className={styles.help}>
                        Gere e valide o Terraform no consultor para habilitar a
                        implantação.
                      </p>
                    ) : null}
                    <label>
                      Variáveis do Terraform
                      <textarea
                        rows={5}
                        spellCheck={false}
                        value={variables}
                        onChange={(event) => setVariables(event.target.value)}
                        aria-describedby="variables-help"
                      />
                    </label>
                    <p id="variables-help" className={styles.help}>
                      Informe um objeto JSON com os valores exigidos pelo
                      pacote. A região será a da conexão. Os valores são
                      criptografados e não aparecem no histórico.
                    </p>
                    <div className={styles.actions}>
                      <button
                        className="btn btn-primary"
                        disabled={busy || !artifact}
                        onClick={() => void plan("DEPLOY")}
                      >
                        <Rocket size={16} /> Planejar implantação
                      </button>
                      {environment.hasResources || environment.needsReview ? (
                        <button
                          className={`btn btn-secondary ${styles.danger}`}
                          disabled={busy}
                          onClick={() => void plan("DESTROY")}
                        >
                          Planejar destruição
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <p role="status" className={styles.notice}>
                    {deploymentStatus(pending.status)}.{" "}
                    {pending.status === "RECOVERY_REQUIRED"
                      ? "O resultado da execução ainda não foi confirmado. O ambiente permanece bloqueado para evitar execução duplicada."
                      : "Acompanhe a execução abaixo. Você pode sair desta página."}
                  </p>
                )}
                <h3 className={styles.historyHeading}>
                  Histórico de execuções
                </h3>
                {!environment.runs.length ? (
                  <p className={styles.help}>
                    O primeiro plano aparecerá aqui, antes de qualquer alteração
                    nos recursos.
                  </p>
                ) : (
                  environment.runs.map((run) => (
                    <RunDetails
                      key={run.id}
                      run={run}
                      environmentName={environment.name}
                      busy={busy}
                      onApprove={(body) =>
                        act(async () => {
                          await deploymentMutation(
                            projectId,
                            `/runs/${run.id}/approve`,
                            body,
                          );
                        })
                      }
                      onCancel={() =>
                        act(async () => {
                          await deploymentMutation(
                            projectId,
                            `/runs/${run.id}/cancel`,
                          );
                        })
                      }
                      onRefresh={() =>
                        act(async () => {
                          await deploymentMutation(
                            projectId,
                            `/runs/${run.id}/refresh`,
                          );
                        })
                      }
                    />
                  ))
                )}
              </section>
            ) : null}
          </>
        ) : null}
      </main>
    </div>
  );
}

function RunDetails({
  run,
  environmentName,
  busy,
  onApprove,
  onCancel,
  onRefresh,
}: {
  run: DeploymentRun;
  environmentName: string;
  busy: boolean;
  onApprove: (body: unknown) => Promise<void>;
  onCancel: () => Promise<void>;
  onRefresh: () => Promise<void>;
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
  return (
    <article className={styles.run}>
      <div className={styles.sectionHeading}>
        <div>
          <h3>{run.operation === "DESTROY" ? "Destruição" : "Implantação"}</h3>
          <time dateTime={run.createdAt}>
            {new Date(run.createdAt).toLocaleString("pt-BR")}
          </time>
        </div>
        <span className={styles.badge} data-status={run.status}>
          {deploymentStatus(run.status)}
        </span>
      </div>
      {run.errorCode ? (
        <p className={styles.error}>
          {run.status === "RECOVERY_REQUIRED"
            ? "Aguardando confirmação do executor. Não inicie outra operação por fora do infrAI."
            : "A operação falhou. Confira a conexão, as permissões e as variáveis antes de gerar outro plano."}{" "}
          <small>Referência: {run.errorCode}</small>
        </p>
      ) : null}
      {run.changes ? (
        <details open={run.status === "AWAITING_APPROVAL"}>
          <summary>
            Alterações previstas · {run.changes.length} recurso(s)
          </summary>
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
      {run.status === "AWAITING_APPROVAL" ? (
        <form
          className={styles.approval}
          onSubmit={(event) => {
            event.preventDefault();
            void onApprove({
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
              onClick={() => void onCancel()}
            >
              Cancelar plano
            </button>
          </div>
        </form>
      ) : null}
      <details>
        <summary>Logs da execução</summary>
        {run.logs.length ? (
          <ol className={styles.logs}>
            {run.logs.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ol>
        ) : (
          <p className={styles.help}>
            O executor está iniciando. Os registros aparecerão conforme a
            operação avançar.
          </p>
        )}
      </details>
      {activeDeployment(run) && run.status !== "AWAITING_APPROVAL" ? (
        <button
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => void onRefresh()}
        >
          Verificar execução
        </button>
      ) : null}
      {run.approvedAt ? (
        <p className={styles.help}>
          Aprovado em {new Date(run.approvedAt).toLocaleString("pt-BR")}.
        </p>
      ) : null}
    </article>
  );
}
