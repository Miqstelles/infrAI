import { unzipSync, zipSync, strToU8 } from "fflate";
import type { z } from "zod";
import type { siteSettingsSchema } from "./deployment.contracts.js";

export class SiteError extends Error {
  constructor(
    readonly code:
      | "SITE_BUILD_FAILED"
      | "SITE_PUBLISH_FAILED"
      | "SITE_CONFIGURATION_REQUIRED",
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
        "secrets",
        "credentials",
      ].includes(p),
    ) &&
  !/(^|\/)(?:\.env(?:\..*)?|\.npmrc|\.yarnrc(?:\.yml)?|credentials|terraform\.tfstate(?:\..*)?)$|\.(?:pem|key)$/i.test(
    path,
  );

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
    if (safeSitePath(path) && !path.startsWith("infra/terraform/"))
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
    if (!safeSitePath(f.path) || f.path.startsWith("infra/")) continue;
    const bytes = strToU8(f.content);
    if ((size += bytes.length) > 4_000_000)
      throw new SiteError(
        "SITE_CONFIGURATION_REQUIRED",
        "A codebase excede o limite de publicação.",
      );
    result[f.path] = bytes;
  }
  return result;
}
export function siteBuildConfiguration(
  files: Record<string, Uint8Array>,
  settings: z.infer<typeof siteSettingsSchema>,
) {
  let root = settings.rootDirectory;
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
  let manifest: {
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    packageManager?: string;
  };
  try {
    manifest = JSON.parse(Buffer.from(pkg).toString("utf8"));
  } catch {
    throw new SiteError(
      "SITE_CONFIGURATION_REQUIRED",
      "O package.json do frontend é inválido.",
    );
  }
  const dependencies = {
    ...manifest.dependencies,
    ...manifest.devDependencies,
  };
  const has = (name: string) => Object.hasOwn(dependencies, name);
  const next = has("next");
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
  const lockPrefix = files[`${prefix}pnpm-lock.yaml`] ? prefix : "";
  const pnpm = !!files[`${lockPrefix}pnpm-lock.yaml`];
  const yarn = !!files[`${prefix}yarn.lock`];
  const manager = pnpm ? "pnpm" : yarn ? "yarn" : "npm";
  const installCommand = pnpm
    ? "corepack enable && pnpm install --frozen-lockfile"
    : yarn
      ? "corepack enable && yarn install --immutable"
      : files[`${prefix}package-lock.json`]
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
    installCommand,
    buildCommand: settings.buildCommand ?? `${manager} run ${script}`,
    outputDirectory:
      settings.outputDirectory ??
      (next ? "out" : has("nuxt") ? ".output/public" : "dist"),
  };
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
