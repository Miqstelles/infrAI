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
import {
  ArrowLeft,
  Check,
  ExternalLink,
  FileCode2,
  RefreshCw,
  Rocket,
  Settings,
} from "lucide-react";
import { useRequiredSession } from "../auth/auth-provider";
import { FlowHeader } from "../flow/flow-header";
import { FullScreenStatus } from "../ui/full-screen-status";
import {
  apiRequest,
  errorMessage,
} from "../../infrastructure/agent/api-client";
import {
  getDeployments,
  getCloudFrontUrls,
  deploymentMutation,
  deploymentEndpoint,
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
import {
  Elapsed,
  PublishSteps,
  RunBody,
  RunHistory,
  failureMessage,
  timeAgo,
} from "./deployment-run";
import {
  DeploymentSettings,
  type SettingsSection,
} from "./deployment-settings";
import styles from "./deployments.module.css";

type DeploymentsProps = {
  projectId: string;
  requestedArtifactId?: string | undefined;
};

function CloudFrontLinks({
  projectId,
  environmentId,
  expected,
}: {
  projectId: string;
  environmentId: string;
  expected: boolean;
}) {
  const [urls, setUrls] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void getCloudFrontUrls(projectId, environmentId, controller.signal)
      .then(({ urls }) => {
        if (!controller.signal.aborted) setUrls(urls);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [projectId, environmentId]);
  if (!urls.length)
    return failed && expected ? (
      <p className={styles.help}>
        Não foi possível consultar a URL do CloudFront.
      </p>
    ) : null;
  return (
    <div className={styles.runEndpoint}>
      <span className={styles.endpointLabel}>URL do CloudFront</span>
      {urls.map((url) => (
        <div key={url}>
          <a href={url} target="_blank" rel="noopener noreferrer">
            {url}
          </a>
        </div>
      ))}
    </div>
  );
}

export function DeploymentsScreen(props: DeploymentsProps) {
  const session = useRequiredSession();
  return session ? (
    <Deployments
      key={`${props.projectId}:${props.requestedArtifactId ?? ""}`}
      {...props}
    />
  ) : (
    <FullScreenStatus />
  );
}

function Deployments({ projectId, requestedArtifactId }: DeploymentsProps) {
  const router = useRouter();
  const [consoleResume, setConsoleResume] = useState<AwsConnection | null>(
    null,
  );
  const [reconnect, setReconnect] = useState<AwsConnection | null>(null);
  const [state, setState] = useState<DeploymentState | null>(null);
  const [workflowOverride, setWorkflowOverride] = useState<{
    artifactId: string;
    kind: "infrastructure" | "site";
  }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [selected, setSelected] = useState("");
  const [selectedConnectionId, setSelectedConnectionId] = useState("");
  const [artifact, setArtifact] = useState("");
  const [variables, setVariables] = useState("{}");
  const [rootDirectory, setRootDirectory] = useState(".");
  const [buildCommand, setBuildCommand] = useState("");
  const [outputDirectory, setOutputDirectory] = useState("");
  const [buildChanged, setBuildChanged] = useState(false);
  const [inputValues, setInputValues] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsFocus, setSettingsFocus] = useState<SettingsSection>("build");
  function openSettings(section: SettingsSection) {
    setSettingsFocus(section);
    setSettingsOpen(true);
  }
  const reload = useCallback(
    async (signal?: AbortSignal) => {
      const next = await getDeployments(projectId, signal);
      next.artifacts.sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
      if (signal?.aborted) return;
      setState(next);
      setSelected((current) =>
        next.environments.some((env) => env.id === current)
          ? current
          : next.environments.length === 1
            ? next.environments[0]!.id
            : "",
      );
      setArtifact((current) => {
        if (next.artifacts.some((item) => item.id === current)) return current;
        if (requestedArtifactId)
          return (
            next.artifacts.find((item) => item.id === requestedArtifactId)
              ?.id ?? ""
          );
        return next.artifacts[0]?.id ?? "";
      });
    },
    [projectId, requestedArtifactId],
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
  const connections = state?.connections.filter(usableConnection) ?? [];
  const connection = environment
    ? usableConnection(environment.connection)
      ? environment.connection
      : undefined
    : (connections.find((c) => c.id === selectedConnectionId) ??
      (connections.length === 1 ? connections[0] : undefined));
  const selectedArtifact = state?.artifacts.find(
    (item) => item.id === artifact,
  );
  const requiredVariables =
    selectedArtifact?.requiredVariables?.filter(
      (v) =>
        ![
          "aws_region",
          "project_name",
          "environment",
          "environment_name",
        ].includes(v.name),
    ) ?? [];
  const latest = environment?.runs[0];
  const workflow =
    workflowOverride?.artifactId === artifact
      ? workflowOverride.kind
      : selectedArtifact?.staticSite || latest?.siteUrl
        ? "site"
        : "infrastructure";
  const showingSite =
    !selectedArtifact?.lambdaArtifact &&
    !selectedArtifact?.containerArtifact &&
    workflow === "site";
  function deploymentVariables() {
    const values = JSON.parse(variables) as Record<string, unknown>;
    if (!values || typeof values !== "object" || Array.isArray(values))
      throw new Error("Informe as variáveis do Terraform em um objeto JSON.");
    for (const variable of requiredVariables) {
      const value = inputValues[variable.name];
      if (value === undefined || value === "") continue;
      values[variable.name] =
        variable.type === "string" ? value : JSON.parse(value);
    }
    return values;
  }
  function selectEnvironment(id: string) {
    setSelected(id);
    setInputValues({});
    setVariables("{}");
  }
  async function deploy(connectionId = connection?.id, reviewPlan = false) {
    if (!selectedArtifact || !connectionId) return;
    await act(async () => {
      const result = await deploymentMutation<{
        id: string;
        environmentId: string;
      }>(projectId, "/deploy", {
        kind: showingSite ? "site" : "infrastructure",
        ...(environment ? { environmentId: environment.id } : {}),
        connectionId,
        artifactId: selectedArtifact.id,
        sourceKind: selectedArtifact.sourceKind,
        ...(reviewPlan ? { reviewPlan: true } : {}),
        variables: deploymentVariables(),
        ...(showingSite && buildChanged
          ? {
              site: {
                rootDirectory,
                ...(buildCommand.trim()
                  ? { buildCommand: buildCommand.trim() }
                  : {}),
                ...(outputDirectory.trim()
                  ? { outputDirectory: outputDirectory.trim() }
                  : {}),
              },
            }
          : {}),
      });
      selectEnvironment(result.environmentId);
    });
  }
  async function plan(operation: "DEPLOY" | "DESTROY") {
    if (!environment) return;
    if (operation === "DEPLOY" && selectedArtifact?.containerArtifact) {
      await deploy(environment.connection.id, true);
      setSettingsOpen(false);
      return;
    }
    await act(async () => {
      const item = state?.artifacts.find(
        (candidate) => candidate.id === artifact,
      );
      const inputs: unknown =
        operation === "DEPLOY" ? deploymentVariables() : {};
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
      setSettingsOpen(false);
    });
  }
  const runActions = {
    busy,
    onApprove: (run: DeploymentRun, body: unknown) =>
      act(async () => {
        await deploymentMutation(projectId, `/runs/${run.id}/approve`, body);
      }),
    onCancel: (run: DeploymentRun) =>
      act(async () => {
        await deploymentMutation(projectId, `/runs/${run.id}/cancel`);
      }),
    onRefresh: (run: DeploymentRun) =>
      act(async () => {
        await deploymentMutation(projectId, `/runs/${run.id}/refresh`);
      }),
  };
  const lastSuccess = environment?.runs.find(
    (run) => run.status === "SUCCEEDED",
  );
  const endpoint =
    environment?.hasResources && !environment.needsReview
      ? deploymentEndpoint(lastSuccess)
      : null;
  const cloudFrontExpected =
    !!selectedArtifact?.staticSite ||
    !!environment?.runs.some((run) =>
      run.changes?.some(({ address }) =>
        /(?:^|\.)aws_cloudfront_distribution\./.test(address),
      ),
    );
  const status = pending
    ? {
        tone: "busy",
        label:
          pending.status === "PLANNING"
            ? pending.operation === "DESTROY"
              ? "Planejando a remoção"
              : "Preparando o deploy"
            : pending.status === "APPLYING"
              ? pending.operation === "DESTROY"
                ? "Removendo os recursos"
                : "Aplicando na AWS"
              : pending.status === "AWAITING_APPROVAL"
                ? "Aguardando sua revisão"
                : deploymentStatus(pending.status),
      }
    : latest?.status === "FAILED"
      ? {
          tone: "error",
          label: `${latest.operation === "DESTROY" ? "A remoção" : "O último deploy"} falhou · ${timeAgo(latest.createdAt)}`,
        }
      : endpoint && lastSuccess?.siteUrl
        ? {
            tone: "ok",
            label: `No ar · publicado ${timeAgo(lastSuccess.createdAt)}`,
          }
        : lastSuccess?.operation === "DESTROY"
          ? { tone: "idle", label: "Recursos removidos" }
          : lastSuccess
            ? {
                tone: "ok",
                label: `${endpoint ? "API implantada" : "Infraestrutura implantada"} · ${timeAgo(lastSuccess.createdAt)}`,
              }
            : { tone: "idle", label: "Nenhum deploy ainda" };
  // Full-page onboarding only before any environment exists: once there are
  // runs, losing the connection must not hide their approve/cancel controls.
  const connectFirst =
    !!state &&
    !!selectedArtifact &&
    !connections.length &&
    !state.environments.length;
  const consoleConnection = (
    <ConsoleConnection
      key={consoleResume?.id ?? "console-new"}
      projectId={projectId}
      resume={consoleResume}
      demo={state?.demo ?? false}
      onChanged={() => reload()}
      onDone={() => setConsoleResume(null)}
      onDeploy={connectFirst && !requiredVariables.length ? deploy : undefined}
      onReviewPlan={
        connectFirst && !requiredVariables.length
          ? (id) => deploy(id, true)
          : undefined
      }
    />
  );
  const alerts = (
    <>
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
    </>
  );
  const accountLabel = connection
    ? `AWS ${connection.accountId} · ${connection.region}`
    : connections.length
      ? `${connections.length} contas AWS`
      : null;
  return (
    <div className={styles.page}>
      <FlowHeader
        exitLabel="Voltar ao projeto"
        onExit={() => router.push(`/?projeto=${projectId}`)}
      />
      <main className={styles.main}>
        <Link className={styles.back} href={`/?projeto=${projectId}`}>
          <ArrowLeft size={16} /> Voltar ao projeto
        </Link>
        <div className={styles.heading}>
          <div>
            <h1>{state?.project.name ?? "Deploys na AWS"}</h1>
            <p>
              Deploys na AWS ·{" "}
              {showingSite
                ? "site estático com S3 e CloudFront"
                : "infraestrutura Terraform"}
            </p>
          </div>
          <div className={styles.headingActions}>
            {accountLabel ? (
              <button
                type="button"
                className={styles.accountChip}
                onClick={() => openSettings("connections")}
              >
                <Check size={14} aria-hidden /> {accountLabel}
              </button>
            ) : state?.enabled && !connectFirst ? (
              <button
                type="button"
                className={styles.accountChip}
                data-tone="warn"
                onClick={() => openSettings("connections")}
              >
                Conectar conta AWS
              </button>
            ) : null}
            <button
              type="button"
              className="icon-btn icon-btn-ghost"
              aria-label="Atualizar"
              title="Atualizar"
              disabled={busy || !state}
              onClick={() => void act(() => reload())}
            >
              <RefreshCw size={16} />
            </button>
            {state?.enabled ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => openSettings("build")}
              >
                <Settings size={16} /> Configurações
              </button>
            ) : null}
          </div>
        </div>
        {!settingsOpen ? alerts : null}
        {state?.demo ? (
          <p role="status" className={styles.demo}>
            Demonstração local. Todas as operações são simuladas e não acessam a
            AWS.
          </p>
        ) : null}
        {!state && !error ? <p role="status">Carregando…</p> : null}
        {state && !state.enabled ? (
          <section className={styles.empty}>
            <h2>Deploy AWS em preparação</h2>
            <p>
              O deploy ainda precisa ser habilitado pelo administrador do infrAI
              para conectar contas e criar ambientes.
            </p>
          </section>
        ) : state && connectFirst ? (
          <section className={styles.connectFirst} aria-label="Conectar AWS">
            {consoleConnection}
            {state.connections
              .filter((c) => !usableConnection(c))
              .map((c) => (
                <div className={styles.connection} key={c.id}>
                  <div>
                    <strong>Conta {c.accountId}</strong>
                    <span>{c.region} · Autorização pendente</span>
                  </div>
                  <button
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() =>
                      c.onboardingMethod === "CONSOLE"
                        ? setConsoleResume(c)
                        : openSettings("connections")
                    }
                  >
                    Retomar
                  </button>
                </div>
              ))}
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => openSettings("connections")}
            >
              Usar SSO da empresa ou role manual
            </button>
          </section>
        ) : state ? (
          <>
            <section
              className={styles.hero}
              data-tone={status.tone}
              aria-labelledby="publish-title"
            >
              <div className={styles.heroTop}>
                <div className={styles.heroText}>
                  <p className={styles.status} data-tone={status.tone}>
                    <span className={styles.dot} aria-hidden />
                    {status.label}
                  </p>
                  <h2 id="publish-title">
                    {endpoint ? (
                      <>
                        <span className={styles.endpointLabel}>
                          {endpoint.label}
                        </span>
                        <a
                          href={endpoint.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <span>{endpoint.url}</span>
                          <ExternalLink size={18} aria-hidden />
                        </a>
                      </>
                    ) : pending ? (
                      "Deploy em andamento"
                    ) : !selectedArtifact ? (
                      "Preparar Terraform"
                    ) : showingSite ? (
                      "Publicar site estático"
                    ) : selectedArtifact.lambdaArtifact ||
                      selectedArtifact.containerArtifact ? (
                      "Publicar API na AWS"
                    ) : (
                      "Implantar infraestrutura"
                    )}
                  </h2>
                  {!state.demo &&
                  environment &&
                  (environment.hasResources || environment.needsReview) &&
                  !(endpoint && lastSuccess?.siteUrl) ? (
                    <CloudFrontLinks
                      key={`${environment.id}:${latest?.id}:${latest?.status}`}
                      projectId={projectId}
                      environmentId={environment.id}
                      expected={cloudFrontExpected}
                    />
                  ) : null}
                </div>
                {!pending && !selectedArtifact ? (
                  <Link
                    className={`btn btn-primary ${styles.publishButton}`}
                    href={{
                      pathname: "/",
                      query: { projeto: projectId, entrega: "terraform" },
                    }}
                  >
                    <FileCode2 size={17} aria-hidden /> Gerar Terraform
                  </Link>
                ) : !pending ? (
                  <button
                    className={`btn btn-primary ${styles.publishButton}`}
                    disabled={
                      busy ||
                      !connection ||
                      (state.environments.length > 1 && !environment)
                    }
                    onClick={() => void deploy()}
                  >
                    <Rocket size={17} />{" "}
                    {busy
                      ? "Iniciando…"
                      : lastSuccess?.operation === "DEPLOY"
                        ? "Fazer novo deploy"
                        : "Fazer deploy"}
                  </button>
                ) : null}
              </div>
              {pending ? (
                <div role="status" className={styles.progress}>
                  <PublishSteps
                    run={pending}
                    site={showingSite}
                    lambda={
                      !!selectedArtifact?.lambdaArtifact ||
                      !!selectedArtifact?.containerArtifact
                    }
                  />
                  <p className={styles.progressLog}>
                    {pending.logs.at(-1) ?? "Aguardando o executor."}
                    <Elapsed since={pending.createdAt} />
                  </p>
                  {pending.status === "RECOVERY_REQUIRED" ? (
                    <p className={styles.heroError}>
                      O resultado da execução ainda não foi confirmado. O
                      ambiente permanece bloqueado para evitar execução
                      duplicada.
                    </p>
                  ) : null}
                  <RunBody
                    key={pending.id}
                    run={pending}
                    projectId={projectId}
                    environmentName={environment!.name}
                    {...runActions}
                  />
                </div>
              ) : (
                <>
                  {state.environments.length > 1 ||
                  (!environment && connections.length > 1) ||
                  requiredVariables.length ? (
                    <div className={styles.heroFields}>
                      {state.environments.length > 1 ? (
                        <label>
                          Ambiente
                          <select
                            value={selected}
                            onChange={(e) => selectEnvironment(e.target.value)}
                          >
                            <option value="" disabled>
                              Escolha o ambiente
                            </option>
                            {state.environments.map((env) => (
                              <option key={env.id} value={env.id}>
                                {env.name} · {env.connection.accountId} ·{" "}
                                {env.connection.region}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : null}
                      {!environment && connections.length > 1 ? (
                        <label>
                          Conta AWS
                          <select
                            value={selectedConnectionId}
                            onChange={(e) => {
                              setSelectedConnectionId(e.target.value);
                              setInputValues({});
                              setVariables("{}");
                            }}
                          >
                            <option value="" disabled>
                              Escolha a conta
                            </option>
                            {connections.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.accountId} · {c.region}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : null}
                      {requiredVariables.map((variable) => (
                        <label key={variable.name}>
                          {variable.name}
                          <input
                            type={variable.sensitive ? "password" : "text"}
                            autoComplete="off"
                            value={inputValues[variable.name] ?? ""}
                            placeholder={
                              environment?.hasResources
                                ? "Manter o valor salvo"
                                : variable.type === "string"
                                  ? "Valor obrigatório"
                                  : `Valor ${variable.type} em JSON`
                            }
                            onChange={(event) =>
                              setInputValues((values) => ({
                                ...values,
                                [variable.name]: event.target.value,
                              }))
                            }
                          />
                        </label>
                      ))}
                    </div>
                  ) : null}
                  {latest?.status === "FAILED" ? (
                    <p className={styles.heroError}>{failureMessage(latest)}</p>
                  ) : null}
                  {environment?.needsReview ? (
                    <p className={styles.heroError}>
                      Uma execução pode ter alterado parte dos recursos.{" "}
                      <button
                        type="button"
                        className={styles.linkButton}
                        onClick={() => openSettings("infra")}
                      >
                        Revisar o estado
                      </button>
                    </p>
                  ) : null}
                  {selectedArtifact && connection ? (
                    <p className={styles.footnote}>
                      <button
                        type="button"
                        className={styles.linkButton}
                        disabled={
                          busy ||
                          (state.environments.length > 1 && !environment)
                        }
                        onClick={() => void deploy(connection.id, true)}
                      >
                        Gerar plano Terraform
                      </button>
                      {selectedArtifact.containerArtifact
                        ? " A prévia prepara o ECR e compila a imagem no CodeBuild antes do plano. A AWS cobra pelo uso."
                        : showingSite
                          ? " A prévia inclui a compilação no CodeBuild, que pode gerar cobrança."
                          : null}
                    </p>
                  ) : null}
                  <p className={styles.footnote}>
                    {!selectedArtifact ? (
                      "Gere e valide o Terraform do projeto para liberar o deploy."
                    ) : !connection ? (
                      state.environments.length > 1 && !environment ? (
                        "Escolha o ambiente para continuar."
                      ) : (
                        <>
                          Conecte uma conta AWS para habilitar o deploy.{" "}
                          <button
                            type="button"
                            className={styles.linkButton}
                            onClick={() => openSettings("connections")}
                          >
                            Conectar conta
                          </button>
                        </>
                      )
                    ) : (
                      `Ao fazer deploy, você autoriza a criação ou atualização de recursos ${showingSite || selectedArtifact.containerArtifact ? "e o build no CodeBuild " : ""}na conta acima${showingSite && buildChanged ? ", com o build personalizado das configurações" : ""}. A AWS cobra pelo uso. Exclusões e substituições exigem revisão.`
                    )}
                  </p>
                </>
              )}
            </section>
            {environment ? (
              <section
                className={styles.historySection}
                aria-labelledby="history"
              >
                <h2 id="history">
                  Execuções
                  {state.environments.length > 1 ? (
                    <span> · {environment.name}</span>
                  ) : null}
                </h2>
                <RunHistory
                  projectId={projectId}
                  runs={environment.runs.filter((run) => run !== pending)}
                  environmentName={environment.name}
                  {...runActions}
                />
              </section>
            ) : null}
          </>
        ) : null}
        {state?.enabled ? (
          <DeploymentSettings
            open={settingsOpen}
            focus={settingsFocus}
            onClose={() => setSettingsOpen(false)}
            alerts={settingsOpen ? alerts : null}
            state={state}
            environment={environment}
            busy={busy}
            pending={!!pending}
            build={{ rootDirectory, buildCommand, outputDirectory }}
            onBuildChange={(next) => {
              if (next.rootDirectory !== undefined)
                setRootDirectory(next.rootDirectory);
              if (next.buildCommand !== undefined)
                setBuildCommand(next.buildCommand);
              if (next.outputDirectory !== undefined)
                setOutputDirectory(next.outputDirectory);
              setBuildChanged(true);
            }}
            consoleConnection={connectFirst ? null : consoleConnection}
            ssoConnection={
              <SsoConnection
                key={reconnect?.id ?? "new"}
                projectId={projectId}
                reconnect={reconnect}
                demo={state.demo ?? false}
                onChanged={() => reload()}
                onDone={() => setReconnect(null)}
              />
            }
            reconnecting={!!reconnect}
            resuming={!!consoleResume}
            onResume={setConsoleResume}
            onReconnect={setReconnect}
            onVerify={(c) =>
              void act(async () => {
                await deploymentMutation(
                  projectId,
                  `/connections/${c.id}/verify`,
                );
              })
            }
            onTemplate={(c) => void act(() => downloadTemplate(c.id))}
            onManualConnect={(event) => void connect(event)}
            selected={selected}
            onSelect={selectEnvironment}
            workflow={showingSite ? "site" : "infrastructure"}
            onWorkflowChange={(kind) =>
              setWorkflowOverride({ artifactId: artifact, kind })
            }
            onCreateEnvironment={(event) => void createEnvironment(event)}
            artifact={artifact}
            onArtifactChange={setArtifact}
            variables={variables}
            onVariablesChange={setVariables}
            onPlan={(operation) => void plan(operation)}
          />
        ) : null}
      </main>
    </div>
  );
}
