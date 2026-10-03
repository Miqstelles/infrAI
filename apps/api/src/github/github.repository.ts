import type { Prisma } from "../generated/prisma/client.js";
import {
  Injectable,
  ConflictException,
  UnauthorizedException,
} from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.js";
import type {
  GitHubInstallation,
  GitHubRepository as GitHubRepositoryData,
} from "./github.types.js";
import {
  GitHubInstallationStatus,
  GitHubWebhookDeliveryStatus,
  GitHubAccountType,
  GitHubRepositorySelection,
} from "../generated/prisma/enums.js";
type InstallationData = {
  accountId: bigint;
  accountLogin: string;
  accountType: GitHubAccountType;
  repositorySelection: GitHubRepositorySelection;
  status: GitHubInstallationStatus;
  permissions: Record<string, string>;
  installedAt: Date;
  suspendedAt: Date | null;
  removedAt: null;
};

@Injectable()
export class GitHubRepository {
  constructor(private readonly prisma: PrismaService) {}
  connectedProject(ownerId: string, projectId: string) {
    return this.prisma.repositoryConnection.findFirst({
      where: {
        projectId,
        disconnectedAt: null,
        archived: false,
        project: { ownerId, archivedAt: null, origin: "EXISTING_CODEBASE" },
        installation: { ownerId, status: "ACTIVE" },
      },
      include: { installation: { select: { githubInstallationId: true } } },
    });
  }
  findOwner(installationId: number) {
    return this.prisma.gitHubInstallation.findUnique({
      where: { githubInstallationId: BigInt(installationId) },
      select: { ownerId: true },
    });
  }
  async saveInstallation(
    ownerId: string,
    installation: GitHubInstallation,
    data: InstallationData,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.gitHubInstallation.upsert({
        where: { githubInstallationId: BigInt(installation.id), ownerId },
        update: data,
        create: {
          ownerId,
          githubInstallationId: BigInt(installation.id),
          ...data,
        },
        select: { id: true, accountLogin: true },
      });
      // Only supersede the same GitHub account after proving current access via OAuth.
      const stale = {
        ownerId,
        accountId: BigInt(installation.account.id),
        githubInstallationId: { not: BigInt(installation.id) },
      };
      await tx.repositoryConnection.updateMany({
        where: { installation: stale, disconnectedAt: null },
        data: { disconnectedAt: new Date() },
      });
      await tx.gitHubInstallation.updateMany({
        where: { ...stale, status: { not: GitHubInstallationStatus.REMOVED } },
        data: {
          status: GitHubInstallationStatus.REMOVED,
          removedAt: new Date(),
        },
      });
      return current;
    });
  }
  async listInstallations(ownerId: string) {
    return this.prisma.gitHubInstallation.findMany({
      where: { ownerId, status: { not: GitHubInstallationStatus.REMOVED } },
      orderBy: { installedAt: "desc" },
      select: {
        id: true,
        githubInstallationId: true,
        accountLogin: true,
        accountType: true,
        repositorySelection: true,
        status: true,
      },
    });
  }
  findActiveInstallation(ownerId: string, id: string) {
    return this.prisma.gitHubInstallation.findFirst({
      where: { id, ownerId, status: GitHubInstallationStatus.ACTIVE },
      select: { id: true, githubInstallationId: true },
    });
  }
  async connectRepository(
    projectId: string,
    installationId: string,
    repositoryId: string,
    repository: GitHubRepositoryData,
  ) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const projects = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM public.projects
          WHERE id = ${projectId}::uuid AND archived_at IS NULL
          FOR UPDATE
        `;
        if (!projects.length)
          throw new ConflictException(
            "O projeto foi excluído. Crie outro projeto para conectar o repositório.",
          );
        return tx.repositoryConnection.upsert({
          where: { projectId },
          update: {
            installationId,
            githubRepositoryId: BigInt(repositoryId),
            ownerLogin: repository.owner.login,
            name: repository.name,
            fullName: repository.full_name,
            defaultBranch: repository.default_branch,
            private: repository.private,
            archived: repository.archived,
            disconnectedAt: null,
          },
          create: {
            projectId,
            installationId,
            githubRepositoryId: BigInt(repositoryId),
            ownerLogin: repository.owner.login,
            name: repository.name,
            fullName: repository.full_name,
            defaultBranch: repository.default_branch,
            private: repository.private,
            archived: repository.archived,
          },
          select: { id: true, fullName: true, defaultBranch: true },
        });
      });
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "P2002"
      ) {
        throw new ConflictException(
          "Este repositório já está conectado a outro projeto. Exclua o projeto anterior no workspace para liberar a conexão.",
        );
      }
      throw error;
    }
  }
  async createOAuthState(
    ownerId: string,
    stateHash: string,
    now: Date,
    expiresAt: Date,
    context?: Prisma.InputJsonValue,
  ) {
    return this.prisma.$transaction([
      this.prisma.gitHubOAuthState.deleteMany({
        where: {
          ownerId,
          OR: [{ expiresAt: { lt: now } }, { consumedAt: { not: null } }],
        },
      }),
      this.prisma.gitHubOAuthState.create({
        data: {
          ownerId,
          stateHash: stateHash,
          expiresAt: expiresAt,
          ...(context ? { context } : {}),
        },
      }),
    ]);
  }
  findOAuthState(stateHash: string) {
    return this.prisma.gitHubOAuthState.findUnique({
      where: { stateHash: stateHash },
      select: { expiresAt: true, consumedAt: true, context: true },
    });
  }
  consumeOAuthState(stateHash: string, now: Date) {
    return this.prisma.$transaction(async (transaction) => {
      const oauthState = await transaction.gitHubOAuthState.findUnique({
        where: { stateHash },
        select: { id: true, ownerId: true, expiresAt: true, consumedAt: true },
      });

      if (
        !oauthState ||
        oauthState.consumedAt ||
        oauthState.expiresAt.getTime() <= now.getTime()
      ) {
        throw new UnauthorizedException(
          "GitHub OAuth state is invalid or expired",
        );
      }

      const claimed = await transaction.gitHubOAuthState.updateMany({
        where: { id: oauthState.id, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });

      if (claimed.count !== 1) {
        throw new UnauthorizedException(
          "GitHub OAuth state was already consumed",
        );
      }

      return oauthState.ownerId;
    });
  }
  async createDelivery(
    deliveryId: string,
    eventName: string,
    action: string | null,
  ): Promise<boolean> {
    try {
      await this.prisma.gitHubWebhookDelivery.create({
        data: { deliveryId, eventName, action },
      });
      return true;
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "P2002"
      ) {
        return false;
      }
      throw error;
    }
  }

  async completeDelivery(deliveryId: string, handled: boolean) {
    return this.prisma.gitHubWebhookDelivery.update({
      where: { deliveryId },
      data: {
        status: handled
          ? GitHubWebhookDeliveryStatus.PROCESSADO
          : GitHubWebhookDeliveryStatus.IGNORADO,
        processedAt: new Date(),
      },
    });
  }

  async failDelivery(deliveryId: string, error: unknown) {
    return this.prisma.gitHubWebhookDelivery.update({
      where: { deliveryId },
      data: {
        status: GitHubWebhookDeliveryStatus.FALHOU,
        processedAt: new Date(),
        sanitizedError: {
          name: error instanceof Error ? error.name : "UnknownError",
          message: "GitHub webhook processing failed",
        },
      },
    });
  }

  async removeInstallation(githubInstallationId: bigint) {
    return this.prisma.gitHubInstallation.updateMany({
      where: { githubInstallationId },
      data: {
        status: GitHubInstallationStatus.REMOVED,
        removedAt: new Date(),
      },
    });
  }

  async suspendInstallation(githubInstallationId: bigint) {
    return this.prisma.gitHubInstallation.updateMany({
      where: { githubInstallationId },
      data: {
        status: GitHubInstallationStatus.SUSPENDED,
        suspendedAt: new Date(),
        removedAt: null,
      },
    });
  }

  async activateInstallation(githubInstallationId: bigint) {
    return this.prisma.gitHubInstallation.updateMany({
      where: { githubInstallationId },
      data: {
        status: GitHubInstallationStatus.ACTIVE,
        suspendedAt: null,
        removedAt: null,
      },
    });
  }

  async disconnectRepositories(
    githubInstallationId: bigint,
    repositoryIds: bigint[],
  ) {
    const installation = await this.prisma.gitHubInstallation.findUnique({
      where: { githubInstallationId },
      select: { id: true },
    });
    if (!installation) return true;

    await this.prisma.repositoryConnection.updateMany({
      where: {
        installationId: installation.id,
        githubRepositoryId: { in: repositoryIds },
        disconnectedAt: null,
      },
      data: { disconnectedAt: new Date() },
    });
  }

  // Maintenance operations used by the local seed, not exposed by HTTP controllers.
  seedFindUniqueGitHubInstallation(
    args: Prisma.GitHubInstallationFindUniqueArgs,
  ) {
    return this.prisma.gitHubInstallation.findUnique(args);
  }
  seedCreateGitHubInstallation(args: Prisma.GitHubInstallationCreateArgs) {
    return this.prisma.gitHubInstallation.create(args);
  }
  seedFindUniqueRepositoryConnection(
    args: Prisma.RepositoryConnectionFindUniqueArgs,
  ) {
    return this.prisma.repositoryConnection.findUnique(args);
  }
  seedCreateRepositoryConnection(args: Prisma.RepositoryConnectionCreateArgs) {
    return this.prisma.repositoryConnection.create(args);
  }
  seedFindUniqueRepositoryDelivery(
    args: Prisma.RepositoryDeliveryFindUniqueArgs,
  ) {
    return this.prisma.repositoryDelivery.findUnique(args);
  }
  seedCreateRepositoryDelivery(args: Prisma.RepositoryDeliveryCreateArgs) {
    return this.prisma.repositoryDelivery.create(args);
  }
  seedCountGitHubInstallation() {
    return this.prisma.gitHubInstallation.count();
  }
  seedCountRepositoryConnection() {
    return this.prisma.repositoryConnection.count();
  }
  seedCountRepositoryDelivery() {
    return this.prisma.repositoryDelivery.count();
  }
}
