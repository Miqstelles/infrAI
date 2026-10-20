"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import {
  ArrowRight,
  Check,
  GitBranch,
  LoaderCircle,
  Lock,
  Search,
} from "lucide-react";
import {
  apiRequest,
  errorMessage,
} from "../../infrastructure/agent/api-client";
import { useRequiredSession } from "../auth/auth-provider";
import { GitHubIcon } from "../brand/github-icon";
import { FlowHeader } from "../flow/flow-header";
import { FullScreenStatus } from "../ui/full-screen-status";
import { useGitHubConnection } from "./use-github-connection";
import styles from "./code.module.css";

type Callback = { connected: boolean; account?: string };

type PickerProps = {
  callback: Callback;
  embedded?: boolean | undefined;
  onStarted?: ((projectId: string) => void) | undefined;
};

export function RepositoryPicker({
  callback,
  embedded,
  onStarted,
}: PickerProps) {
  const session = useRequiredSession();
  if (!session) return <FullScreenStatus />;
  return (
    <Picker
      session={session}
      callback={callback}
      embedded={embedded}
      onStarted={onStarted}
    />
  );
}

function Picker({
  session,
  callback,
  embedded,
  onStarted,
}: PickerProps & { session: Session }) {
  const router = useRouter();
  const github = useGitHubConnection(session, callback);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [consent, setConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const repositories = useMemo(
    () => github.repositories ?? [],
    [github.repositories],
  );
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return term
      ? repositories.filter((item) =>
          item.fullName.toLowerCase().includes(term),
        )
      : repositories;
  }, [query, repositories]);
  // Only a repository the user can see may be selected.
  const selected =
    filtered.find((item) => item.id === selectedId) ?? filtered[0];
  const connected = (github.installations?.length ?? 0) > 0;

  async function startIndexing() {
    if (!selected || !github.installationId || submitting) return;
    if (!consent) {
      setError("Autorize a leitura do código para continuar.");
      return;
    }
    setSubmitting(true);
    setError("");
    let projectId: string | null = null;
    try {
      const project = await apiRequest<{ id: string }>("/projects", {
        method: "POST",
        body: JSON.stringify({
          name: selected.name,
          origin: "EXISTING_CODEBASE",
          description: `Repositório ${selected.fullName} importado do GitHub (branch ${selected.defaultBranch}).`,
        }),
      });
      projectId = project.id;
      await apiRequest(
        `/integrations/github/projects/${project.id}/repository`,
        {
          method: "POST",
          body: JSON.stringify({
            installationId: github.installationId,
            repositoryId: selected.id,
          }),
        },
      );
      await apiRequest(
        `/projects/${project.id}/terraform/inspect`,
        {
          method: "POST",
          body: JSON.stringify({ consentToAnalyzeCode: true }),
        },
        15000,
      );
      if (onStarted) onStarted(project.id);
      else router.push(`/?projeto=${project.id}`);
    } catch (cause) {
      // Do not leave an empty project behind when the repository could not be attached.
      if (projectId)
        await apiRequest(`/projects/${projectId}`, { method: "DELETE" }).catch(
          () => undefined,
        );
      setError(
        errorMessage(
          cause,
          "Não foi possível iniciar a indexação. Tente de novo.",
        ),
      );
      setSubmitting(false);
    }
  }

  return (
    <div className={embedded ? styles.embedded : styles.screen}>
      {!embedded ? (
        <FlowHeader
          brand="mark"
          exitLabel="Cancelar"
          onExit={() => router.push("/")}
        >
          <span className={styles.headerTitle}>Importar repositório</span>
        </FlowHeader>
      ) : null}

      <div className={styles.pickScroll}>
        <div className={styles.pickInner}>
          <div className={styles.pickIntro}>
            <h1>Escolha o repositório</h1>
            <p>
              Vou indexar toda a codebase e seguir direto para a proposta de
              infraestrutura.
            </p>
          </div>

          <div className={styles.repoCard}>
            {github.installations === null ? (
              <div className={styles.cardState} role="status">
                <LoaderCircle size={18} className="spin" aria-hidden="true" />
                Verificando a conexão com o GitHub…
              </div>
            ) : !connected ? (
              <div className={styles.connect}>
                <span className={styles.connectIcon}>
                  <GitHubIcon size={22} />
                </span>
                <div className={styles.connectText}>
                  <strong>Conecte sua conta do GitHub</strong>
                  <p>
                    Autorize o GitHub App do infrAI e escolha quais repositórios
                    ele pode ler. Nada muda no seu código sem um pull request
                    aprovado por você.
                  </p>
                </div>
                {github.error ? (
                  <p className="notice notice-error" role="alert">
                    {github.error}
                  </p>
                ) : null}
                <div className={styles.connectActions}>
                  <button
                    type="button"
                    className="btn btn-dark"
                    disabled={github.connecting}
                    onClick={() => void github.install(false)}
                  >
                    {github.connecting ? (
                      <LoaderCircle
                        size={16}
                        className="spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <GitHubIcon size={16} />
                    )}
                    Conectar GitHub
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={github.connecting}
                    onClick={() => void github.install(true)}
                  >
                    Já instalei o App · Reconectar
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className={styles.repoHead}>
                  <span className={styles.account}>
                    <GitHubIcon size={15} />
                    Conectado como{" "}
                    {github.installations.length > 1 ? (
                      <select
                        className={styles.accountSelect}
                        value={github.installationId}
                        aria-label="Conta do GitHub"
                        onChange={(event) => {
                          github.setInstallationId(event.target.value);
                          setSelectedId("");
                        }}
                      >
                        {github.installations.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.accountLogin}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <b>{github.installation?.accountLogin}</b>
                    )}
                  </span>
                  <button
                    type="button"
                    className={styles.manage}
                    disabled={github.connecting}
                    onClick={() => void github.install(github.needsReconnect)}
                  >
                    {github.needsReconnect ? "Reconectar" : "Gerenciar acesso"}
                  </button>
                </div>
                <div className={styles.searchWrap}>
                  <label className={styles.search}>
                    <Search size={16} aria-hidden="true" />
                    <span className="visually-hidden">Buscar repositório</span>
                    <input
                      placeholder="Buscar repositório"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                    />
                  </label>
                </div>
                <div
                  className={styles.repoList}
                  role="radiogroup"
                  aria-label="Repositórios autorizados"
                >
                  {github.repositories === null ? (
                    <div className={styles.cardState} role="status">
                      <LoaderCircle
                        size={18}
                        className="spin"
                        aria-hidden="true"
                      />
                      Carregando repositórios…
                    </div>
                  ) : filtered.length === 0 ? (
                    <div className={styles.cardState}>
                      {repositories.length === 0
                        ? "Nenhum repositório autorizado. Use “Gerenciar acesso” para liberar pelo menos um."
                        : "Nenhum repositório com esse nome."}
                    </div>
                  ) : (
                    filtered.map((repository) => {
                      const isSelected = repository.id === selected?.id;
                      return (
                        <button
                          key={repository.id}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          className={styles.repoRow}
                          data-selected={isSelected || undefined}
                          onClick={() => setSelectedId(repository.id)}
                        >
                          <span className={styles.radio} aria-hidden="true" />
                          <span className={styles.repoName}>
                            {repository.fullName}
                          </span>
                          <span className={styles.repoMeta}>
                            {repository.private ? (
                              <>
                                <Lock size={12} aria-hidden="true" /> Privado
                              </>
                            ) : (
                              "Público"
                            )}{" "}
                            · {repository.defaultBranch}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
                <label className={styles.consent}>
                  <span className="checkbox">
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(event) => setConsent(event.target.checked)}
                    />
                    <span>
                      <Check size={12} strokeWidth={3} aria-hidden="true" />
                    </span>
                  </span>
                  <span>
                    Autorizo indexar o código e enviar trechos filtrados à IA
                    (Z.ai/GLM) quando o consultor pedir. O código não é
                    executado, e a filtragem pode não remover todos os segredos.
                  </span>
                </label>
                <div className={styles.repoFoot}>
                  <span className={styles.footLabel}>Branch</span>
                  <span
                    className={styles.branch}
                    title="Branch padrão do repositório"
                  >
                    <GitBranch size={14} aria-hidden="true" />
                    {selected?.defaultBranch ?? "—"}
                  </span>
                  <button
                    type="button"
                    className={`btn btn-primary ${styles.indexButton}`}
                    disabled={!selected || submitting || github.loading}
                    onClick={() => void startIndexing()}
                  >
                    {submitting ? (
                      <LoaderCircle
                        size={16}
                        className="spin"
                        aria-hidden="true"
                      />
                    ) : null}
                    Indexar repositório
                    {!submitting ? (
                      <ArrowRight size={16} aria-hidden="true" />
                    ) : null}
                  </button>
                </div>
              </>
            )}
          </div>

          {error || (connected && github.error) ? (
            <p className="notice notice-error" role="alert">
              {error || github.error}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
