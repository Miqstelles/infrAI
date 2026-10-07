import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";
import { PrismaService } from "./prisma.service.js";
import { OutboxRepository, recordJob } from "../jobs/outbox.repository.js";
import { CodebaseRepository } from "../codebase/codebase.repository.js";
import { IdentityRepository } from "../identity/identity.repository.js";
import type { JobQueue } from "../jobs/job-contracts.js";

// Maintenance only. This helper cannot connect to an arbitrary database.
// It is not a provider in either the HTTP API or WorkerModule.
export class JobsTestRepository {
  private readonly db: PrismaService;
  readonly outbox: OutboxRepository;
  readonly codebases: CodebaseRepository;
  constructor(config: ConfigService) {
    if (
      config.get("DATABASE_URL") !==
      "postgresql://postgres:local_test_only@127.0.0.1:55439/infrai_agent_test"
    )
      throw new Error("DISPOSABLE_QUEUE_DATABASE_REQUIRED");
    this.db = new PrismaService(config);
    this.outbox = new OutboxRepository(this.db);
    this.codebases = new CodebaseRepository(this.db);
  }
  clearOutbox() {
    return this.db.queueOutbox.deleteMany();
  }
  removeOutbox(ids: string[]) {
    return this.db.queueOutbox.deleteMany({ where: { id: { in: ids } } });
  }
  disconnect() {
    return this.db.$disconnect();
  }
  handoff(id: string) {
    return this.db.queueOutbox.findUnique({ where: { id } });
  }
  countHandoffs(entityId: string) {
    return this.db.queueOutbox.count({ where: { entityId } });
  }
  countPending(ids: string[]) {
    return this.db.queueOutbox.count({
      where: { id: { in: ids }, dispatchedAt: null },
    });
  }
  createHandoff(queue: JobQueue, entityId: string) {
    return this.db.$transaction((tx) => recordJob(tx, queue, entityId));
  }
  rollbackHandoff(id: string) {
    return this.db.$transaction(async (tx) => {
      await recordJob(tx, "source", randomUUID(), id);
      throw new Error("delivery write failed");
    });
  }
  async seedCodebaseOwner(ownerId: string) {
    await new IdentityRepository(this.db).upsertUser({
      id: ownerId,
      email: `${ownerId}@example.test`,
      name: "Queue test",
    });
    const project = await this.db.project.create({
      data: {
        ownerId,
        name: "Queue test",
        description: "Isolated queue test",
        origin: "GREENFIELD",
      },
    });
    const externalId = BigInt(`0x${ownerId.replaceAll("-", "").slice(0, 12)}`);
    const installation = await this.db.gitHubInstallation.create({
      data: {
        ownerId,
        githubInstallationId: externalId,
        accountId: externalId,
        accountLogin: "test",
        accountType: "USER",
        repositorySelection: "SELECTED",
        permissions: {},
        installedAt: new Date(),
      },
    });
    return { projectId: project.id, installationId: installation.id };
  }
  removeOwner(ownerId: string) {
    return this.db.profile.delete({ where: { id: ownerId } });
  }
  artifact(id: string) {
    return this.db.codebaseArtifact.findUnique({ where: { id } });
  }
}
