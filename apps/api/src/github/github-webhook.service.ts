import { Injectable } from "@nestjs/common";
import { GitHubRepository } from "./github.repository.js";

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
  constructor(private readonly repository: GitHubRepository) {}

  async process(
    deliveryId: string,
    eventName: string,
    payload: JsonObject,
  ): Promise<{ duplicate: boolean; handled: boolean }> {
    const action = readAction(payload);
    const created = await this.repository.createDelivery(
      deliveryId,
      eventName,
      action,
    );
    if (!created) return { duplicate: true, handled: false };

    try {
      const handled = await this.handleEvent(eventName, action, payload);
      await this.repository.completeDelivery(deliveryId, handled);
      return { duplicate: false, handled };
    } catch (error) {
      await this.repository.failDelivery(deliveryId, error);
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
      await this.repository.removeInstallation(githubInstallationId);
      return true;
    }

    if (action === "suspend") {
      await this.repository.suspendInstallation(githubInstallationId);
      return true;
    }

    if (action === "unsuspend") {
      await this.repository.activateInstallation(githubInstallationId);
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

    await this.repository.disconnectRepositories(
      githubInstallationId,
      repositoryIds,
    );
    return true;
  }
}
