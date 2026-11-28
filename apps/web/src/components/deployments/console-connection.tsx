"use client";
import { useState, useEffect, useRef, type FormEvent } from "react";
import {
  apiRequest,
  errorMessage,
} from "../../infrastructure/agent/api-client";
import {
  deploymentPath,
  type AwsConnection,
} from "../../infrastructure/deployments/deployments-client";
import styles from "./deployments.module.css";

type Login = {
  id: string;
  authorizationUrl: string;
  expiresAt: string;
  demoCode?: string;
};
type Identity = { accountId: string; identityArn: string; expiresAt: string };
type Policy = { arn: string; name: string };
const ADMINISTRATOR_ACCESS_ARN = "arn:aws:iam::aws:policy/AdministratorAccess";
const DEFAULT_DEPLOY_REGION = "sa-east-1";
export function ConsoleConnection({
  projectId,
  resume,
  demo,
  onChanged,
  onDone,
  onDeploy,
  onReviewPlan,
}: {
  projectId: string;
  resume: AwsConnection | null;
  demo: boolean;
  onChanged: () => Promise<void>;
  onDone: () => void;
  onDeploy?: ((connectionId: string) => Promise<void>) | undefined;
  onReviewPlan?: ((connectionId: string) => Promise<void>) | undefined;
}) {
  const [login, setLogin] = useState<Login | null>(null),
    [identity, setIdentity] = useState<Identity | null>(null);
  const [code, setCode] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [scope, setScope] = useState<"Local" | "AWS">("Local"),
    [policies, setPolicies] = useState<Policy[]>([]),
    [marker, setMarker] = useState<string | null>(null);
  const [policy, setPolicy] = useState(resume?.executionPolicyArn ?? ""),
    [region, setRegion] = useState(resume?.region ?? DEFAULT_DEPLOY_REGION);
  const resumesCustomPolicy =
    !!resume?.executionPolicyArn &&
    resume.executionPolicyArn !== ADMINISTRATOR_ACCESS_ARN;
  const [customPolicy, setCustomPolicy] = useState(resumesCustomPolicy);
  const executionPolicyArn = customPolicy ? policy : ADMINISTRATOR_ACCESS_ARN;
  const administratorAccess = executionPolicyArn === ADMINISTRATOR_ACCESS_ARN;
  const firstDeploy = !!onDeploy && !customPolicy;
  const active = useRef(false);
  const post = <T,>(
    path: string,
    body: unknown = {},
    signal?: AbortSignal,
    timeout = 60000,
  ) =>
    apiRequest<T>(
      `${deploymentPath(projectId)}/console${path}`,
      {
        method: "POST",
        body: JSON.stringify(body),
        ...(signal ? { signal } : {}),
      },
      timeout,
    );
  async function act(action: () => Promise<void>) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(
        errorMessage(cause, "Não foi possível concluir a autorização AWS."),
      );
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  async function start() {
    await act(async () => {
      const result = await post<Login>(
        "/start",
        resume ? { connectionId: resume.id } : {},
      );
      const url = new URL(result.authorizationUrl);
      if (
        url.protocol !== "https:" ||
        url.hostname !== "us-east-1.signin.aws.amazon.com"
      )
        throw new Error("Endereço de autorização AWS inesperado.");
      setLogin(result);
      setIdentity(null);
      setCode("");
      setScope(
        resume?.executionPolicyArn?.startsWith("arn:aws:iam::aws:")
          ? "AWS"
          : "Local",
      );
      setPolicies([]);
      setMarker(null);
      setPolicy(resume?.executionPolicyArn ?? "");
      setRegion(resume?.region ?? DEFAULT_DEPLOY_REGION);
      setCustomPolicy(resumesCustomPolicy);
    });
  }
  async function exchange(event: FormEvent) {
    event.preventDefault();
    if (!login) return;
    await act(async () => {
      try {
        setIdentity(await post<Identity>(`/${login.id}/exchange`, { code }));
      } finally {
        setCode("");
      }
    });
  }
  useEffect(() => {
    if (!login || !identity || !customPolicy || resume) return;
    const controller = new AbortController();
    void post<{ policies: Policy[]; marker: string | null }>(
      `/${login.id}/policies`,
      { scope },
      controller.signal,
    )
      .then((page) => {
        if (!controller.signal.aborted) {
          setPolicies(page.policies);
          setMarker(page.marker);
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setError(
            errorMessage(cause, "Não foi possível listar as permissões IAM."),
          );
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, login, identity, scope, customPolicy, resume]);
  async function connect(event: FormEvent) {
    event.preventDefault();
    if (!login || !identity || !executionPolicyArn) return;
    const review =
      (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
      "review-plan";
    const startDeployment = firstDeploy
      ? review
        ? onReviewPlan
        : onDeploy
      : undefined;
    await act(async () => {
      try {
        const connection = await post<{ id: string; verified: boolean }>(
          `/${login.id}/connect`,
          {
            executionPolicyArn,
            region,
            confirmDelegation: true,
            ...(administratorAccess
              ? { confirmAdministratorAccess: true }
              : {}),
          },
          undefined,
          120000,
        );
        if (!connection.verified)
          throw new Error("A AWS ainda não confirmou a conexão.");
        if (startDeployment) await startDeployment(connection.id);
        setLogin(null);
        setIdentity(null);
        onDone();
      } finally {
        await onChanged();
      }
    });
  }
  async function cancel() {
    await act(async () => {
      if (login) await post(`/${login.id}/cancel`);
      setLogin(null);
      setIdentity(null);
      setCode("");
      onDone();
    });
  }
  return (
    <div className={styles.sso}>
      <h3>
        {resume ? "Retomar autorização da conta AWS" : "Conectar sua conta AWS"}
      </h3>
      <p className={styles.help}>
        Entre no site da AWS com o acesso que você já usa e cole aqui o código
        temporário de autorização. O infrAI descobre a conta automaticamente e
        não recebe sua senha.
      </p>
      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
      {!login ? (
        <button
          className="btn btn-primary"
          disabled={busy}
          onClick={() => void start()}
        >
          Conectar AWS
        </button>
      ) : null}
      {login && !identity ? (
        <form
          className={styles.deployForm}
          onSubmit={(event) => void exchange(event)}
        >
          {demo ? (
            <p className={styles.notice}>
              Demonstração sem acessar a AWS. Cole{" "}
              <strong>{login.demoCode}</strong> no campo abaixo.
            </p>
          ) : (
            <a
              className="btn btn-primary"
              href={login.authorizationUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Entrar na AWS ↗
            </a>
          )}
          <p className={styles.help}>
            Este fluxo usa o login remoto oficial das ferramentas AWS. Ao
            concluir, a AWS mostra um código único para copiar. Volte a esta
            página e cole o código completo.
          </p>
          <label>
            Código temporário de autorização
            <textarea
              required
              value={code}
              onChange={(event) => setCode(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              rows={3}
            />
          </label>
          <button className="btn btn-primary" disabled={busy || !code.trim()}>
            {busy ? "Verificando…" : "Verificar código e descobrir conta"}
          </button>
        </form>
      ) : null}
      {login && identity ? (
        <form
          className={styles.deployForm}
          onSubmit={(event) => void connect(event)}
        >
          <p className={styles.notice}>
            Conta AWS: <strong>{identity.accountId}</strong>
            <br />
            Região dos recursos: <strong>{region || "A definir"}</strong>
          </p>
          <details open={resumesCustomPolicy || undefined}>
            <summary>Configuração avançada</summary>
            <div className={styles.deployForm}>
              <p className={styles.help}>
                Identidade autenticada: <code>{identity.identityArn}</code>
              </p>
              <label>
                Região dos recursos
                <input
                  required
                  placeholder="Ex.: sa-east-1"
                  disabled={!!resume}
                  value={region}
                  onChange={(event) => setRegion(event.target.value)}
                />
              </label>
              <label className={styles.checkbox}>
                <input
                  type="checkbox"
                  checked={customPolicy}
                  disabled={!!resume}
                  onChange={(event) => {
                    setCustomPolicy(event.target.checked);
                    setError("");
                  }}
                />
                Usar uma policy própria
              </label>
              {customPolicy ? (
                <>
                  <label>
                    Permissões disponíveis
                    <select
                      value={scope}
                      disabled={!!resume}
                      onChange={(event) => {
                        setScope(event.target.value as "Local" | "AWS");
                        setPolicy("");
                        setPolicies([]);
                        setMarker(null);
                      }}
                    >
                      <option value="Local">
                        Policies criadas nesta conta
                      </option>
                      <option value="AWS">Policies gerenciadas pela AWS</option>
                    </select>
                  </label>
                  <label>
                    Policy para a role de implantação
                    <select
                      required
                      value={policy}
                      disabled={!!resume}
                      onChange={(event) => setPolicy(event.target.value)}
                    >
                      <option value="" disabled>
                        Escolha as permissões que deseja conceder
                      </option>
                      {resume?.executionPolicyArn ? (
                        <option value={resume.executionPolicyArn}>
                          {resume.executionPolicyArn.split("/").at(-1)}
                        </option>
                      ) : null}
                      {policies.map((p) => (
                        <option key={p.arn} value={p.arn}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {marker ? (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          const page = await post<{
                            policies: Policy[];
                            marker: string | null;
                          }>(`/${login.id}/policies`, { scope, marker });
                          setPolicies((all) => [...all, ...page.policies]);
                          setMarker(page.marker);
                        })
                      }
                    >
                      Carregar mais policies
                    </button>
                  ) : null}
                </>
              ) : null}
            </div>
          </details>
          <p className={styles.help}>
            {administratorAccess
              ? "Ao confirmar, você concede ao infrAI acesso administrativo a toda esta conta AWS, inclusive ao IAM."
              : "Ao confirmar, você autoriza a conexão com as permissões selecionadas."}{" "}
            A conexão cria um bucket privado de estado. A AWS cobra pelo uso.
          </p>
          {firstDeploy ? (
            <p className={styles.help}>
              Você pode iniciar o deploy ou gerar um plano para revisar antes de
              aplicar. Exclusões e substituições exigem revisão do plano.
            </p>
          ) : null}
          <button
            className="btn btn-primary"
            disabled={busy || !executionPolicyArn || !region.trim()}
          >
            {busy
              ? firstDeploy
                ? "Preparando deploy…"
                : "Preparando autorização…"
              : firstDeploy
                ? "Autorizar acesso administrativo e fazer deploy"
                : administratorAccess
                  ? "Autorizar acesso administrativo"
                  : "Autorizar conexão"}
          </button>
          {firstDeploy && onReviewPlan ? (
            <button
              type="submit"
              value="review-plan"
              className="btn btn-secondary"
              disabled={busy || !region.trim()}
            >
              Autorizar acesso administrativo e gerar plano Terraform
            </button>
          ) : null}
        </form>
      ) : null}
      {login ? (
        <button
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => void cancel()}
        >
          Cancelar login
        </button>
      ) : null}
    </div>
  );
}
