import { redact } from "../agent/agent.contracts.js";

export type TreeEntry = {
  path: string;
  mode: string;
  type: string;
  sha: string;
  size?: number;
};
export const SOURCE_VERSION = "source@2";
export const SOURCE_LIMIT = 1000;
export const SOURCE_FILE_BYTES = 256_000;
export const SOURCE_TOTAL_BYTES = 20_000_000;
export function eligibleSource(entry: TreeEntry) {
  const path = entry.path;
  if (
    entry.type !== "blob" ||
    !["100644", "100755"].includes(entry.mode) ||
    !entry.size ||
    entry.size > SOURCE_FILE_BYTES
  )
    return false;
  if (
    path.length > 1024 ||
    /[\\\x00-\x1f]/.test(path) ||
    path.startsWith("/") ||
    path
      .split("/")
      .some(
        (part) => part === ".." || (part.startsWith(".") && part !== ".github"),
      )
  )
    return false;
  if (
    /(^|\/)(node_modules|vendor|dist|build|coverage|fixtures|generated|secrets?|credentials?|uploads|logs)(\/|$)|(?:secret|credential|service.account)|(?:lock|lock\.json|lock\.ya?ml|\.min\.(?:js|css)|\.tfstate(?:\..*)?|\.tfvars(?:\.json)?)$/i.test(
      path,
    )
  )
    return false;
  return (
    /(^|\/)(Dockerfile(?:\.[\w-]+)?|requirements\.txt|go\.mod|go\.sum|Gemfile|Procfile)$/.test(
      path,
    ) ||
    /\.(?:[cm]?[jt]sx?|html?|css|vue|svelte|py|go|java|kt|rb|php|rs|cs|prisma|sql|graphql|gql|json|ya?ml|toml|xml|tf|md|sh)$/i.test(
      path,
    )
  );
}
export function sourcePriority(path: string) {
  return /package\.json$/.test(path)
    ? 0
    : /schema\.prisma$/.test(path)
      ? 1
      : /Dockerfile$/.test(path)
        ? 2
        : /(?:config|service|repository|route|middleware|worker|queue|auth|firebase|supabase|storage)/i.test(
              path,
            )
          ? 3
          : 4;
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
