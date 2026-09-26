import { Injectable } from "@nestjs/common";
import {
  GitHubInstallationStatus,
  GitHubWebhookDeliveryStatus,
} from "../generated/prisma/enums.js";
import { PrismaService } from "../database/prisma.service.js";

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readAction(payload: JsonObject): string | null {
  return typeof payload.action === "string" ? payload.action : null;
}

function readInstallationId(payload: JsonObject): bigint | null {
  const installation = payload.installation;
  if (!isObject(installation)) return null;
  const id = installation.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1)
    return null;
  return BigInt(id);
}

@Injectable()
export class GitHubWebhookService {
  constructor(private readonly prisma: PrismaService) {}

  async process(
    deliveryId: string,
    eventName: string,
    payload: JsonObject,
  ): Promise<{ duplicate: boolean; handled: boolean }> {
    const action = readAction(payload);
    const created = await this.createDelivery(deliveryId, eventName, action);
    if (!created) return { duplicate: true, handled: false };

    try {
      const handled = await this.handleEvent(eventName, action, payload);
      await this.prisma.gitHubWebhookDelivery.update({
        where: { deliveryId },
        data: {
          status: handled
            ? GitHubWebhookDeliveryStatus.PROCESSADO
            : GitHubWebhookDeliveryStatus.IGNORADO,
          processedAt: new Date(),
        },
      });
      return { duplicate: false, handled };
    } catch (error) {
      await this.prisma.gitHubWebhookDelivery.update({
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
      throw error;
    }
  }

  private async createDelivery(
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

  private async handleEvent(
    eventName: string,
    action: string | null,
    payload: JsonObject,
  ): Promise<boolean> {
    if (eventName === "installation") {
      return this.handleInstallation(action, payload);
    }
    if (eventName === "installation_repositories" && action === "removed") {
      return this.handleRepositoriesRemoved(payload);
    }
    return false;
  }

  private async handleInstallation(
    action: string | null,
    payload: JsonObject,
  ): Promise<boolean> {
    const githubInstallationId = readInstallationId(payload);
    if (!githubInstallationId) return false;

    if (action === "deleted") {
      await this.prisma.gitHubInstallation.updateMany({
        where: { githubInstallationId },
        data: {
          status: GitHubInstallationStatus.REMOVED,
          removedAt: new Date(),
        },
      });
      return true;
    }

    if (action === "suspend") {
      await this.prisma.gitHubInstallation.updateMany({
        where: { githubInstallationId },
        data: {
          status: GitHubInstallationStatus.SUSPENDED,
          suspendedAt: new Date(),
          removedAt: null,
        },
      });
      return true;
    }

    if (action === "unsuspend") {
      await this.prisma.gitHubInstallation.updateMany({
        where: { githubInstallationId },
        data: {
          status: GitHubInstallationStatus.ACTIVE,
          suspendedAt: null,
          removedAt: null,
        },
      });
      return true;
    }

    return false;
  }

  private async handleRepositoriesRemoved(
    payload: JsonObject,
  ): Promise<boolean> {
    const githubInstallationId = readInstallationId(payload);
    const removed = payload.repositories_removed;
    if (!githubInstallationId || !Array.isArray(removed)) return false;

    const repositoryIds = removed.flatMap((repository) => {
      if (!isObject(repository)) return [];
      const id = repository.id;
      return typeof id === "number" && Number.isSafeInteger(id) && id > 0
        ? [BigInt(id)]
        : [];
    });

    if (repositoryIds.length === 0) return true;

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
    return true;
  }
}
