import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

export const GITHUB_REQUIRED_ENVIRONMENT = [
  "GITHUB_APP_ID",
  "GITHUB_APP_SLUG",
  "GITHUB_APP_PRIVATE_KEY_BASE64",
  "GITHUB_WEBHOOK_SECRET",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "API_PUBLIC_URL",
  "WEB_APP_URL",
  "SUPABASE_URL",
] as const;

export type GitHubRequiredEnvironmentName =
  (typeof GITHUB_REQUIRED_ENVIRONMENT)[number];

@Injectable()
export class GitHubConfig {
  constructor(private readonly configService: ConfigService) {}

  getStatus(): {
    configured: boolean;
    missing: readonly GitHubRequiredEnvironmentName[];
    callbackUrl: string;
    webhookUrl: string;
  } {
    const missing = GITHUB_REQUIRED_ENVIRONMENT.filter(
      (name) => !this.configService.get<string>(name)?.trim(),
    );

    return {
      configured: missing.length === 0,
      missing,
      callbackUrl: `${this.apiPublicUrl}/v1/integrations/github/callback`,
      webhookUrl: `${this.apiPublicUrl}/v1/integrations/github/webhook`,
    };
  }

  require(name: GitHubRequiredEnvironmentName): string {
    const value = this.configService.get<string>(name)?.trim();
    if (!value) {
      throw new ServiceUnavailableException(
        `GitHub integration is not configured: ${name} is missing`,
      );
    }
    return value;
  }

  get apiPublicUrl(): string {
    return (
      this.configService.get<string>("API_PUBLIC_URL") ??
      "http://localhost:3001"
    ).replace(/\/$/, "");
  }

  get webAppUrl(): string {
    return (
      this.configService.get<string>("WEB_APP_URL") ??
      "http://localhost:3000"
    ).replace(/\/$/, "");
  }

  get apiVersion(): string {
    return this.configService.get<string>("GITHUB_API_VERSION") ?? "2026-03-10";
  }
}
