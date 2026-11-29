"use client";

import { useEffect, useRef, type FormEvent, type ReactNode } from "react";
import { Download, X } from "lucide-react";
import {
  usableConnection,
  type AwsConnection,
  type DeploymentEnvironment,
  type DeploymentState,
} from "../../infrastructure/deployments/deployments-client";
import styles from "./deployments.module.css";

export type SettingsSection =
  "build" | "connections" | "environments" | "infra";

export type BuildSettings = {
  rootDirectory: string;
  buildCommand: string;
  outputDirectory: string;
};

/**
 * Side sheet with everything that is not "publish": build overrides, AWS
 * connections, environments and the Terraform plan/destroy controls.
 */
export function DeploymentSettings({
  open,
  focus,
  onClose,
  alerts,
  state,
  environment,
  busy,
  pending,
  build,
  onBuildChange,
  consoleConnection,
  ssoConnection,
  reconnecting,
  resuming,
  onResume,
  onReconnect,
  onVerify,
  onTemplate,
  onManualConnect,
  selected,
  onSelect,
  workflow,
  onWorkflowChange,
  onCreateEnvironment,
  artifact,
  onArtifactChange,
  variables,
  onVariablesChange,
  onPlan,
}: {
  open: boolean;
  focus: SettingsSection;
  onClose: () => void;
  alerts: ReactNode;
  state: DeploymentState;
  environment: DeploymentEnvironment | undefined;
  busy: boolean;
  /** An operation is in flight; the API rejects new plans until it ends. */
  pending: boolean;
  build: BuildSettings;
  onBuildChange: (next: Partial<BuildSettings>) => void;
  consoleConnection: ReactNode;
  ssoConnection: ReactNode;
  reconnecting: boolean;
  resuming: boolean;
  onResume: (connection: AwsConnection) => void;
  onReconnect: (connection: AwsConnection) => void;
  onVerify: (connection: AwsConnection) => void;
  onTemplate: (connection: AwsConnection) => void;
  onManualConnect: (event: FormEvent<HTMLFormElement>) => void;
  selected: string;
  onSelect: (id: string) => void;
  workflow: "infrastructure" | "site";
  onWorkflowChange: (next: "infrastructure" | "site") => void;
  onCreateEnvironment: (event: FormEvent<HTMLFormElement>) => void;
  artifact: string;
  onArtifactChange: (id: string) => void;
  variables: string;
  onVariablesChange: (value: string) => void;
  onPlan: (operation: "DEPLOY" | "DESTROY") => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      element.showModal();
      element
        .querySelector(`#settings-${focus}`)
        ?.scrollIntoView({ block: "start" });
    }
    if (!open && element.open) element.close();
  }, [open, focus]);
  const usable = state.connections.filter(usableConnection);
  return (
    <dialog
      ref={dialog}
      className={styles.sheet}
      aria-labelledby="settings-title"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={styles.sheetContent}>
        <header className={styles.sheetHeader}>
          <h2 id="settings-title">Configurações do deploy</h2>
          <button
            type="button"
            className="icon-btn icon-btn-sm icon-btn-ghost"
            aria-label="Fechar configurações"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>
        {alerts}

        <section id="settings-build" className={styles.sheetSection}>
          <h3>Tipo de deploy</h3>
          <div className={styles.tabs} role="group" aria-label="Tipo de deploy">
            <button
              type="button"
              aria-pressed={workflow === "infrastructure"}
              onClick={() => onWorkflowChange("infrastructure")}
            >
              Infraestrutura
            </button>
            <button
              type="button"
              aria-pressed={workflow === "site"}
              onClick={() => onWorkflowChange("site")}
            >
              Site estático
            </button>
          </div>
          {workflow === "site" ? (
            <>
              <h3>Build do site</h3>
              <p className={styles.help}>
                Na primeira publicação, detectamos a configuração. Nas próximas,
                reutilizamos a do ambiente. Preencha só o que quiser substituir.
              </p>
              <div className={styles.form}>
                <label>
                  Pasta do frontend
                  <input
                    value={build.rootDirectory}
                    onChange={(e) =>
                      onBuildChange({ rootDirectory: e.target.value })
                    }
                    placeholder=". ou apps/web"
                  />
                </label>
                <label>
                  Pasta de saída
                  <input
                    value={build.outputDirectory}
                    onChange={(e) =>
                      onBuildChange({ outputDirectory: e.target.value })
                    }
                    placeholder="Detectar automaticamente"
                  />
                </label>
                <label className={styles.wide}>
                  Comando de build
                  <input
                    value={build.buildCommand}
                    onChange={(e) =>
                      onBuildChange({ buildCommand: e.target.value })
                    }
                    placeholder="Detectar automaticamente"
                  />
                </label>
              </div>
            </>
          ) : (
            <p className={styles.help}>
              Aplica o Terraform validado do projeto. Para compilar e publicar
              um frontend com S3 e CloudFront, escolha Site estático.
            </p>
          )}
        </section>

        <section id="settings-connections" className={styles.sheetSection}>
          <h3>Contas AWS</h3>
          <p className={styles.help}>
            O acesso usa credenciais temporárias e só as permissões que você
            conceder.
          </p>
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
                      onClick={() => onResume(connection)}
                    >
                      Retomar autorização
                    </button>
                  ) : null
                ) : connection.authMode === "SSO" ? (
                  <button
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() => onReconnect(connection)}
                  >
                    Reconectar SSO
                  </button>
                ) : (
                  <button
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() => onTemplate(connection)}
                  >
                    <Download size={15} /> Template
                  </button>
                )}
                <button
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => onVerify(connection)}
                >
                  Verificar acesso
                </button>
              </div>
            </div>
          ))}
          {consoleConnection ? (
            <details open={resuming ? true : undefined}>
              <summary>
                {usable.length
                  ? "Conectar outra conta pelo login da AWS"
                  : "Conectar pelo login da AWS"}
              </summary>
              {consoleConnection}
            </details>
          ) : null}
          <details open={reconnecting ? true : undefined}>
            <summary>Entrar pelo SSO da empresa</summary>
            {ssoConnection}
          </details>
          <details>
            <summary>Conexão manual com role (avançado)</summary>
            <p className={styles.help}>
              Baixe o template, crie a stack no CloudFormation da sua conta e
              depois verifique o acesso aqui. Se outra conexão já configurou o
              provedor OIDC do infrAI nessa conta, marque
              OidcProviderAlreadyExists como true nos parâmetros da stack.
            </p>
            <form className={styles.form} onSubmit={onManualConnect}>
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
                  Escolha na AWS uma policy com as permissões dos recursos que
                  pretende gerenciar. Revise o template antes de criar a stack.
                </small>
              </label>
              <button className="btn btn-primary" disabled={busy}>
                Preparar conexão e baixar template
              </button>
            </form>
          </details>
        </section>

        <section id="settings-environments" className={styles.sheetSection}>
          <h3>Ambientes</h3>
          <p className={styles.help}>
            Cada ambiente tem seu próprio site, estado e histórico.
          </p>
          {state.environments.length ? (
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
                  onClick={() => onSelect(env.id)}
                >
                  {env.name}
                </button>
              ))}
            </div>
          ) : null}
          <details open={!state.environments.length && !!usable.length}>
            <summary>Criar ambiente</summary>
            <form className={styles.form} onSubmit={onCreateEnvironment}>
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
                  {usable.map((connection) => (
                    <option key={connection.id} value={connection.id}>
                      {connection.accountId} · {connection.region}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="btn btn-primary"
                disabled={busy || !usable.length}
              >
                Criar ambiente
              </button>
            </form>
          </details>
        </section>

        {environment ? (
          <section id="settings-infra" className={styles.sheetSection}>
            <h3>Infraestrutura · {environment.name}</h3>
            {environment.needsReview ? (
              <p className={styles.notice}>
                Uma execução pode ter alterado parte dos recursos. Gere um novo
                plano para consultar o estado atual antes de continuar.
              </p>
            ) : (
              <p className={styles.help}>
                Pacote usado ao publicar e nos planos manuais. Por padrão, o
                mais recente.
              </p>
            )}
            <div className={styles.deployForm}>
              <label>
                Pacote validado
                <select
                  value={artifact}
                  onChange={(event) => onArtifactChange(event.target.value)}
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
              <label>
                Variáveis do Terraform
                <textarea
                  rows={4}
                  spellCheck={false}
                  value={variables}
                  onChange={(event) => onVariablesChange(event.target.value)}
                  aria-describedby="variables-help"
                />
              </label>
              <p id="variables-help" className={styles.help}>
                Objeto JSON com os valores exigidos pelo pacote. A região é a da
                conexão. Os valores são criptografados e não aparecem no
                histórico.
              </p>
              {pending ? (
                <p className={styles.help}>
                  Há uma execução em andamento neste ambiente. Conclua ou
                  cancele antes de gerar outro plano.
                </p>
              ) : null}
              {state.artifacts.find(({ id }) => id === artifact)
                ?.containerArtifact ? (
                <p className={styles.help}>
                  A prévia prepara o ECR e compila a imagem antes do plano.
                </p>
              ) : null}
              <button
                className="btn btn-secondary"
                disabled={busy || pending || !artifact}
                onClick={() => onPlan("DEPLOY")}
              >
                Gerar plano para revisão manual
              </button>
            </div>
            {environment.hasResources || environment.needsReview ? (
              <div className={styles.dangerZone}>
                <div>
                  <strong>Remover o site</strong>
                  <p className={styles.help}>
                    Gera um plano de remoção para você revisar. Nada é apagado
                    antes da sua aprovação.
                  </p>
                </div>
                <button
                  className={`btn btn-secondary ${styles.danger}`}
                  disabled={busy || pending}
                  onClick={() => onPlan("DESTROY")}
                >
                  Planejar remoção
                </button>
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
    </dialog>
  );
}
