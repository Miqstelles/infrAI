"use client";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import {
  Download,
  ExternalLink,
  LoaderCircle,
  ArrowLeft,
  Check,
} from "lucide-react";
import {
  apiRequest,
  errorMessage,
  type ProjectDetail,
} from "../../infrastructure/agent/api-client";
import {
  latestCodebase,
  prepareCodebase,
  publishCodebase,
  type CodebaseArtifact,
  type ScaffoldStack,
} from "../../infrastructure/codebase/codebase-client";
import { useRequiredSession } from "../auth/auth-provider";
import { useGitHubConnection } from "../code/use-github-connection";
import { GitHubIcon } from "../brand/github-icon";
import { FullScreenStatus } from "../ui/full-screen-status";
import { FlowHeader } from "../flow/flow-header";
import { createZip, downloadBlob } from "../../lib/zip";
import styles from "./codebase.module.css";

const DEFAULT_STACK: ScaffoldStack = {
  frontend: "next",
  backend: "hono",
  runtime: "node",
  database: "postgres",
  orm: "prisma",
  auth: "better-auth",
};
const CHOICES = {
  frontend: {
    label: "Frontend",
    items: [
      ["next", "Next.js"],
      ["tanstack-router", "TanStack Router"],
      ["react-router", "React Router"],
      ["nuxt", "Nuxt"],
      ["svelte", "SvelteKit"],
    ],
  },
  backend: {
    label: "Backend",
    items: [
      ["hono", "Hono"],
      ["express", "Express"],
      ["fastify", "Fastify"],
      ["elysia", "Elysia"],
      ["self", "API do Next"],
    ],
  },
  runtime: {
    label: "Runtime",
    items: [
      ["node", "Node.js"],
      ["bun", "Bun"],
      ["workers", "Workers"],
      ["none", "Integrado ao frontend"],
    ],
  },
  database: {
    label: "Banco de dados",
    items: [
      ["postgres", "PostgreSQL"],
      ["mysql", "MySQL"],
      ["sqlite", "SQLite"],
      ["mongodb", "MongoDB"],
    ],
  },
  orm: {
    label: "ORM",
    items: [
      ["drizzle", "Drizzle"],
      ["prisma", "Prisma"],
    ],
  },
  auth: {
    label: "Autenticação",
    items: [
      ["better-auth", "Better Auth"],
      ["none", "Nenhuma"],
    ],
  },
} as const;
function stackFromDescription(description: string): ScaffoldStack {
  const stack = { ...DEFAULT_STACK };
  for (const key of Object.keys(CHOICES) as (keyof ScaffoldStack)[]) {
    const choice = CHOICES[key];
    const label = description
      .match(new RegExp(`${choice.label}: ([^;\n]+)`))?.[1]
      ?.replace(/\.$/, "");
    const value = choice.items.find(([, name]) => name === label)?.[0];
    if (value) Object.assign(stack, { [key]: value });
  }
  if (stack.backend === "self") stack.runtime = "none";
  return stack;
}
const ERRORS: Record<string, string> = {
  GITHUB_ACCOUNT_CHANGED:
    "Autorize a mesma conta GitHub que você conectou ao projeto.",
  GITHUB_PERMISSIONS_REQUIRED:
    "Aprove Administration e Contents como Read and write na instalação do GitHub App e tente novamente.",
  GITHUB_ACCESS_REJECTED:
    "O GitHub recusou o acesso. Confira as permissões do App e autorize novamente.",
  GITHUB_REPOSITORY_ACCESS_REQUIRED:
    "Autorize o novo repositório nas configurações da instalação do GitHub App e retome a entrega. Para inclusão automática, o App precisa de GitHub App installation repository access: write.",
  REPOSITORY_CONFLICT:
    "Já existe um repositório com esse nome ou o destino mudou. Nenhum arquivo existente foi substituído.",
  REPOSITORY_CHANGED:
    "O repositório mudou durante a publicação. Confira o GitHub antes de tentar novamente.",
  PUBLICATION_INTERRUPTED:
    "A publicação foi interrompida. Autorize novamente para retomar a mesma entrega.",
};
export function CodebaseScreen({ projectId }: { projectId: string }) {
  const session = useRequiredSession();
  return session ? (
    <Codebase projectId={projectId} session={session} />
  ) : (
    <FullScreenStatus />
  );
}
function Codebase({
  projectId,
  session,
}: {
  projectId: string;
  session: Session;
}) {
  const router = useRouter();
  const github = useGitHubConnection(session, { connected: false });
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [artifact, setArtifact] = useState<CodebaseArtifact | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"prepare" | "publish" | null>(null);
  const [repositoryName, setRepositoryName] = useState("");
  const [isPrivate, setPrivate] = useState(true);
  const [stack, setStack] = useState<ScaffoldStack>(DEFAULT_STACK);
  const [consent, setConsent] = useState(false);
  const [activePath, setActivePath] = useState("package.json");
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    let active = true;
    const publication = new URLSearchParams(window.location.search).get(
      "publication",
    );
    if (publication === "cancelled")
      setError(
        "A autorização do GitHub foi cancelada. A codebase continua disponível para revisão.",
      );
    else if (publication === "failed")
      setError(
        "Não foi possível concluir a publicação. Confira o aviso da entrega e autorize novamente.",
      );
    void Promise.all([
      apiRequest<ProjectDetail>(`/projects/${projectId}`),
      latestCodebase(projectId),
    ])
      .then(([project, artifact]) => {
        if (!active) return;
        setProject(project);
        setArtifact(artifact);
        setRepositoryName(
          artifact?.repositoryName ??
            project.name
              .normalize("NFD")
              .replace(/[\u0300-\u036f]/g, "")
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-|-$/g, "")
              .slice(0, 100),
        );
        setStack(artifact?.stack ?? stackFromDescription(project.description));
        setPrivate(artifact?.private ?? true);
      })
      .catch((cause) => {
        if (active)
          setError(
            errorMessage(cause, "Não foi possível carregar a codebase."),
          );
      })
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [projectId]);
  useEffect(() => {
    setConsent(false);
  }, [artifact?.contentHash, editing]);
  useEffect(() => {
    if (artifact?.status !== "PUBLISHING") return;
    let active = true;
    const timer = window.setInterval(() => {
      void latestCodebase(projectId)
        .then((value) => {
          if (active) setArtifact(value);
        })
        .catch(() => undefined);
    }, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [artifact?.status, projectId]);
  async function generate(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy("prepare");
    try {
      const next = await prepareCodebase(projectId, {
        installationId: github.installationId,
        repositoryName,
        private: isPrivate,
        stack,
      });
      setArtifact(next);
      setEditing(false);
      setActivePath("package.json");
    } catch (cause) {
      setError(errorMessage(cause, "Não foi possível gerar a codebase."));
    } finally {
      setBusy(null);
    }
  }
  async function publish() {
    if (!artifact || !consent || busy) return;
    setBusy("publish");
    setError("");
    try {
      const { startUrl } = await publishCodebase(projectId, artifact);
      window.location.assign(startUrl);
    } catch (cause) {
      setError(
        errorMessage(cause, "Não foi possível abrir a autorização do GitHub."),
      );
      setBusy(null);
    }
  }
  const file =
    artifact?.files.find((file) => file.path === activePath) ??
    artifact?.files[0];
  const published = artifact?.status === "PUBLISHED";
  const publishing = artifact?.status === "PUBLISHING" && !artifact.canRetry;
  if (!loaded) return <FullScreenStatus label="Carregando a codebase…" />;
  return (
    <div className={styles.page}>
      <FlowHeader
        exitLabel="Voltar à proposta"
        onExit={() => router.push(`/projetos/${projectId}`)}
      >
        Entrega do projeto
      </FlowHeader>
      <main className={styles.main}>
        <Link href={`/projetos/${projectId}`} className={styles.back}>
          <ArrowLeft size={15} /> {project?.name ?? "Voltar ao projeto"}
        </Link>
        <header className={styles.heading}>
          <h1>
            {published
              ? "Seu projeto está no GitHub"
              : "Crie a base do seu projeto"}
          </h1>
          <p>
            {published
              ? "A codebase inicial foi publicada na conta conectada."
              : "Escolha a stack, revise os arquivos e publique em um novo repositório da conta conectada."}
          </p>
        </header>
        {error || github.error ? (
          <p className="notice notice-error" role="alert">
            {error || github.error}
          </p>
        ) : null}
        {project?.origin !== "GREENFIELD" ? (
          <p className="notice">
            Esta entrega é para ideias sem código. A entrega do seu repositório
            está na proposta.
          </p>
        ) : !artifact || editing ? (
          <form
            onSubmit={(event) => void generate(event)}
            className={styles.form}
          >
            <div className={styles.formTitle}>
              <h2>Destino no GitHub</h2>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={github.connecting}
                onClick={() =>
                  void github.install(!!github.installations?.length)
                }
              >
                <GitHubIcon size={16} />
                {github.connecting
                  ? "Conectando…"
                  : github.installations?.length
                    ? "Reconectar GitHub"
                    : "Conectar GitHub"}
              </button>
            </div>
            <div className={styles.grid}>
              <label>
                Conta conectada
                <select
                  value={github.installationId}
                  onChange={(e) => github.setInstallationId(e.target.value)}
                  required
                  disabled={github.loading || !!busy}
                >
                  <option value="">Selecione uma conta</option>
                  {github.installations
                    ?.filter((item) => item.status === "ACTIVE")
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.accountLogin}
                        {item.accountType === "ORGANIZATION"
                          ? " · organização"
                          : ""}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Nome do novo repositório
                <input
                  value={repositoryName}
                  onChange={(e) => setRepositoryName(e.target.value)}
                  pattern="[a-z0-9][a-z0-9-]{0,99}"
                  maxLength={100}
                  required
                  disabled={!!busy}
                  autoComplete="off"
                />
                <span>Use letras minúsculas, números e hífens.</span>
              </label>
              <label>
                Visibilidade
                <select
                  value={isPrivate ? "private" : "public"}
                  onChange={(e) => setPrivate(e.target.value === "private")}
                  disabled={!!busy}
                >
                  <option value="private">Privado</option>
                  <option value="public">Público</option>
                </select>
              </label>
            </div>
            <h2>Stack da codebase inicial</h2>
            <p className={styles.help}>
              Revise as tecnologias antes de gerar. O Better-T-Stack verifica se
              a combinação é compatível.
            </p>
            <div className={styles.grid}>
              {(Object.keys(CHOICES) as (keyof ScaffoldStack)[]).map((key) => (
                <label key={key}>
                  {CHOICES[key].label}
                  <select
                    value={stack[key]}
                    disabled={!!busy}
                    onChange={(e) =>
                      setStack((current) => ({
                        ...current,
                        [key]: e.target.value,
                        ...(key === "backend"
                          ? {
                              runtime:
                                e.target.value === "self"
                                  ? "none"
                                  : current.runtime === "none"
                                    ? "node"
                                    : current.runtime,
                            }
                          : {}),
                      }))
                    }
                  >
                    {CHOICES[key].items.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <p className={styles.help}>
              Você recebe a estrutura inicial da aplicação, com configuração e
              exemplos de variáveis. As funcionalidades do produto e o
              provisionamento da nuvem ficam para as próximas etapas.
            </p>
            <div className={styles.actions}>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!!busy || !github.installationId}
              >
                {busy === "prepare" ? (
                  <LoaderCircle className="spin" size={16} />
                ) : null}
                {busy === "prepare"
                  ? "Gerando codebase…"
                  : "Gerar e revisar codebase"}
              </button>
              {editing ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setEditing(false)}
                >
                  Manter versão anterior
                </button>
              ) : null}
            </div>
          </form>
        ) : (
          <section className={styles.delivery}>
            <div className={styles.destination}>
              <div>
                <h2>
                  {artifact.accountLogin}/{artifact.repositoryName}
                </h2>
                <p>
                  {artifact.private
                    ? "Repositório privado"
                    : "Repositório público"}{" "}
                  · {artifact.files.length} arquivos · Better-T-Stack
                </p>
              </div>
              <div className={styles.actions}>
                <button
                  className="btn btn-secondary"
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      createZip(artifact.files),
                      `${artifact.repositoryName}.zip`,
                    )
                  }
                >
                  <Download size={16} />
                  Baixar ZIP
                </button>
                {!artifact.repositoryUrl && !publishing ? (
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => setEditing(true)}
                  >
                    Alterar stack ou destino
                  </button>
                ) : null}
              </div>
            </div>
            <div className={styles.preview}>
              <nav aria-label="Arquivos da codebase">
                <select
                  aria-label="Arquivo para revisar"
                  value={file?.path ?? ""}
                  onChange={(e) => setActivePath(e.target.value)}
                >
                  {artifact.files.map((file) => (
                    <option key={file.path} value={file.path}>
                      {file.path}
                    </option>
                  ))}
                </select>
              </nav>
              <pre tabIndex={0} aria-label={`Conteúdo de ${file?.path}`}>
                {file?.content}
              </pre>
            </div>
            {artifact.errorCode ? (
              <p className="notice notice-error" role="alert">
                {ERRORS[artifact.errorCode] ??
                  "Não foi possível concluir a publicação. Confira a conexão e tente de novo."}
              </p>
            ) : null}
            {published && artifact.repositoryUrl ? (
              <div className={styles.result} role="status">
                <Check size={20} />
                <p>
                  Codebase publicada. Clone o repositório e siga o README para
                  instalar as dependências e configurar o ambiente.
                </p>
                <a
                  className="btn btn-primary"
                  href={artifact.repositoryUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink size={16} />
                  Ver no GitHub
                </a>
              </div>
            ) : publishing ? (
              <p className="notice" role="status">
                <LoaderCircle size={16} className="spin" /> Publicando no
                GitHub…
              </p>
            ) : (
              <>
                {artifact.repositoryUrl ? (
                  <p className="notice">
                    O repositório já foi criado. A próxima autorização retoma a
                    entrega dos mesmos arquivos.
                  </p>
                ) : null}
                <label className={styles.consent}>
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                    disabled={!!busy}
                  />
                  <span>
                    Revisei os arquivos e autorizo publicar esta codebase em{" "}
                    {artifact.accountLogin}/{artifact.repositoryName}, como
                    repositório {artifact.private ? "privado" : "público"}.
                  </span>
                </label>
                <div className={styles.actions}>
                  <button
                    className="btn btn-primary"
                    disabled={!consent || !!busy}
                    onClick={() => void publish()}
                  >
                    {busy === "publish" ? (
                      <LoaderCircle className="spin" size={16} />
                    ) : (
                      <GitHubIcon size={16} />
                    )}{" "}
                    {artifact.repositoryUrl
                      ? "Autorizar e retomar publicação"
                      : "Autorizar e publicar no GitHub"}
                  </button>
                  <p className={styles.help}>
                    O GitHub confirma a conta antes de publicar.
                  </p>
                </div>
              </>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
