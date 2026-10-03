import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Body,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { timingSafeEqual } from "node:crypto";
import {
  CurrentUser,
  type AuthenticatedUser,
} from "../auth/authenticated-user.js";
import { SupabaseJwtGuard } from "../auth/supabase-jwt.guard.js";
import { ConnectRepositoryDto } from "./dto/connect-repository.dto.js";
import { GitHubCallbackQueryDto } from "./dto/github-callback-query.dto.js";
import { GitHubInstallStartQueryDto } from "./dto/github-install-start-query.dto.js";
import { GitHubApiService } from "./github-api.service.js";
import { GitHubConfig } from "./github.config.js";
import { GitHubIntegrationService } from "./github-integration.service.js";
import { GitHubOAuthStateService } from "./github-oauth-state.service.js";
import { CodebasePublisher } from "../codebase/codebase-publisher.js";
import { publicationContextSchema } from "../codebase/codebase.contracts.js";

const OAUTH_STATE_COOKIE = "infrai_github_state";

function equalState(
  cookieState: string | undefined,
  queryState: string,
): boolean {
  if (!cookieState) return false;
  const cookieBuffer = Buffer.from(cookieState);
  const queryBuffer = Buffer.from(queryState);
  return (
    cookieBuffer.length === queryBuffer.length &&
    timingSafeEqual(cookieBuffer, queryBuffer)
  );
}

@Controller("integrations/github")
export class GitHubController {
  constructor(
    private readonly config: GitHubConfig,
    private readonly githubApi: GitHubApiService,
    private readonly oauthState: GitHubOAuthStateService,
    private readonly integration: GitHubIntegrationService,
    private readonly codebasePublisher: CodebasePublisher,
  ) {}

  @Get("status")
  getStatus() {
    return this.config.getStatus();
  }

  @Post("install")
  @HttpCode(201)
  @UseGuards(SupabaseJwtGuard)
  async install(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ startUrl: string }> {
    const state = await this.oauthState.create(user.id);

    const startUrl = new URL(
      "/v1/integrations/github/install/start",
      this.config.apiPublicUrl,
    );
    startUrl.searchParams.set("state", state);

    return { startUrl: startUrl.toString() };
  }

  @Get("install/start")
  async startInstall(
    @Query() query: GitHubInstallStartQueryDto,
    @Res() response: Response,
  ): Promise<void> {
    await this.oauthState.assertPending(query.state);
    response.cookie(OAUTH_STATE_COOKIE, query.state, {
      httpOnly: true,
      sameSite: "lax",
      secure: this.config.apiPublicUrl.startsWith("https://"),
      path: "/v1/integrations/github/callback",
      maxAge: 10 * 60 * 1000,
    });
    response.redirect(
      302,
      query.mode === "reconnect"
        ? this.githubApi.buildAuthorizationUrl(query.state)
        : this.githubApi.buildInstallationUrl(query.state),
    );
  }

  @Post("reconnect")
  @HttpCode(201)
  @UseGuards(SupabaseJwtGuard)
  async reconnect(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ startUrl: string }> {
    const session = await this.install(user);
    const startUrl = new URL(session.startUrl);
    startUrl.searchParams.set("mode", "reconnect");
    return { startUrl: startUrl.toString() };
  }

  @Get("callback")
  async callback(
    @Query() query: GitHubCallbackQueryDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    if (
      !equalState(
        request.cookies?.[OAUTH_STATE_COOKIE] as string | undefined,
        query.state,
      )
    ) {
      response
        .status(401)
        .json({ message: "GitHub OAuth state cookie is invalid" });
      return;
    }

    const { ownerId, context } = await this.oauthState.consumeContext(
      query.state,
    );
    response.clearCookie(OAUTH_STATE_COOKIE, {
      path: "/v1/integrations/github/callback",
    });
    if (context) {
      const publication = publicationContextSchema.parse(context);
      const redirect = new URL(
        `/projetos/${publication.projectId}/codebase`,
        this.config.webAppUrl,
      );
      if (query.error || !query.code) {
        redirect.searchParams.set("publication", "cancelled");
        response.redirect(302, redirect.toString());
        return;
      }
      try {
        await this.codebasePublisher.publish(ownerId, query.code, publication);
        redirect.searchParams.set("published", "1");
      } catch {
        // The authenticated delivery endpoint exposes the persisted, sanitized error.
        redirect.searchParams.set("publication", "failed");
      }
      response.redirect(302, redirect.toString());
      return;
    }
    if (query.error || !query.code) {
      response.redirect(
        302,
        new URL(
          "/integracoes/github/callback?error=authorization_cancelled",
          this.config.webAppUrl,
        ).toString(),
      );
      return;
    }
    const installation =
      query.installation_id === undefined
        ? await this.integration.reconnect(ownerId, query.code)
        : await this.integration.finishInstallation(
            ownerId,
            query.code,
            query.installation_id,
          );

    response.clearCookie(OAUTH_STATE_COOKIE, {
      path: "/v1/integrations/github/callback",
    });
    const redirect = new URL(
      "/integracoes/github/callback",
      this.config.webAppUrl,
    );
    redirect.searchParams.set("account", installation.accountLogin);
    response.redirect(302, redirect.toString());
  }

  @Get("installations")
  @UseGuards(SupabaseJwtGuard)
  listInstallations(@CurrentUser() user: AuthenticatedUser) {
    return this.integration.listInstallations(user.id);
  }

  @Get("installations/:installationId/repositories")
  @UseGuards(SupabaseJwtGuard)
  listRepositories(
    @CurrentUser() user: AuthenticatedUser,
    @Param("installationId") installationId: string,
  ) {
    return this.integration.listRepositories(user.id, installationId);
  }

  @Post("projects/:projectId/repository")
  @HttpCode(200)
  @UseGuards(SupabaseJwtGuard)
  connectRepository(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId") projectId: string,
    @Body() body: ConnectRepositoryDto,
  ) {
    return this.integration.connectRepository(
      user.id,
      projectId,
      body.installationId,
      body.repositoryId,
    );
  }
}
