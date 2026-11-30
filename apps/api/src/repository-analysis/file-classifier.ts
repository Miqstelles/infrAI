export type RepositoryFileType =
  | "source"
  | "dependency-manifest"
  | "container"
  | "database-schema"
  | "environment"
  | "framework-config"
  | "iac"
  | "ci-cd"
  | "test"
  | "documentation"
  | "generated"
  | "irrelevant";
export function classifyFile(path: string): RepositoryFileType {
  if (
    path.startsWith("/") ||
    /[\\\x00-\x1f]/.test(path) ||
    path.split("/").includes("..")
  )
    return "irrelevant";
  if (
    /(^|\/)(node_modules|vendor|\.next|\.git|dist|build|coverage|generated|__snapshots__)(\/|$)|(?:\.lock|lock\.json|lock\.ya?ml|\.snap|\.min\.(?:[jc]s|css)|\.generated\.[^/]+|\.d\.ts)$/i.test(
      path,
    )
  )
    return "generated";
  if (
    /(^|\/)(secrets?|credentials?|uploads|logs)(\/|$)|(?:credential|service.account)|\.(?:pem|key|p12|tfstate(?:\..*)?|tfvars(?:\.json)?)$/i.test(
      path,
    )
  )
    return "irrelevant";
  if (/(^|\/)\.env(?:\.|$)/.test(path)) return "environment";
  if (path.split("/").some((p) => p.startsWith(".") && p !== ".github"))
    return "irrelevant";
  if (
    /(^|\/)(package\.json|requirements(?:-[\w-]+)?\.txt|pyproject\.toml|Pipfile|go\.mod|Gemfile|pom\.xml|build\.gradle(?:\.kts)?|Cargo\.toml)$/.test(
      path,
    )
  )
    return "dependency-manifest";
  if (
    /(^|\/)(Dockerfile(?:\.[\w-]+)?|(?:docker-)?compose(?:\.[\w-]+)?\.ya?ml|Procfile)$/.test(
      path,
    )
  )
    return "container";
  if (/\.(prisma|sql)$/.test(path)) return "database-schema";
  if (/\.tf(?:\.json)?$|(^|\/)serverless\.ya?ml$/.test(path)) return "iac";
  if (path.startsWith(".github/workflows/")) return "ci-cd";
  if (
    /(^|\/)(?:next|vite|nuxt|svelte)\.config\.|(^|\/)(nest-cli|tsconfig)\.json$/.test(
      path,
    )
  )
    return "framework-config";
  if (
    /(^|\/)(__tests__|tests?|fixtures)(\/|$)|\.(spec|test)\.[cm]?[jt]sx?$/.test(
      path,
    )
  )
    return "test";
  if (/\.(md|mdx|rst|txt)$/.test(path)) return "documentation";
  if (
    /\.(?:[cm]?[jt]sx?|html?|css|vue|svelte|py|go|java|kt|rb|php|rs|cs|graphql|gql|sh|json|ya?ml|toml|xml)$/i.test(
      path,
    )
  )
    return "source";
  return "irrelevant";
}
export function isRelevantFile(path: string) {
  return !["generated", "irrelevant", "test", "documentation"].includes(
    classifyFile(path),
  );
}
