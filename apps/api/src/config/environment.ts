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
  if (
    environment.SOURCE_WORKER_ENABLED !== undefined &&
    !["true", "false"].includes(String(environment.SOURCE_WORKER_ENABLED))
  )
    throw new Error("SOURCE_WORKER_ENABLED must be true or false");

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
