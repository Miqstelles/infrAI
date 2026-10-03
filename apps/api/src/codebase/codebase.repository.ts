import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { scaffoldHash, type ScaffoldFile } from "./codebase.contracts.js";

@Injectable()
export class CodebaseRepository {
  constructor(private readonly db: PrismaService) {}
  installation(ownerId: string, id: string) {
    return this.db.gitHubInstallation.findFirst({
      where: { id, ownerId, status: "ACTIVE" },
    });
  }
  guidedProfile(ownerId: string, projectId: string, recommendationId: string) {
    return this.db.demandProfile.findFirst({
      where: {
        projectId,
        project: { ownerId, archivedAt: null, origin: "GREENFIELD" },
        recommendations: {
          some: { id: recommendationId, status: "CONCLUIDA" },
        },
      },
      select: { productType: true, stack: true, requirements: true },
    });
  }
  async get(ownerId: string, projectId: string, id?: string) {
    return this.db.codebaseArtifact.findFirst({
      where: {
        projectId,
        ...(id ? { id } : {}),
        project: { ownerId, archivedAt: null, origin: "GREENFIELD" },
      },
      include: {
        installation: true,
        project: { select: { ownerId: true, archivedAt: true } },
      },
    });
  }
  async save(
    ownerId: string,
    projectId: string,
    input: {
      installationId: string;
      repositoryName: string;
      private: boolean;
      stack: Prisma.InputJsonValue;
      files: Prisma.InputJsonValue;
      contentHash: string;
      generationInput: Prisma.InputJsonValue;
      deliveryMode: "INITIAL" | "TERRAFORM_PR";
    },
  ) {
    return this.db.$transaction(async (tx) => {
      const project = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM public.projects WHERE id=${projectId}::uuid AND owner_id=${ownerId}::uuid
        AND archived_at IS NULL AND origin='GREENFIELD' FOR UPDATE`;
      if (!project.length)
        throw new NotFoundException("Projeto não encontrado.");
      const current = await tx.codebaseArtifact.findUnique({
        where: { projectId },
      });
      if (current?.status === "GENERATING") {
        const previous = current.generationInput as {
          scaffoldHash?: string;
          planHash?: string;
          deliveryMode?: string;
        } | null;
        const incoming = input.generationInput as {
          scaffoldHash?: string;
          planHash?: string;
          deliveryMode?: string;
        };
        if (
          previous?.scaffoldHash === incoming.scaffoldHash &&
          previous?.planHash === incoming.planHash &&
          current.installationId === input.installationId &&
          current.repositoryName === input.repositoryName &&
          current.private === input.private &&
          previous?.deliveryMode === incoming.deliveryMode
        )
          return current;
        throw new ConflictException(
          "A geração está em andamento. Aguarde antes de alterar o pacote.",
        );
      }
      const backfill =
        input.deliveryMode === "TERRAFORM_PR" &&
        current?.repositoryId &&
        current.commitSha &&
        current.installationId === input.installationId &&
        current.repositoryName === input.repositoryName &&
        current.private === input.private &&
        !current.pullRequestUrl;
      if (
        ((current?.repositoryId || current?.status === "PUBLISHED") &&
          !backfill) ||
        (current?.lockedUntil && current.lockedUntil > new Date())
      )
        throw new ConflictException(
          "A publicação já começou. Retome a entrega existente.",
        );
      const { deliveryMode, ...data } = input;
      return tx.codebaseArtifact.upsert({
        where: { projectId },
        create: { projectId, ...data, status: "GENERATING", stage: "QUEUED" },
        update: {
          ...data,
          status: "GENERATING",
          stage: "QUEUED",
          generationAttempts: 0,
          terraformValidation: Prisma.DbNull,
          errorCode: null,
          leaseId: null,
          lockedUntil: null,
        },
      });
    });
  }
  async claim(ownerId: string, id: string, contentHash: string) {
    const leaseId = randomUUID();
    const result = await this.db.codebaseArtifact.updateMany({
      where: {
        id,
        contentHash,
        status: "READY",
        project: { ownerId, archivedAt: null },
        OR: [{ lockedUntil: null }, { lockedUntil: { lte: new Date() } }],
      },
      data: {
        status: "PUBLISHING",
        leaseId,
        lockedUntil: new Date(Date.now() + 180_000),
        errorCode: null,
      },
    });
    if (result.count !== 1)
      throw new ConflictException(
        "A publicação está em andamento ou a codebase mudou. Atualize a entrega.",
      );
    return leaseId;
  }
  async checkpoint(
    id: string,
    leaseId: string,
    data: {
      repositoryId?: bigint;
      repositoryUrl?: string;
      defaultBranch?: string;
      baseCommitSha?: string;
      commitSha?: string;
      status?: string;
      pullRequestUrl?: string;
    },
  ) {
    const updated = await this.db.codebaseArtifact.updateMany({
      where: {
        id,
        leaseId,
        lockedUntil: { gt: new Date() },
        project: { archivedAt: null },
      },
      data: {
        ...data,
        ...(data.status === "PUBLISHED"
          ? { leaseId: null, lockedUntil: null, errorCode: null }
          : {}),
      },
    });
    if (updated.count !== 1)
      throw new ConflictException(
        "A publicação foi interrompida. Retome a entrega.",
      );
  }
  fail(id: string, leaseId: string, errorCode: string) {
    return this.db.codebaseArtifact.updateMany({
      where: { id, leaseId },
      data: { status: "READY", leaseId: null, lockedUntil: null, errorCode },
    });
  }

  async claimGeneration() {
    return this.db.$transaction(async (tx) => {
      await tx.codebaseArtifact.updateMany({
        where: {
          status: "GENERATING",
          generationAttempts: { gte: 2 },
          lockedUntil: { lte: new Date() },
        },
        data: {
          status: "FAILED",
          stage: "FAILED",
          errorCode: "GENERATION_EXPIRED",
          leaseId: null,
          lockedUntil: null,
        },
      });
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT a.id FROM public.codebase_artifacts a JOIN public.projects p ON p.id=a.project_id
        WHERE a.status='GENERATING' AND a.generation_attempts < 2 AND p.archived_at IS NULL
        AND (a.locked_until IS NULL OR a.locked_until < now())
        ORDER BY a.created_at FOR UPDATE OF a SKIP LOCKED LIMIT 1`;
      if (!rows[0]) return null;
      return tx.codebaseArtifact.update({
        where: { id: rows[0].id },
        data: {
          leaseId: randomUUID(),
          lockedUntil: new Date(Date.now() + 12 * 60000),
          stage: "CONTEXT",
          generationAttempts: { increment: 1 },
        },
        include: { project: true, installation: true },
      });
    });
  }
  async generationStage(id: string, leaseId: string, stage: string) {
    const updated = await this.db.codebaseArtifact.updateMany({
      where: {
        id,
        leaseId,
        status: "GENERATING",
        lockedUntil: { gt: new Date() },
        project: { archivedAt: null },
      },
      data: { stage },
    });
    if (updated.count !== 1)
      throw new ConflictException("GENERATION_LEASE_LOST");
  }
  async finishGeneration(
    id: string,
    leaseId: string,
    files: ScaffoldFile[],
    validation: Prisma.InputJsonValue,
  ) {
    const updated = await this.db.codebaseArtifact.updateMany({
      where: {
        id,
        leaseId,
        status: "GENERATING",
        lockedUntil: { gt: new Date() },
        project: { archivedAt: null },
      },
      data: {
        files,
        contentHash: scaffoldHash(files),
        terraformValidation: validation,
        stage: "COMPLETED",
        status: "READY",
        errorCode: null,
        leaseId: null,
        lockedUntil: null,
      },
    });
    if (updated.count !== 1)
      throw new ConflictException("GENERATION_LEASE_LOST");
  }
  failGeneration(id: string, leaseId: string, errorCode: string) {
    return this.db.codebaseArtifact.updateMany({
      where: { id, leaseId, status: "GENERATING" },
      data: {
        status: "FAILED",
        stage: "FAILED",
        errorCode,
        leaseId: null,
        lockedUntil: null,
      },
    });
  }
}
