import {
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  GitHubAccountType,
  GitHubInstallationStatus,
  GitHubRepositorySelection,
} from "../generated/prisma/enums.js";
import { GitHubRepository } from "./github.repository.js";
import { ProjectsRepository } from "../projects/projects.repository.js";
import { GitHubApiService } from "./github-api.service.js";
import type {
  GitHubInstallation,
  GitHubRepository as GitHubRepositoryData,
} from "./github.types.js";

@Injectable()
export class GitHubIntegrationService {
  constructor(
    private readonly repository: GitHubRepository,
    private readonly githubApi: GitHubApiService,
    private readonly projects: ProjectsRepository,
  ) {}

  async finishInstallation(
    ownerId: string,
    code: string,
    installationId: number,
  ): Promise<{ accountLogin: string; installationId: string }> {
    const oauthToken = await this.githubApi.exchangeOAuthCode(code);
    await this.githubApi.assertUserCanAccessInstallation(
      oauthToken.access_token,
      installationId,
    );
    const installation = await this.githubApi.getInstallation(installationId);

    return this.saveInstallation(ownerId, installation);
  }

  async reconnect(
    ownerId: string,
    code: string,
  ): Promise<{ accountLogin: string; installationId: string }> {
    const token = await this.githubApi.exchangeOAuthCode(code);
    const installations = await this.githubApi.listUserInstallations(
      token.access_token,
    );
    let firstSaved:
      { accountLogin: string; installationId: string } | undefined;
    for (const installation of installations) {
      if (installation.suspended_at) continue;
      const existing = await this.repository.findOwner(installation.id);
      // User authorization must never transfer an installation from another workspace.
      if (existing && existing.ownerId !== ownerId) continue;
      const saved = await this.saveInstallation(ownerId, installation);
      firstSaved ??= saved;
    }
    if (!firstSaved) {
      throw new BadRequestException(
        "Nenhuma instalação ativa disponível para esta conta. Instale o GitHub App em uma conta autorizada e volte ao infrAI.",
      );
    }
    return firstSaved;
  }

  private async saveInstallation(
    ownerId: string,
    installation: GitHubInstallation,
  ) {
    const existing = await this.repository.findOwner(installation.id);

    if (existing && existing.ownerId !== ownerId) {
      throw new ConflictException(
        "This GitHub installation is already associated with another user",
      );
    }

    const saved = await this.repository.saveInstallation(
      ownerId,
      installation,
      this.mapInstallation(installation),
    );

    return {
      accountLogin: saved.accountLogin,
      installationId: saved.id,
    };
  }

  async listInstallations(ownerId: string): Promise<
    Array<{
      id: string;
      githubInstallationId: string;
      accountLogin: string;
      accountType: GitHubAccountType;
      repositorySelection: GitHubRepositorySelection;
      status: GitHubInstallationStatus;
    }>
  > {
    const installations = await this.repository.listInstallations(ownerId);

    return installations.map((installation) => ({
      ...installation,
      githubInstallationId: installation.githubInstallationId.toString(),
    }));
  }

  async listRepositories(
    ownerId: string,
    installationId: string,
  ): Promise<
    Array<{
      id: string;
      name: string;
      fullName: string;
      private: boolean;
      archived: boolean;
      defaultBranch: string;
      ownerLogin: string;
    }>
  > {
    const installation = await this.requireActiveInstallation(
      ownerId,
      installationId,
    );
    const repositories = await this.githubApi.listRepositories(
      Number(installation.githubInstallationId),
    );
    return repositories.map((repository) =>
      this.serializeRepository(repository),
    );
  }

  async connectRepository(
    ownerId: string,
    projectId: string,
    installationId: string,
    repositoryId: string,
  ): Promise<{ id: string; fullName: string; defaultBranch: string }> {
    const [project, installation] = await Promise.all([
      this.projects.findOwned(ownerId, projectId),
      this.requireActiveInstallation(ownerId, installationId),
    ]);

    if (!project) {
      throw new NotFoundException("Project was not found");
    }

    const repositories = await this.githubApi.listRepositories(
      Number(installation.githubInstallationId),
    );
    const repository = repositories.find(
      (candidate) => String(candidate.id) === repositoryId,
    );

    if (!repository) {
      throw new ForbiddenException(
        "Repository is not accessible to this GitHub installation",
      );
    }

    return this.repository.connectRepository(
      projectId,
      installationId,
      repositoryId,
      repository,
    );
  }

  private async requireActiveInstallation(ownerId: string, id: string) {
    const installation = await this.repository.findActiveInstallation(
      ownerId,
      id,
    );

    if (!installation) {
      throw new NotFoundException("Active GitHub installation was not found");
    }

    return installation;
  }

  private mapInstallation(installation: GitHubInstallation) {
    return {
      accountId: BigInt(installation.account.id),
      accountLogin: installation.account.login,
      accountType:
        installation.account.type === "Organization"
          ? GitHubAccountType.ORGANIZATION
          : GitHubAccountType.USER,
      repositorySelection:
        installation.repository_selection === "all"
          ? GitHubRepositorySelection.ALL
          : GitHubRepositorySelection.SELECTED,
      status: installation.suspended_at
        ? GitHubInstallationStatus.SUSPENDED
        : GitHubInstallationStatus.ACTIVE,
      permissions: installation.permissions,
      installedAt: new Date(installation.created_at),
      suspendedAt: installation.suspended_at
        ? new Date(installation.suspended_at)
        : null,
      removedAt: null,
    };
  }

  private serializeRepository(repository: GitHubRepositoryData) {
    return {
      id: String(repository.id),
      name: repository.name,
      fullName: repository.full_name,
      private: repository.private,
      archived: repository.archived,
      defaultBranch: repository.default_branch,
      ownerLogin: repository.owner.login,
    };
  }
}
