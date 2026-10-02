export type FileRow = {
  key: string;
  name: string;
  depth: number;
  folder: boolean;
};

const PATH_RULES: Array<[RegExp, string]> = [
  [/(^|\/)next\.config\.(js|mjs|cjs|ts)$/, "Next.js"],
  [/(^|\/)nuxt\.config\./, "Nuxt"],
  [/(^|\/)svelte\.config\./, "SvelteKit"],
  [/(^|\/)vite\.config\./, "Vite"],
  [/(^|\/)nest-cli\.json$/, "NestJS"],
  [/(^|\/)schema\.prisma$/, "Prisma"],
  [/(^|\/)drizzle\.config\./, "Drizzle"],
  [/(^|\/)turbo\.json$/, "Turborepo"],
  [/(^|\/)tsconfig\.json$/, "TypeScript"],
  [/(^|\/)Dockerfile$/, "Docker"],
  [/(^|\/)(docker-)?compose\.ya?ml$/, "Docker Compose"],
  [/(^|\/)(requirements\.txt|pyproject\.toml)$/, "Python"],
  [/(^|\/)go\.mod$/, "Go"],
  [/(^|\/)Gemfile$/, "Ruby"],
  [/(^|\/)composer\.json$/, "PHP"],
  [/(^|\/)(pom\.xml|build\.gradle(\.kts)?)$/, "Java"],
];

/** Path searches used to recognize the stack after indexing finishes. */
export const STACK_QUERIES = [
  "next.config",
  "nuxt.config",
  "vite.config",
  "nest-cli.json",
  "schema.prisma",
  "drizzle.config",
  "turbo.json",
  "tsconfig.json",
  "Dockerfile",
  "compose",
  "requirements.txt",
  "pyproject.toml",
  "go.mod",
];

const SIGNAL_STACK: Record<string, string> = {
  nextjs: "Next.js",
  postgres: "PostgreSQL",
  cache: "Redis",
  queue: "Fila de jobs",
  firebase: "Firebase",
};

export function detectStack(
  paths: string[],
  signals: Record<string, { count: number; paths: string[] }> = {},
): string[] {
  const found = new Set<string>();
  for (const path of paths)
    for (const [pattern, label] of PATH_RULES)
      if (pattern.test(path)) found.add(label);
  for (const [signal, label] of Object.entries(SIGNAL_STACK))
    if (signals[signal]?.count) found.add(label);
  return [...found].slice(0, 10);
}

export type InfraSignal = {
  key: string;
  title: string;
  where: string;
  consequence: string;
};

const SIGNAL_COPY: Array<{ key: string; title: string; consequence: string }> =
  [
    {
      key: "payments",
      title: "Pagamentos",
      consequence: "precisa de endpoint público estável para webhooks.",
    },
    {
      key: "storage",
      title: "Upload de arquivos",
      consequence: "armazenamento de objetos.",
    },
    { key: "queue", title: "Fila de jobs", consequence: "worker separado." },
    { key: "cache", title: "Redis", consequence: "cache gerenciado." },
    {
      key: "scheduledJobs",
      title: "Tarefas agendadas",
      consequence: "agendador gerenciado.",
    },
    {
      key: "postgres",
      title: "Banco relacional",
      consequence: "instância gerenciada dentro da VPC.",
    },
    {
      key: "authentication",
      title: "Autenticação e sessões",
      consequence: "segredos gerenciados.",
    },
    {
      key: "firebase",
      title: "Firebase",
      consequence: "integração externa mantida como está.",
    },
  ];

function directoryOf(path: string): string {
  const parts = path.split("/");
  return parts.length > 1
    ? parts.slice(0, Math.min(2, parts.length - 1)).join("/")
    : path;
}

export function infraSignals(
  signals: Record<string, { count: number; paths: string[] }> = {},
): InfraSignal[] {
  return SIGNAL_COPY.filter((item) => signals[item.key]?.count)
    .slice(0, 4)
    .map((item) => {
      const first = signals[item.key]?.paths[0];
      return {
        key: item.key,
        title: item.title,
        where: first ? directoryOf(first) : "",
        consequence: item.consequence,
      };
    });
}

/** Groups indexed paths by directory, like a shallow file tree. */
export function fileRows(paths: string[], limit = 14): FileRow[] {
  const rows: FileRow[] = [];
  let currentDirectory: string | null = null;
  for (const path of paths) {
    const parts = path.split("/");
    const directory =
      parts.length > 1
        ? parts.slice(0, Math.min(2, parts.length - 1)).join("/")
        : "";
    if (directory && directory !== currentDirectory) {
      rows.push({
        key: `dir:${directory}`,
        name: directory,
        depth: 0,
        folder: true,
      });
    }
    currentDirectory = directory || null;
    rows.push({
      key: `file:${path}`,
      name: directory ? path.slice(directory.length + 1) : path,
      depth: directory ? 1 : 0,
      folder: false,
    });
    if (rows.length >= limit) break;
  }
  return rows.slice(0, limit);
}
