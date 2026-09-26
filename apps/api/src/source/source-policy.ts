import { redact } from "../agent/agent.contracts.js";

export type TreeEntry = {
  path: string;
  mode: string;
  type: string;
  sha: string;
  size?: number;
};
export const SOURCE_VERSION = "source@1";
export const SOURCE_LIMIT = 12;
export function eligibleSource(entry: TreeEntry) {
  const path = entry.path;
  if (
    entry.type !== "blob" ||
    !["100644", "100755"].includes(entry.mode) ||
    !entry.size ||
    entry.size > 64000
  )
    return false;
  if (
    !/^[\w./@+-]+$/.test(path) ||
    path.split("/").some((part) => part === ".." || part.startsWith("."))
  )
    return false;
  if (
    /(^|\/)(node_modules|vendor|dist|build|coverage|fixtures|test|tests|generated|secrets?|credentials?|uploads|logs)(\/|$)|(?:secret|credential|service.account)|(?:lock|\.min\.js)$/i.test(
      path,
    )
  )
    return false;
  return (
    /(^|\/)(package\.json|Dockerfile|requirements\.txt|pyproject\.toml|go\.mod|pom\.xml|schema\.prisma|next\.config\.[cm]?[jt]s|nest-cli\.json)$/.test(
      path,
    ) ||
    /(^|src\/)(main|app|server)\.[jt]s$/.test(path) ||
    /\.(module|controller)\.ts$/.test(path)
  );
}
export function sourcePriority(path: string) {
  return /package\.json$/.test(path)
    ? 0
    : /schema\.prisma$/.test(path)
      ? 1
      : /Dockerfile$/.test(path)
        ? 2
        : 3;
}
export function sanitizeSource(path: string, source: string) {
  // Manifests expose dependency names only, never scripts, registry URLs or config values.
  if (path.endsWith("package.json")) {
    try {
      const parsed = JSON.parse(source);
      return JSON.stringify({
        dependencies: Object.keys(parsed.dependencies ?? {}).sort(),
        devDependencies: Object.keys(parsed.devDependencies ?? {}).sort(),
      });
    } catch {
      return "[Manifesto JSON inválido]";
    }
  }
  return redact(source)
    .replace(
      /(["'])(?:https?:\/\/|mongodb(?:\+srv)?:\/\/|redis:\/\/)[^\r\n]*?\1/gi,
      '"[URL REMOVIDA]"',
    )
    .replace(
      /^.*(?:secret|password|senha|token|api[_-]?key|authorization|private[_-]?key|access[_-]?key).*$/gim,
      "[LINHA SENSÍVEL REMOVIDA]",
    )
    .replace(/[A-Za-z0-9_+\/=-]{40,}/g, "[VALOR OPACO REMOVIDO]");
}
