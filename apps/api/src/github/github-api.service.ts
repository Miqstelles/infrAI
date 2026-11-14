import {
  BadGatewayException,
  ConflictException,
  Injectable,
  ForbiddenException,
  UnauthorizedException,
} from "@nestjs/common";
import { createPrivateKey } from "node:crypto";
import { SignJWT } from "jose";
import { GitHubConfig } from "./github.config.js";
import { logEvent } from "../observability/logging.js";
import type {
  GitHubInstallation,
  GitHubOAuthToken,
  GitHubRepository,
} from "./github.types.js";

export class GitHubRequestError extends BadGatewayException {
  constructor(readonly upstreamStatus: number) {
    super(`GitHub API request failed with status ${upstreamStatus}`);
  }
}

@Injectable()
export class GitHubApiService {
  constructor(private readonly config: GitHubConfig) {}

  buildInstallationUrl(state: string): string {
    const slug = this.config.require("GITHUB_APP_SLUG");
    const url = new URL(`https://github.com/apps/${slug}/installations/new`);
    url.searchParams.set("state", state);
    return url.toString();
  }

  buildAuthorizationUrl(state: string): string {
    const url = new URL("https://github.com/login/oauth/authorize");
    url.searchParams.set("client_id", this.config.require("GITHUB_CLIENT_ID"));
    url.searchParams.set(
      "redirect_uri",
      `${this.config.apiPublicUrl}/v1/integrations/github/callback`,
    );
    url.searchParams.set("state", state);
    return url.toString();
  }

  async listUserInstallations(
    accessToken: string,
  ): Promise<GitHubInstallation[]> {
    const installations: GitHubInstallation[] = [];
    for (let page = 1; ; page += 1) {
      const result = await this.githubRequest<{
        installations: GitHubInstallation[];
      }>(`/user/installations?per_page=100&page=${page}`, accessToken);
      installations.push(...result.installations);
      if (result.installations.length < 100) return installations;
    }
  }

  async exchangeOAuthCode(code: string): Promise<GitHubOAuthToken> {
    logEvent("info", "github.oauth_started");
    const response = await fetch(
      "https://github.com/login/oauth/access_token",
      {
        method: "POST",
        signal: AbortSignal.timeout(15000),
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          client_id: this.config.require("GITHUB_CLIENT_ID"),
          client_secret: this.config.require("GITHUB_CLIENT_SECRET"),
          code,
        }),
      },
    );

    logEvent(response.ok ? "info" : "warn", "github.oauth_response", {
      upstreamStatus: response.status,
    });
    if (!response.ok) {
      throw new BadGatewayException("GitHub rejected the OAuth code exchange");
    }

    const token = (await response.json()) as Partial<GitHubOAuthToken> & {
      error?: string;
    };

    if (token.error || !token.access_token) {
      throw new UnauthorizedException(
        "GitHub OAuth code is invalid or expired",
      );
    }

    return token as GitHubOAuthToken;
  }

  async assertUserCanAccessInstallation(
    userAccessToken: string,
    installationId: number,
  ): Promise<void> {
    await this.githubRequest(
      `/user/installations/${installationId}/repositories?per_page=1`,
      userAccessToken,
    );
  }

  async getInstallation(installationId: number): Promise<GitHubInstallation> {
    return this.githubRequest<GitHubInstallation>(
      `/app/installations/${installationId}`,
      await this.createAppJwt(),
    );
  }

  async listRepositories(installationId: number): Promise<GitHubRepository[]> {
    const accessToken = await this.createInstallationToken(installationId);
    const repositories: GitHubRepository[] = [];

    for (let page = 1; page <= 10; page += 1) {
      const result = await this.githubRequest<{
        repositories: GitHubRepository[];
      }>(`/installation/repositories?per_page=100&page=${page}`, accessToken);
      repositories.push(...result.repositories);
      if (result.repositories.length < 100) break;
    }

    return repositories;
  }

  private async createInstallationToken(
    installationId: number,
    scope?: { repositoryId: number; write: boolean },
    signal?: AbortSignal,
  ): Promise<string> {
    try {
      const result = await this.githubRequest<{ token: string }>(
        `/app/installations/${installationId}/access_tokens`,
        await this.createAppJwt(),
        {
          method: "POST",
          ...(signal ? { signal } : {}),
          ...(scope
            ? {
                body: JSON.stringify({
                  repository_ids: [scope.repositoryId],
                  permissions: scope.write
                    ? { contents: "write", pull_requests: "write" }
                    : { contents: "read" },
                }),
              }
            : {}),
        },
      );
      return result.token;
    } catch (error) {
      if (error instanceof GitHubRequestError && error.upstreamStatus === 404) {
        throw new ConflictException({
          code: "GITHUB_INSTALLATION_UNAVAILABLE",
          message:
            "Esta instalação não está mais acessível. Se você reinstalou o App, clique em Reconectar GitHub para atualizar a conexão.",
        });
      }
      throw error;
    }
  }

  async repositoryClient(
    installationId: number,
    repositoryId: number,
    owner: string,
    repo: string,
    write: boolean,
    signal: AbortSignal,
  ) {
    let token: string;
    try {
      token = await this.createInstallationToken(
        installationId,
        { repositoryId, write },
        signal,
      );
    } catch (error) {
      if (
        error instanceof GitHubRequestError &&
        [403, 422].includes(error.upstreamStatus)
      )
        throw new ForbiddenException(
          write
            ? "Atualize as permissões do GitHub App: Contents e Pull requests como Read and write; aprove a atualização da instalação."
            : "O GitHub App precisa de Contents: read e acesso a este repositório.",
        );
      throw error;
    }
    const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    return <T>(path: string, init: RequestInit = {}) =>
      this.githubRequest<T>(`${base}${path}`, token, { ...init, signal });
  }

  async repositoryArchive(
    installationId: number,
    repositoryId: number,
    owner: string,
    repo: string,
    commitSha: string,
    signal: AbortSignal,
  ) {
    if (!/^[a-f0-9]{40}$/.test(commitSha))
      throw new ConflictException("Commit de publicação inválido.");
    const token = await this.createInstallationToken(
      installationId,
      { repositoryId, write: false },
      signal,
    );
    const response = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/zipball/${commitSha}`,
      {
        redirect: "manual",
        signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "infrai-api",
          "X-GitHub-Api-Version": this.config.apiVersion,
        },
      },
    );
    const location = response.headers.get("location");
    if (response.status !== 302 || !location)
      throw new GitHubRequestError(response.status);
    const url = new URL(location);
    if (url.protocol !== "https:" || url.hostname !== "codeload.github.com")
      throw new BadGatewayException("Arquivo do GitHub indisponível.");
    // The redirect URL is short-lived. Never forward the App token to another host.
    const archive = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    });
    if (!archive.ok || !archive.body)
      throw new GitHubRequestError(archive.status);
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = archive.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if ((size += value.length) > 20_000_000) {
          await reader.cancel();
          throw new ConflictException(
            "O repositório excede o limite de 20 MB compactados para publicação.",
          );
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks);
  }

  // Personal repository creation requires a freshly authorized user token.
  // The caller retains it only for this request, never in the database.
  userClient(accessToken: string, signal: AbortSignal) {
    return <T>(path: string, init: RequestInit = {}) =>
      this.githubRequest<T>(path, accessToken, { ...init, signal });
  }

  private async createAppJwt(): Promise<string> {
    const appId = this.config.require("GITHUB_APP_ID");
    const encodedPrivateKey = this.config.require(
      "GITHUB_APP_PRIVATE_KEY_BASE64",
    );
    const privateKeyPem = Buffer.from(encodedPrivateKey, "base64").toString(
      "utf8",
    );

    let privateKey: ReturnType<typeof createPrivateKey>;
    try {
      privateKey = createPrivateKey(privateKeyPem);
    } catch {
      throw new BadGatewayException("GitHub App private key is invalid");
    }

    const now = Math.floor(Date.now() / 1000);
    return new SignJWT()
      .setProtectedHeader({ alg: "RS256" })
      .setIssuedAt(now - 30)
      .setExpirationTime(now + 9 * 60)
      .setIssuer(appId)
      .sign(privateKey);
  }

  private async githubRequest<T>(
    path: string,
    token: string,
    init: RequestInit = {},
  ): Promise<T> {
    const started = performance.now();
    const category =
      [
        "git/blobs",
        "git/trees",
        "git/commits",
        "git/ref",
        "pulls",
        "branches",
        "commits",
        "access_tokens",
        "installations",
        "repositories",
      ].find((part) => path.split("?")[0]!.includes(`/${part}`)) ?? "other";
    logEvent("debug", "github.request_started", {
      route: category,
      method: init.method ?? "GET",
    });
    const response = await fetch(`https://api.github.com${path}`, {
      ...init,
      redirect: "error",
      signal: init.signal
        ? AbortSignal.any([init.signal, AbortSignal.timeout(15000)])
        : AbortSignal.timeout(15000),
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": this.config.apiVersion,
        "User-Agent": "infrai-api",
        "Content-Type": "application/json",
        ...init.headers,
      },
    });

    if (!response.ok) {
      logEvent("warn", "github.request_rejected", {
        route: category,
        upstreamStatus: response.status,
        durationMs: Math.round(performance.now() - started),
      });
      throw new GitHubRequestError(response.status);
    }

    if (response.status === 204) return undefined as T;
    const reader = response.body?.getReader();
    if (!reader) throw new BadGatewayException("Resposta vazia do GitHub.");
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 8_000_000) {
          await reader.cancel();
          throw new BadGatewayException("Resposta do GitHub excede o limite.");
        }
        chunks.push(value);
      }
      const result = JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
      logEvent("debug", "github.request_completed", {
        route: category,
        upstreamStatus: response.status,
        durationMs: Math.round(performance.now() - started),
      });
      return result;
    } finally {
      reader.releaseLock();
    }
  }
}
