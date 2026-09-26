export type GitHubInstallation = Readonly<{
  id: string;
  accountLogin: string;
  accountType: "USER" | "ORGANIZATION";
  repositorySelection: "ALL" | "SELECTED";
  status: "ACTIVE" | "SUSPENDED";
}>;

export type GitHubRepository = Readonly<{
  id: string;
  name: string;
  fullName: string;
  private: boolean;
  archived: boolean;
  defaultBranch: string;
  ownerLogin: string;
}>;

type ApiError = Readonly<{
  message?: string | string[];
  code?: string;
}>;

export class GitHubApiError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

function getApiUrl(): string {
  return (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001").replace(
    /\/$/,
    "",
  );
}

async function githubRequest<T>(
  path: string,
  accessToken: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(`${getApiUrl()}${path}`, {
    ...init,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${accessToken}`,
      ...init.headers,
    },
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as ApiError;
    const message = Array.isArray(body.message)
      ? body.message.join(" ")
      : body.message;
    throw new GitHubApiError(
      message || `A API respondeu com status ${response.status}.`,
      body.code,
    );
  }

  return response.json() as Promise<T>;
}

export function createGitHubInstallSession(
  accessToken: string,
  reconnect = false,
): Promise<{ startUrl: string }> {
  return githubRequest(
    `/v1/integrations/github/${reconnect ? "reconnect" : "install"}`,
    accessToken,
    {
      method: "POST",
    },
  );
}

export function listGitHubInstallations(
  accessToken: string,
): Promise<GitHubInstallation[]> {
  return githubRequest("/v1/integrations/github/installations", accessToken);
}

export function listGitHubRepositories(
  accessToken: string,
  installationId: string,
): Promise<GitHubRepository[]> {
  return githubRequest(
    `/v1/integrations/github/installations/${encodeURIComponent(installationId)}/repositories`,
    accessToken,
  );
}
