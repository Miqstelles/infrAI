export const GITHUB_APP_ENV_NAMES = [
  "GITHUB_APP_ID",
  "GITHUB_APP_SLUG",
  "GITHUB_APP_PRIVATE_KEY_BASE64",
  "GITHUB_WEBHOOK_SECRET",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
] as const;

export type GitHubAppEnvironmentName = (typeof GITHUB_APP_ENV_NAMES)[number];

export type GitHubAppConfig = Readonly<{
  appId: string;
  appSlug: string;
  privateKey: string;
  webhookSecret: string;
  clientId: string;
  clientSecret: string;
}>;

export type GitHubAppConfigurationStatus = Readonly<{
  configured: boolean;
  missing: readonly GitHubAppEnvironmentName[];
}>;

function readRequiredEnvironmentValue(
  environment: NodeJS.ProcessEnv,
  name: GitHubAppEnvironmentName,
): string {
  const value = environment[name]?.trim();

  if (!value) {
    throw new Error(`${name} is required for the GitHub App integration`);
  }

  return value;
}

function decodePrivateKey(encodedPrivateKey: string): string {
  const privateKey = Buffer.from(encodedPrivateKey, "base64").toString("utf8");

  if (
    !/^-----BEGIN (?:RSA )?PRIVATE KEY-----[\s\S]+-----END (?:RSA )?PRIVATE KEY-----\s*$/.test(
      privateKey,
    )
  ) {
    throw new Error(
      "GITHUB_APP_PRIVATE_KEY_BASE64 must contain a base64-encoded PEM private key",
    );
  }

  return privateKey;
}

export function getGitHubAppConfigurationStatus(
  environment: NodeJS.ProcessEnv = process.env,
): GitHubAppConfigurationStatus {
  const missing = GITHUB_APP_ENV_NAMES.filter(
    (name) => !environment[name]?.trim(),
  );

  return {
    configured: missing.length === 0,
    missing,
  };
}

export function getGitHubAppConfig(
  environment: NodeJS.ProcessEnv = process.env,
): GitHubAppConfig {
  const encodedPrivateKey = readRequiredEnvironmentValue(
    environment,
    "GITHUB_APP_PRIVATE_KEY_BASE64",
  );

  return {
    appId: readRequiredEnvironmentValue(environment, "GITHUB_APP_ID"),
    appSlug: readRequiredEnvironmentValue(environment, "GITHUB_APP_SLUG"),
    privateKey: decodePrivateKey(encodedPrivateKey),
    webhookSecret: readRequiredEnvironmentValue(
      environment,
      "GITHUB_WEBHOOK_SECRET",
    ),
    clientId: readRequiredEnvironmentValue(environment, "GITHUB_CLIENT_ID"),
    clientSecret: readRequiredEnvironmentValue(
      environment,
      "GITHUB_CLIENT_SECRET",
    ),
  };
}
