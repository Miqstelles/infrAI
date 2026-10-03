import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";

@Injectable()
export class CodebaseRepository {
  constructor(private readonly db: PrismaService) {}
  installation(ownerId: string, id: string) {
    return this.db.gitHubInstallation.findFirst({
      where: { id, ownerId, status: "ACTIVE" },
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
      if (
        current?.repositoryId ||
        current?.status === "PUBLISHED" ||
        (current?.lockedUntil && current.lockedUntil > new Date())
      )
        throw new ConflictException(
          "A publicação já começou. Retome a entrega existente.",
        );
      return tx.codebaseArtifact.upsert({
        where: { projectId },
        create: { projectId, ...input },
        update: {
          ...input,
          status: "READY",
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
        status: { not: "PUBLISHED" },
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
}
