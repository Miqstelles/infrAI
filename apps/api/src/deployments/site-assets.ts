import { unzipSync, zipSync, strToU8 } from "fflate";
import type { z } from "zod";
import type { siteSettingsSchema } from "./deployment.contracts.js";

export class SiteError extends Error {
  constructor(
    readonly code:
      | "SITE_BUILD_FAILED"
      | "CONTAINER_BUILD_FAILED"
      | "SITE_PUBLISH_FAILED"
      | "SITE_CONFIGURATION_REQUIRED"
      | "SITE_DESTRUCTION_FAILED",
    message: string,
  ) {
    super(message);
  }
}
export const safeSitePath = (path: string) =>
  path.length > 0 &&
  path.length <= 512 &&
  !/[\\\x00-\x1f]/.test(path) &&
  !path.startsWith("/") &&
  !path
    .split("/")
    .some((p) =>
      [
        "",
        ".",
        "..",
        ".git",
        "node_modules",
        ".aws",
        ".ssh",
        ".terraform",
        ".vercel",
        ".netlify",
        ".infrai-output",
        ".infrai-tools",
        ".infrai-lambda",
        "secrets",
        "credentials",
      ].includes(p),
    ) &&
  !/(^|\/)(?:\.env(?:\..*)?|\.npmrc|\.yarnrc(?:\.yml)?|credentials|terraform\.tfstate(?:\..*)?)$|\.(?:pem|key)$/i.test(
    path,
  );
const safeBuildSourcePath = (path: string) =>
  safeSitePath(path) ||
  (/(?:^|\/)\.env\.(?:example|schema)$/.test(path) &&
    safeSitePath(path.replace(/\.env\.(?:example|schema)$/, "env-template")));

/** Bound declared uncompressed sizes before fflate allocates or inflates an entry. */
export function readSiteZip(bytes: Uint8Array, stripRoot = false) {
  let count = 0,
    size = 0;
  const files = unzipSync(bytes, {
    filter(file) {
      if (file.name.endsWith("/")) return false;
      if (
        ++count > 2000 ||
        file.originalSize > 10_000_000 ||
        (size += file.originalSize) > 60_000_000
      )
        throw new SiteError(
          "SITE_CONFIGURATION_REQUIRED",
          "O site excede o limite de 2.000 arquivos ou 60 MB descompactados.",
        );
      return true;
    },
  });
  const roots = new Set(Object.keys(files).map((name) => name.split("/")[0]));
  if (
    stripRoot &&
    (roots.size !== 1 || !Object.keys(files).every((n) => n.includes("/")))
  )
    throw new SiteError(
      "SITE_CONFIGURATION_REQUIRED",
      "O arquivo do repositório é inválido.",
    );
  const result: Record<string, Uint8Array> = Object.create(null);
  for (const [name, content] of Object.entries(files)) {
    const path = stripRoot ? name.slice(name.indexOf("/") + 1) : name;
    if (
      (stripRoot ? safeBuildSourcePath(path) : safeSitePath(path)) &&
      !path.startsWith("infra/terraform/")
    )
      result[path] = content;
  }
  if (!Object.keys(result).length)
    throw new SiteError(
      "SITE_CONFIGURATION_REQUIRED",
      "Nenhum arquivo publicável encontrado.",
    );
  return result;
}
export function codebaseSiteFiles(
  files: Array<{ path: string; content: string }>,
) {
  const result: Record<string, Uint8Array> = Object.create(null);
  let size = 0;
  for (const f of files) {
    if (!safeBuildSourcePath(f.path) || f.path.startsWith("infra/")) continue;
    const bytes = strToU8(f.content);
    if ((size += bytes.length) > 4_000_000)
      throw new SiteError(
        "SITE_CONFIGURATION_REQUIRED",
        "A codebase excede o limite de publicação.",
      );
    result[f.path] = bytes;
  }
  // The generated frontend-only React Router template defaults to SSR. The
  // user's S3/CloudFront publication explicitly targets a static SPA instead.
  if (!files.some((f) => /^apps\/(?:api|server)\//.test(f.path))) {
    for (const path of Object.keys(result).filter((p) =>
      /(?:^|\/)react-router\.config\.[cm]?[jt]s$/.test(p),
    )) {
      let config = Buffer.from(result[path]!).toString("utf8");
      if (/\bssr\s*:\s*true\b/.test(config))
        config = config.replace(/\bssr\s*:\s*true\b/, "ssr: false");
      else if (!/\bssr\s*:/.test(config))
        config = config.replace(
          /export\s+default\s*\{/,
          "export default {\n  ssr: false,",
        );
      result[path] = strToU8(config);
    }
  }
  return result;
}
type PackageManifest = {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  packageManager?: string;
  workspaces?: unknown;
};
function packageManifest(
  bytes: Uint8Array | undefined,
): PackageManifest | undefined {
  if (!bytes) return undefined;
  try {
    return JSON.parse(Buffer.from(bytes).toString("utf8")) as PackageManifest;
  } catch {
    throw new SiteError(
      "SITE_CONFIGURATION_REQUIRED",
      "O package.json do frontend é inválido.",
    );
  }
}
export function siteBuildConfiguration(
  files: Record<string, Uint8Array>,
  settings: z.infer<typeof siteSettingsSchema>,
  target: "site" | "lambda" = "site",
) {
  let root = settings.rootDirectory;
  const workspace = packageManifest(files["package.json"]);
  const isWorkspace = !!files["pnpm-workspace.yaml"] || !!workspace?.workspaces;
  if (
    target === "site" &&
    root === "." &&
    isWorkspace &&
    !settings.buildCommand &&
    !settings.outputDirectory
  ) {
    const frontends = Object.keys(files)
      .filter((p) => /(?:^|\/)package\.json$/.test(p) && p !== "package.json")
      .filter((p) => {
        const pkg = packageManifest(files[p]);
        const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
        return (
          !!pkg?.scripts?.build &&
          [
            "vite",
            "next",
            "react-router",
            "nuxt",
            "astro",
            "@sveltejs/kit",
          ].some((name) => Object.hasOwn(deps, name))
        );
      });
    if (frontends.length !== 1)
      throw new SiteError(
        "SITE_CONFIGURATION_REQUIRED",
        "Selecione a pasta do frontend em Opções avançadas.",
      );
    root = frontends[0]!.slice(0, -"/package.json".length);
  }
  if (root === "." && !files["package.json"] && !files["index.html"]) {
    const candidates = Object.keys(files).filter(
      (p) =>
        /(?:^|\/)package\.json$/.test(p) &&
        !/(?:^|\/)(?:packages|infra)\//.test(p),
    );
    if (candidates.length === 1)
      root = candidates[0]!.slice(0, -"/package.json".length);
    else
      throw new SiteError(
        "SITE_CONFIGURATION_REQUIRED",
        "Selecione a pasta do frontend em Opções avançadas.",
      );
  }
  const prefix = root === "." ? "" : `${root}/`;
  const pkg = files[`${prefix}package.json`];
  if (!pkg) {
    if (!files[`${prefix}index.html`])
      throw new SiteError(
        "SITE_CONFIGURATION_REQUIRED",
        "A pasta do site precisa conter index.html ou package.json.",
      );
    return {
      rootDirectory: root,
      installCommand: "true",
      buildCommand: settings.buildCommand ?? "true",
      outputDirectory: settings.outputDirectory ?? ".",
    };
  }
  const manifest = packageManifest(pkg)!;
  const dependencies = {
    ...manifest.dependencies,
    ...manifest.devDependencies,
  };
  const has = (name: string) => Object.hasOwn(dependencies, name);
  const next = target === "site" && has("next");
  if (
    next &&
    !settings.outputDirectory &&
    !["next.config.js", "next.config.mjs", "next.config.ts"].some((p) =>
      /output\s*:\s*["']export["']/.test(
        Buffer.from(files[`${prefix}${p}`] ?? []).toString("utf8"),
      ),
    )
  )
    throw new SiteError(
      "SITE_CONFIGURATION_REQUIRED",
      "Este projeto Next.js precisa de output: 'export' para ser publicado no S3. Aplicações com servidor precisam de outro destino.",
    );
  const reactRouter = target === "site" && has("@react-router/dev");
  if (
    reactRouter &&
    ![
      "react-router.config.ts",
      "react-router.config.js",
      "react-router.config.mjs",
    ].some((p) =>
      /\bssr\s*:\s*false\b/.test(
        Buffer.from(files[`${prefix}${p}`] ?? []).toString("utf8"),
      ),
    )
  )
    throw new SiteError(
      "SITE_CONFIGURATION_REQUIRED",
      "O frontend React Router precisa de ssr: false para publicação estática no S3.",
    );
  const installDirectory = isWorkspace ? "." : root;
  const installPrefix = installDirectory === "." ? "" : `${installDirectory}/`;
  const declaredManager =
    (isWorkspace ? workspace?.packageManager : manifest.packageManager) ??
    manifest.packageManager ??
    "";
  const pnpm =
    declaredManager.startsWith("pnpm@") ||
    !!files[`${installPrefix}pnpm-lock.yaml`] ||
    !!files["pnpm-workspace.yaml"];
  const yarn =
    declaredManager.startsWith("yarn@") || !!files[`${installPrefix}yarn.lock`];
  const manager = pnpm ? "pnpm" : yarn ? "yarn" : "npm";
  const pnpmVersion =
    /^pnpm@(\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?)(?:\+.*)?$/.exec(
      declaredManager,
    )?.[1] ?? "10.29.3";
  const installCommand = pnpm
    ? `npm install --global pnpm@${pnpmVersion} && pnpm install ${files[`${installPrefix}pnpm-lock.yaml`] ? "--frozen-lockfile" : "--no-frozen-lockfile"}`
    : yarn
      ? "corepack enable && yarn install --immutable"
      : files[`${installPrefix}package-lock.json`]
        ? "npm ci"
        : "npm install --no-audit --no-fund";
  const script =
    has("nuxt") && manifest.scripts?.generate ? "generate" : "build";
  if (!settings.buildCommand && !manifest.scripts?.[script])
    throw new SiteError(
      "SITE_CONFIGURATION_REQUIRED",
      "Defina o comando de build do frontend em Opções avançadas.",
    );
  return {
    rootDirectory: root,
    ...(installDirectory !== root ? { installDirectory } : {}),
    installCommand,
    buildCommand: settings.buildCommand ?? `${manager} run ${script}`,
    outputDirectory:
      settings.outputDirectory ??
      (next
        ? "out"
        : reactRouter
          ? "build/client"
          : has("nuxt")
            ? ".output/public"
            : "dist"),
  };
}
export function hasStaticSiteBuild(
  files: Array<{ path: string; content: string }>,
) {
  try {
    const source = codebaseSiteFiles(files);
    const { rootDirectory } = siteBuildConfiguration(source, {
      rootDirectory: ".",
    });
    const prefix = rootDirectory === "." ? "" : `${rootDirectory}/`;
    const manifest = packageManifest(source[`${prefix}package.json`]);
    const dependencies = {
      ...manifest?.dependencies,
      ...manifest?.devDependencies,
    };
    return (
      (!!source[`${prefix}index.html`] &&
        (!manifest || Object.hasOwn(dependencies, "vite"))) ||
      Object.hasOwn(dependencies, "next") ||
      Object.hasOwn(dependencies, "@react-router/dev") ||
      (Object.hasOwn(dependencies, "nuxt") && !!manifest?.scripts?.generate)
    );
  } catch (error) {
    if (error instanceof SiteError) return false;
    throw error;
  }
}
export function siteSourceZip(files: Record<string, Uint8Array>) {
  return zipSync(files, { level: 6 });
}
export function sourceFilesZip(
  files: Array<{ path: string; content: string }>,
) {
  return siteSourceZip(
    Object.fromEntries(
      files
        .filter((f) => safeSitePath(f.path))
        .map((f) => [f.path, strToU8(f.content)]),
    ),
  );
}

export function siteTarget(state: unknown, stateBucket: string) {
  type Resource = { type: string; values: Record<string, unknown> };
  const resources: Resource[] = [];
  const walk = (module: {
    resources?: Resource[];
    child_modules?: unknown[];
  }) => {
    resources.push(...(module.resources ?? []));
    for (const child of module.child_modules ?? [])
      walk(child as typeof module);
  };
  walk(
    (state as { values?: { root_module?: Parameters<typeof walk>[0] } }).values
      ?.root_module ?? {},
  );
  const matches: Array<{
    bucket: string;
    distributionId: string;
    domain: string;
    prefix: string;
  }> = [];
  for (const distribution of resources.filter(
    (r) => r.type === "aws_cloudfront_distribution",
  )) {
    const v = distribution.values;
    for (const origin of (Array.isArray(v.origin) ? v.origin : []) as Array<{
      domain_name?: string;
      origin_path?: string;
    }>) {
      for (const bucket of resources.filter(
        (r) => r.type === "aws_s3_bucket",
      )) {
        const name = bucket.values.bucket;
        if (
          typeof name !== "string" ||
          name === stateBucket ||
          !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(name)
        )
          continue;
        const domains = [
          bucket.values.bucket_regional_domain_name,
          bucket.values.bucket_domain_name,
        ];
        if (!origin.domain_name || !domains.includes(origin.domain_name))
          continue;
        if (
          typeof v.id !== "string" ||
          !/^[A-Z0-9]+$/.test(v.id) ||
          typeof v.domain_name !== "string" ||
          !/^[a-z0-9-]+\.cloudfront\.net$/.test(v.domain_name)
        )
          continue;
        const prefix = (origin.origin_path ?? "").replace(/^\//, "");
        if (prefix && !safeSitePath(prefix)) continue;
        matches.push({
          bucket: name,
          distributionId: v.id,
          domain: v.domain_name,
          prefix,
        });
      }
    }
  }
  if (matches.length !== 1)
    throw new SiteError(
      "SITE_CONFIGURATION_REQUIRED",
      "O pacote precisa ter um único frontend com S3 e CloudFront conectados.",
    );
  return matches[0]!;
}
