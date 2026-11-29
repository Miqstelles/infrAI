import { Injectable, ConflictException } from "@nestjs/common";
import { GitHubRepository } from "../github/github.repository.js";
import { GitHubApiService } from "../github/github-api.service.js";
import {
  codebaseSiteFiles,
  readSiteZip,
  siteBuildConfiguration,
  siteSourceZip,
} from "./site-assets.js";
import type { z } from "zod";
import { lambdaBuildConfiguration } from "./lambda-build.js";
import { containerBuildConfiguration } from "./container-build.js";
import type {
  siteSourceSchema,
  siteSettingsSchema,
} from "./deployment.contracts.js";

@Injectable()
export class SiteSourceService {
  constructor(
    private readonly github: GitHubRepository,
    private readonly api: GitHubApiService,
  ) {}
  async pin(
    ownerId: string,
    projectId: string,
    settings: z.infer<typeof siteSettingsSchema>,
    files?: Array<{ path: string; content: string }>,
    target: "site" | "lambda" | "container" = "site",
  ): Promise<z.infer<typeof siteSourceSchema>> {
    if (files)
      return {
        kind: "codebase",
        files: files.filter((f) => !f.path.startsWith("infra/")),
        settings,
      };
    const connection = await this.github.connectedProject(ownerId, projectId);
    if (!connection)
      throw new ConflictException(
        target !== "site"
          ? "Conecte o repositório da aplicação ou gere a codebase antes de fazer o deploy."
          : "Conecte o repositório do frontend ou gere uma codebase antes de publicar o site.",
      );
    const request = await this.api.repositoryClient(
      Number(connection.installation.githubInstallationId),
      Number(connection.githubRepositoryId),
      connection.ownerLogin,
      connection.name,
      false,
      AbortSignal.timeout(30000),
    );
    const commit = await request<{ sha: string }>(
      `/commits/${encodeURIComponent(connection.defaultBranch)}`,
    );
    if (!/^[a-f0-9]{40}$/.test(commit.sha))
      throw new ConflictException(
        "Não foi possível fixar o commit do código da aplicação.",
      );
    return {
      kind: "github",
      connectionId: connection.id,
      repositoryId: String(connection.githubRepositoryId),
      commitSha: commit.sha,
      settings,
    };
  }
  async archive(
    ownerId: string,
    projectId: string,
    source: z.infer<typeof siteSourceSchema>,
    nodeHandlers?: string[],
    container = false,
  ) {
    let files: Record<string, Uint8Array>;
    if (source.kind === "codebase") files = codebaseSiteFiles(source.files);
    else {
      const connection = await this.github.connectedProject(ownerId, projectId);
      if (
        !connection ||
        connection.id !== source.connectionId ||
        String(connection.githubRepositoryId) !== source.repositoryId
      )
        throw new ConflictException(
          "A conexão GitHub mudou. Inicie outro deploy.",
        );
      const archive = await this.api.repositoryArchive(
        Number(connection.installation.githubInstallationId),
        Number(connection.githubRepositoryId),
        connection.ownerLogin,
        connection.name,
        source.commitSha,
        AbortSignal.timeout(90000),
      );
      files = readSiteZip(archive, true);
    }
    const configuration = container
      ? containerBuildConfiguration(files)
      : nodeHandlers
        ? lambdaBuildConfiguration(files, nodeHandlers)
        : siteBuildConfiguration(files, source.settings);
    return {
      bytes: siteSourceZip(files),
      configuration,
    };
  }
}
