const DEFAULT_API_PORT = 3001;

function assertUrl(value: string, name: string): void {
  try {
    new URL(value);
  } catch {
    throw new Error(`${name} must be a valid absolute URL`);
  }
}

export function validateEnvironment(
  environment: Record<string, unknown>,
): Record<string, unknown> {
  if (
    environment.REPOSITORY_ANALYSIS_MODE !== undefined &&
    !["architecture-ir", "legacy-full-context"].includes(
      String(environment.REPOSITORY_ANALYSIS_MODE),
    )
  )
    throw new Error(
      "REPOSITORY_ANALYSIS_MODE must be architecture-ir or legacy-full-context",
    );
  if (
    environment.LOG_AI_OUTPUT !== undefined &&
    !["off", "preview", "full"].includes(String(environment.LOG_AI_OUTPUT))
  )
    throw new Error("LOG_AI_OUTPUT must be off, preview or full");
  if (
    environment.LOG_LEVEL !== undefined &&
    !["debug", "info", "warn", "error", "silent"].includes(
      String(environment.LOG_LEVEL),
    )
  )
    throw new Error("LOG_LEVEL must be debug, info, warn, error or silent");
  const port = Number(
    environment.PORT ?? environment.API_PORT ?? DEFAULT_API_PORT,
  );
  for (const name of ["SOURCE", "TERRAFORM", "CODEBASE"]) {
    const enabled = `${name}_WORKER_ENABLED`;
    if (
      environment[enabled] !== undefined &&
      !["true", "false"].includes(String(environment[enabled]))
    )
      throw new Error(`${enabled} must be true or false`);
    const concurrency = `${name}_WORKER_CONCURRENCY`;
    if (
      environment[concurrency] !== undefined &&
      (!Number.isInteger(Number(environment[concurrency])) ||
        Number(environment[concurrency]) < 1 ||
        Number(environment[concurrency]) > 100)
    )
      throw new Error(`${concurrency} must be an integer between 1 and 100`);
  }
  if (
    environment.GLM_GLOBAL_CONCURRENCY !== undefined &&
    (!Number.isInteger(Number(environment.GLM_GLOBAL_CONCURRENCY)) ||
      Number(environment.GLM_GLOBAL_CONCURRENCY) < 1 ||
      Number(environment.GLM_GLOBAL_CONCURRENCY) > 100)
  )
    throw new Error(
      "GLM_GLOBAL_CONCURRENCY must be an integer between 1 and 100",
    );
  if (
    environment.QUEUE_PREFIX !== undefined &&
    !/^[a-zA-Z0-9_-]{1,80}$/.test(String(environment.QUEUE_PREFIX))
  )
    throw new Error(
      "QUEUE_PREFIX must contain only letters, digits, underscores and hyphens",
    );
  if (environment.NODE_ENV === "production" && !environment.REDIS_URL)
    throw new Error("REDIS_URL is required in production");
  if (environment.REDIS_URL) {
    let redis: URL;
    try {
      redis = new URL(String(environment.REDIS_URL));
    } catch {
      throw new Error("REDIS_URL must be a valid redis:// or rediss:// URL");
    }
    if (
      !["redis:", "rediss:"].includes(redis.protocol) ||
      !/^\/\d*$/.test(redis.pathname || "/")
    )
      throw new Error(
        "REDIS_URL must be a redis:// or rediss:// URL with a numeric database",
      );
  }

  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("PORT or API_PORT must be an integer between 1 and 65535");
  }

  const railwayPublicDomain =
    typeof environment.RAILWAY_PUBLIC_DOMAIN === "string"
      ? environment.RAILWAY_PUBLIC_DOMAIN.trim()
      : "";
  const apiPublicUrl =
    typeof environment.API_PUBLIC_URL === "string" &&
    environment.API_PUBLIC_URL.trim()
      ? environment.API_PUBLIC_URL
      : railwayPublicDomain
        ? `https://${railwayPublicDomain}`
        : `http://localhost:${port}`;

  const urlNames = ["API_PUBLIC_URL", "WEB_APP_URL", "SUPABASE_URL"] as const;
  for (const name of urlNames) {
    const value = environment[name];
    if (typeof value === "string" && value.trim()) {
      assertUrl(value, name);
    }
  }

  return {
    ...environment,
    API_PORT: port,
    API_PUBLIC_URL: apiPublicUrl,
    WEB_APP_URL:
      typeof environment.WEB_APP_URL === "string"
        ? environment.WEB_APP_URL
        : "http://localhost:3000",
    SUPABASE_JWT_AUDIENCE:
      typeof environment.SUPABASE_JWT_AUDIENCE === "string"
        ? environment.SUPABASE_JWT_AUDIENCE
        : "authenticated",
    GITHUB_API_VERSION:
      typeof environment.GITHUB_API_VERSION === "string"
        ? environment.GITHUB_API_VERSION
        : "2026-03-10",
  };
}
