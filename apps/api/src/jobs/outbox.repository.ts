import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { JobQueue } from "./job-contracts.js";

// Called inside the same transaction that creates/updates the delivery.
export async function recordJob(
  tx: Prisma.TransactionClient,
  queue: JobQueue,
  entityId: string,
  id: string = randomUUID(),
) {
  await tx.queueOutbox.create({ data: { id, queue, entityId } });
  return id;
}

@Injectable()
export class OutboxRepository {
  constructor(private readonly db: PrismaService) {}
  pending(id?: string) {
    return this.db.queueOutbox.findMany({
      where: { dispatchedAt: null, ...(id ? { id } : {}) },
      orderBy: { createdAt: "asc" },
      take: 100,
    });
  }
  acknowledge(id: string) {
    return this.db.queueOutbox.updateMany({
      where: { id, dispatchedAt: null },
      data: { dispatchedAt: new Date() },
    });
  }
  async terminalFailure(queue: JobQueue, entityId: string, queueJobId: string) {
    const where = { id: entityId, queueJobId };
    const data = { leaseId: null, lockedUntil: null };
    if (queue === "source") {
      await this.db.sourceInspection.updateMany({
        where: { ...where, status: { in: ["PENDENTE", "PROCESSANDO"] } },
        data: { ...data, status: "FALHOU", errorCode: "QUEUE_RETRY_EXHAUSTED" },
      });
    } else if (queue === "terraform") {
      await this.db.artifactGeneration.updateMany({
        where: { ...where, status: { in: ["PENDENTE", "PROCESSANDO"] } },
        data: {
          ...data,
          status: "FALHOU",
          stage: "FAILED",
          completedAt: new Date(),
          sanitizedError: { code: "QUEUE_RETRY_EXHAUSTED" },
        },
      });
    } else if (queue === "deployment") {
      await this.db.deploymentRun.updateMany({
        where: {
          ...where,
          executionStartedAt: null,
          status: { in: ["PLANNING", "APPLYING"] },
        },
        data: {
          status: "FAILED",
          completedAt: new Date(),
          errorCode: "QUEUE_RETRY_EXHAUSTED",
        },
      });
      await this.db.deploymentRun.updateMany({
        where: {
          ...where,
          executionStartedAt: { not: null },
          status: { in: ["PLANNING", "APPLYING"] },
        },
        data: { status: "RECOVERY_REQUIRED", errorCode: "EXECUTION_UNCERTAIN" },
      });
    } else {
      await this.db.codebaseArtifact.updateMany({
        where: { ...where, status: "GENERATING" },
        data: {
          ...data,
          status: "FAILED",
          stage: "FAILED",
          errorCode: "QUEUE_RETRY_EXHAUSTED",
        },
      });
    }
  }
}
