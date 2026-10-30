"use client";
import { useEffect, useState, useRef, type FormEvent } from "react";
import {
  apiRequest,
  errorMessage,
} from "../../infrastructure/agent/api-client";
import {
  deploymentPath,
  type AwsConnection,
} from "../../infrastructure/deployments/deployments-client";
import styles from "./deployments.module.css";

type Authorization = {
  id: string;
  verificationUrl: string;
  userCode: string;
  intervalSeconds: number;
  expiresAt: string;
};
type Account = { id: string; name: string };
export function SsoConnection({
  projectId,
  reconnect,
  onChanged,
  onDone,
  demo = false,
}: {
  projectId: string;
  demo?: boolean;
  reconnect?: AwsConnection | null;
  onChanged: () => Promise<void>;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(!!reconnect);
  const [auth, setAuth] = useState<Authorization | null>(null);
  const [phase, setPhase] = useState<"idle" | "pending" | "choose">("idle");
  const [interval, setIntervalSeconds] = useState(5),
    [pollTick, setPollTick] = useState(0);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [accounts, setAccounts] = useState<Account[]>([]),
    [account, setAccount] = useState(reconnect?.accountId ?? "");
  const [roles, setRoles] = useState<string[]>([]),
    [role, setRole] = useState(reconnect?.ssoRoleName ?? "");
  const [accountPage, setAccountPage] = useState<string | null>(null),
    [rolePage, setRolePage] = useState<string | null>(null);
  const [ssoRegion, setSsoRegion] = useState(
    reconnect?.ssoSession?.region ?? "",
  );
  const [region, setRegion] = useState(reconnect?.region ?? ""),
    [confirmed, setConfirmed] = useState(false);
  const inFlight = useRef(false);
  const post = <T,>(path: string, body: unknown = {}, signal?: AbortSignal) =>
    apiRequest<T>(`${deploymentPath(projectId)}/sso${path}`, {
      method: "POST",
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
  async function act(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(errorMessage(cause, "Não foi possível concluir a conexão SSO."));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await act(async () => {
      const result = await post<Authorization>("/start", {
        startUrl: form.get("startUrl"),
        region: ssoRegion,
        ...(reconnect ? { reconnectId: reconnect.id } : {}),
      });
      const url = new URL(result.verificationUrl);
      if (
        url.protocol !== "https:" ||
        !/(?:\.amazonaws\.com|\.awsapps\.com|\.signin\.aws)$/.test(url.hostname)
      )
        throw new Error(
          "A AWS retornou um endereço de autorização inesperado.",
        );
      setAuth(result);
      setIntervalSeconds(result.intervalSeconds);
      setPhase("pending");
    });
  }
  useEffect(() => {
    if (!auth || phase !== "pending") return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void post<{ status: string; intervalSeconds: number }>(
        `/${auth.id}/poll`,
        {},
        controller.signal,
      )
        .then((result) => {
          if (controller.signal.aborted) return;
          if (result.status === "GRANTED" || result.status === "CONNECTED")
            setPhase("choose");
          else if (result.status === "PENDING") {
            setIntervalSeconds(result.intervalSeconds);
            setPollTick((tick) => tick + 1);
          } else {
            setError(
              result.status === "DENIED"
                ? "A autorização foi recusada na AWS. Você pode iniciar outro login."
                : "O login expirou. Inicie a conexão novamente.",
            );
            setPhase("idle");
            setAuth(null);
          }
        })
        .catch((cause) => {
          if (!controller.signal.aborted) {
            setError(
              errorMessage(
                cause,
                "Não foi possível verificar o login. Tente verificar novamente.",
              ),
            );
          }
        });
    }, interval * 1000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // The request helper captures only projectId; pollTick schedules the next allowed poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, auth, phase, interval, pollTick]);
  useEffect(() => {
    if (!auth || phase !== "choose") return;
    const controller = new AbortController();
    void post<{ accounts: Account[]; nextToken: string | null }>(
      `/${auth.id}/accounts`,
      {},
      controller.signal,
    )
      .then((result) => {
        if (!controller.signal.aborted) {
          setAccounts(result.accounts);
          setAccountPage(result.nextToken);
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setError(errorMessage(cause, "Não foi possível listar suas contas."));
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, auth, phase]);
  useEffect(() => {
    if (!auth || phase !== "choose" || !account) return;
    const controller = new AbortController();
    setRoles([]);
    setRolePage(null);
    void post<{ roles: string[]; nextToken: string | null }>(
      `/${auth.id}/accounts/${account}/roles`,
      {},
      controller.signal,
    )
      .then((result) => {
        if (!controller.signal.aborted) {
          setRoles(result.roles);
          setRolePage(result.nextToken);
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setError(errorMessage(cause, "Não foi possível listar os perfis."));
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, auth, phase, account]);
  async function cancel() {
    await act(async () => {
      if (auth) await post(`/${auth.id}/cancel`);
      setAuth(null);
      setPhase("idle");
      setAccounts([]);
      setRoles([]);
      setOpen(false);
      onDone();
    });
  }
  async function connect(event: FormEvent) {
    event.preventDefault();
    if (!auth) return;
    await act(async () => {
      try {
        await post(`/${auth.id}/connect`, {
          accountId: account,
          roleName: role,
          region,
          confirmStateBucket: confirmed,
        });
        setAuth(null);
        setPhase("idle");
        setOpen(false);
        onDone();
      } finally {
        await onChanged();
      }
    });
  }
  if (!open)
    return (
      <button className="btn btn-primary" onClick={() => setOpen(true)}>
        Conectar com AWS SSO
      </button>
    );
  return (
    <div className={styles.sso}>
      <h3>{reconnect ? "Reconectar AWS SSO" : "Conectar com AWS SSO"}</h3>
      <p className={styles.help}>
        Use o portal do AWS IAM Identity Center da sua organização. O login e a
        senha são informados somente no site da AWS.
      </p>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
      {phase === "idle" ? (
        <form className={styles.form} onSubmit={(event) => void start(event)}>
          <label className={styles.wide}>
            URL do portal SSO
            <input
              name="startUrl"
              type="url"
              required
              placeholder="https://sua-organizacao.awsapps.com/start"
              defaultValue={reconnect?.ssoSession?.startUrl ?? ""}
            />
          </label>
          <label>
            Região do Identity Center
            <input
              required
              value={ssoRegion}
              onChange={(event) => setSsoRegion(event.target.value)}
              placeholder="Ex.: us-east-1"
            />
          </label>
          <button className="btn btn-primary" disabled={busy}>
            Preparar login na AWS
          </button>
        </form>
      ) : null}
      {phase === "pending" && auth ? (
        <div className={styles.ssoSteps}>
          {demo ? (
            <button
              className="btn btn-primary"
              type="button"
              onClick={() =>
                void act(async () => {
                  await post(`/${auth.id}/demo-authorize`);
                  setPollTick((tick) => tick + 1);
                })
              }
            >
              Autorizar demonstração SSO
            </button>
          ) : (
            <a
              className="btn btn-primary"
              href={auth.verificationUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Continuar na AWS ↗
            </a>
          )}
          <p role="status">
            Aguardando sua autorização na AWS. Depois volte a esta página para
            selecionar a conta e o perfil.
          </p>
          <p className={styles.help}>
            Se a AWS solicitar um código de confirmação, use{" "}
            <strong>{auth.userCode}</strong>.
          </p>
          {error ? (
            <button
              className="btn btn-secondary"
              onClick={() => {
                setError("");
                setPollTick((tick) => tick + 1);
              }}
            >
              Verificar login novamente
            </button>
          ) : null}
        </div>
      ) : null}
      {phase === "choose" && auth ? (
        <form
          className={styles.deployForm}
          onSubmit={(event) => void connect(event)}
        >
          <label>
            Conta AWS
            <select
              required
              value={account}
              onChange={(event) => {
                setAccount(event.target.value);
                setRole("");
              }}
              disabled={!!reconnect}
            >
              <option value="" disabled>
                Selecione uma conta autorizada
              </option>
              {reconnect &&
              !accounts.some((item) => item.id === reconnect.accountId) ? (
                <option value={reconnect.accountId}>
                  {reconnect.accountId}
                </option>
              ) : null}
              {accounts.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.name} · {item.id}
                </option>
              ))}
            </select>
          </label>
          {accountPage ? (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const page = await post<{
                    accounts: Account[];
                    nextToken: string | null;
                  }>(`/${auth.id}/accounts`, { nextToken: accountPage });
                  setAccounts((all) => [...all, ...page.accounts]);
                  setAccountPage(page.nextToken);
                })
              }
            >
              Carregar mais contas
            </button>
          ) : null}
          <label>
            Perfil de acesso
            <select
              required
              value={role}
              onChange={(event) => setRole(event.target.value)}
              disabled={!account || !!reconnect}
            >
              <option value="" disabled>
                Selecione um perfil
              </option>
              {reconnect?.ssoRoleName &&
              !roles.includes(reconnect.ssoRoleName) ? (
                <option value={reconnect.ssoRoleName}>
                  {reconnect.ssoRoleName}
                </option>
              ) : null}
              {roles.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          {rolePage ? (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const page = await post<{
                    roles: string[];
                    nextToken: string | null;
                  }>(`/${auth.id}/accounts/${account}/roles`, {
                    nextToken: rolePage,
                  });
                  setRoles((all) => [...all, ...page.roles]);
                  setRolePage(page.nextToken);
                })
              }
            >
              Carregar mais perfis
            </button>
          ) : null}
          <label>
            Região dos recursos
            <input
              required
              value={region}
              disabled={!!reconnect}
              onChange={(event) => setRegion(event.target.value)}
              placeholder="Ex.: sa-east-1"
            />
          </label>
          <label className={styles.checkbox}>
            <input
              type="checkbox"
              required
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            {reconnect
              ? "Autorizo usar novamente esse perfil na conexão existente."
              : "Autorizo criar um bucket privado e versionado nessa conta para guardar o estado Terraform. Ele gera cobrança de armazenamento conforme o uso."}
          </label>
          <p className={styles.help}>
            O perfil precisa permitir preparar o bucket de estado e gerenciar os
            recursos do projeto. O infrAI respeita as permissões concedidas pela
            sua organização.
          </p>
          <button
            className="btn btn-primary"
            disabled={busy || !account || !role || !confirmed}
          >
            {busy
              ? "Preparando conexão…"
              : reconnect
                ? "Reconectar perfil"
                : "Conectar conta e preparar estado"}
          </button>
        </form>
      ) : null}
      <button
        className="btn btn-secondary"
        disabled={busy}
        onClick={() => void cancel()}
      >
        Cancelar conexão
      </button>
    </div>
  );
}
