import {
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";

@Injectable()
export class SourceRepository {
  constructor(private readonly db: PrismaService) {}
  async generationContext(
    ownerId: string,
    projectId: string,
    snapshotId: string,
  ) {
    const snapshot = await this.latest(ownerId, projectId);
    if (snapshot?.id !== snapshotId)
      throw new ConflictException("SOURCE_CHANGED");
    const files = await this.db.sourceInspectionFile.findMany({
      where: {
        skipped: false,
        content: { not: null },
        inspection: {
          snapshotId,
          projectId,
          status: "CONCLUIDA",
          expiresAt: { gt: new Date() },
          project: { ownerId, archivedAt: null },
        },
      },
      orderBy: { path: "asc" },
      take: 1000,
      select: { path: true, content: true },
    });
    return { snapshot, files };
  }
  // Maintenance only: used by the guarded disposable-database test entrypoint.
  seedUpdateInspection(args: Prisma.SourceInspectionUpdateArgs) {
    return this.db.sourceInspection.update(args);
  }
  async enqueue(ownerId: string, projectId: string) {
    return this.db.$transaction(async (tx) => {
      // Serialize quota and duplicate submissions across replicas.
      await tx.$queryRaw`SELECT id FROM public.profiles WHERE id = ${ownerId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM public.projects WHERE id = ${projectId}::uuid FOR UPDATE`;
      const connection = await tx.repositoryConnection.findFirst({
        where: {
          projectId,
          disconnectedAt: null,
          archived: false,
          project: { ownerId, archivedAt: null, origin: "EXISTING_CODEBASE" },
          installation: { ownerId, status: "ACTIVE" },
        },
      });
      if (!connection)
        throw new NotFoundException(
          "Conecte um repositório ativo antes de analisar.",
        );
      const active = await tx.sourceInspection.findFirst({
        where: { projectId, status: { in: ["PENDENTE", "PROCESSANDO"] } },
      });
      if (active) return active;
      if (
        (await tx.sourceInspection.count({
          where: {
            project: { ownerId },
            createdAt: { gte: new Date(Date.now() - 86400000) },
          },
        })) >= 10
      )
        throw new HttpException(
          "Limite de 10 inspeções de código em 24 horas atingido.",
          429,
        );
      return tx.sourceInspection.create({
        data: {
          projectId,
          repositoryConnectionId: connection.id,
          repositoryId: connection.githubRepositoryId,
          repository: connection.fullName,
          branch: connection.defaultBranch,
          expiresAt: new Date(Date.now() + 7 * 86400000),
        },
      });
    });
  }
  async claim() {
    return this.db.$transaction(async (tx) => {
      const now = new Date();
      await tx.sourceInspection.updateMany({
        where: {
          status: { in: ["PENDENTE", "PROCESSANDO"] },
          OR: [
            { expiresAt: { lte: now } },
            { attempts: { gte: 3 }, lockedUntil: { lt: now } },
          ],
        },
        data: {
          status: "FALHOU",
          errorCode: "RETRY_EXHAUSTED",
          leaseId: null,
          lockedUntil: null,
        },
      });
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM public.source_inspections
        WHERE expires_at > now() AND attempts < 3 AND (attempts = 0 OR available_at <= now())
          AND (status = 'PENDENTE' OR (status = 'PROCESSANDO' AND locked_until < now()))
        ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1
      `;
      if (!rows[0]) return null;
      return tx.sourceInspection.update({
        where: { id: rows[0].id },
        data: {
          status: "PROCESSANDO",
          leaseId: randomUUID(),
          lockedUntil: new Date(Date.now() + 120000),
          attempts: { increment: 1 },
          errorCode: null,
        },
        include: { project: { select: { ownerId: true } } },
      });
    });
  }
  private async fence(
    tx: Prisma.TransactionClient,
    id: string,
    leaseId: string,
  ) {
    const touched = await tx.sourceInspection.updateMany({
      where: {
        id,
        leaseId,
        status: "PROCESSANDO",
        lockedUntil: { gt: new Date() },
      },
      data: { lockedUntil: new Date(Date.now() + 120000) },
    });
    if (touched.count !== 1)
      throw new ConflictException("INSPECTION_LEASE_LOST");
  }
  checkpoint(
    id: string,
    leaseId: string,
    commitSha: string,
    manifest: Prisma.InputJsonValue,
    totalFiles: number,
  ) {
    return this.db.$transaction(async (tx) => {
      await this.fence(tx, id, leaseId);
      await tx.sourceInspection.update({
        where: { id },
        data: { commitSha, manifest, totalFiles },
      });
    });
  }
  async storeFile(
    id: string,
    leaseId: string,
    file: {
      path: string;
      sha: string;
      content: string | null;
      sizeBytes: number;
      skipped: boolean;
      reason: string | null;
    },
  ) {
    await this.db.$transaction(async (tx) => {
      await this.fence(tx, id, leaseId);
      const added = await tx.sourceInspectionFile.createMany({
        data: [{ ...file, inspectionId: id }],
        skipDuplicates: true,
      });
      await tx.sourceInspection.update({
        where: { id },
        data: { processedFiles: { increment: added.count } },
      });
    });
  }
  files(id: string) {
    return this.db.sourceInspectionFile.findMany({
      where: { inspectionId: id },
      orderBy: { path: "asc" },
    });
  }
  async finish(
    id: string,
    leaseId: string,
    data: Prisma.SourceSnapshotUncheckedCreateInput,
  ) {
    return this.db.$transaction(async (tx) => {
      await this.fence(tx, id, leaseId);
      const snapshot = await tx.sourceSnapshot.upsert({
        where: {
          projectId_contentSha256: {
            projectId: data.projectId,
            contentSha256: data.contentSha256,
          },
        },
        create: data,
        update: { expiresAt: data.expiresAt },
      });
      await tx.sourceInspection.update({
        where: { id },
        data: {
          status: "CONCLUIDA",
          snapshotId: snapshot.id,
          leaseId: null,
          lockedUntil: null,
          errorCode: null,
        },
      });
      return snapshot;
    });
  }
  fail(id: string, leaseId: string, errorCode: string, retry: boolean) {
    return this.db.sourceInspection.updateMany({
      where: { id, leaseId, status: "PROCESSANDO" },
      data: {
        status: retry ? "PENDENTE" : "FALHOU",
        errorCode,
        leaseId: null,
        lockedUntil: null,
        availableAt: new Date(Date.now() + 60000),
      },
    });
  }
  async cancel(ownerId: string, projectId: string, id: string) {
    await this.ownedJob(ownerId, projectId, id);
    await this.db.sourceInspection.updateMany({
      where: { id, projectId, status: { in: ["PENDENTE", "PROCESSANDO"] } },
      data: {
        status: "FALHOU",
        errorCode: "CANCELLED",
        leaseId: null,
        lockedUntil: null,
      },
    });
  }
  async ownedJob(ownerId: string, projectId: string, id?: string) {
    const job = await this.db.sourceInspection.findFirst({
      where: {
        ...(id ? { id } : {}),
        projectId,
        project: { ownerId, archivedAt: null },
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });
    if (!job && id)
      throw new NotFoundException("Inspeção não encontrada ou expirada.");
    return job;
  }
  async readableJob(ownerId: string, projectId: string, id?: string) {
    const job = await this.ownedJob(ownerId, projectId, id);
    if (!job || job.status !== "CONCLUIDA")
      throw new ConflictException(
        "Aguarde a inspeção terminar antes de consultar o código.",
      );
    const current = await this.db.repositoryConnection.findFirst({
      where: {
        id: job.repositoryConnectionId,
        projectId,
        disconnectedAt: null,
        archived: false,
        githubRepositoryId: job.repositoryId,
        fullName: job.repository,
        defaultBranch: job.branch,
        project: { ownerId, archivedAt: null },
        installation: { ownerId, status: "ACTIVE" },
      },
    });
    if (!current)
      throw new ConflictException("A conexão mudou. Faça uma nova inspeção.");
    return job;
  }
  async search(
    ownerId: string,
    projectId: string,
    query: string,
    offset = 0,
    id?: string,
  ) {
    const job = await this.readableJob(ownerId, projectId, id);
    const literal = query.replace(/[\\%_]/g, "\\$&");
    const where = {
      inspectionId: job.id,
      skipped: false,
      OR: [
        { path: { contains: literal, mode: "insensitive" as const } },
        { content: { contains: literal, mode: "insensitive" as const } },
      ],
    };
    const files = await this.db.sourceInspectionFile.findMany({
      where,
      orderBy: { path: "asc" },
      skip: offset,
      take: 20,
      select: { path: true, sizeBytes: true },
    });
    const total = await this.db.sourceInspectionFile.count({ where });
    while (files.length > 1 && Buffer.byteLength(JSON.stringify(files)) > 6000)
      files.pop();
    return {
      inspectionId: job.id,
      commitSha: job.commitSha,
      files,
      total,
      nextOffset: offset + files.length < total ? offset + files.length : null,
    };
  }
  async read(
    ownerId: string,
    projectId: string,
    path: string,
    offset = 0,
    id?: string,
  ) {
    const job = await this.readableJob(ownerId, projectId, id);
    const file = await this.db.sourceInspectionFile.findUnique({
      where: { inspectionId_path: { inspectionId: job.id, path } },
    });
    if (!file || file.skipped || file.content === null)
      throw new NotFoundException(
        "Arquivo não indexado. Confira a cobertura da inspeção.",
      );
    const content = file.content.slice(offset, offset + 4000);
    return {
      inspectionId: job.id,
      commitSha: job.commitSha,
      path,
      offset,
      content,
      nextOffset:
        offset + content.length < file.content.length
          ? offset + content.length
          : null,
    };
  }
  async latest(ownerId: string, projectId: string) {
    const job = await this.ownedJob(ownerId, projectId);
    if (job) {
      if (job.status !== "CONCLUIDA" || !job.snapshotId) return null;
      await this.readableJob(ownerId, projectId, job.id);
      return this.db.sourceSnapshot.findFirst({
        where: {
          id: job.snapshotId,
          expiresAt: { gt: new Date() },
          project: { ownerId, archivedAt: null },
        },
      });
    }
    return this.db.sourceSnapshot.findFirst({
      where: {
        projectId,
        project: { ownerId, archivedAt: null },
        kind: "GITHUB_REPOSITORY",
        inspectionStatus: "CONCLUIDA",
        expiresAt: { gt: new Date() },
        repositoryConnection: {
          disconnectedAt: null,
          installation: { ownerId, status: "ACTIVE" },
        },
      },
      orderBy: { createdAt: "desc" },
    });
  }
  save(data: Prisma.SourceSnapshotUncheckedCreateInput) {
    return this.db.sourceSnapshot.upsert({
      where: {
        projectId_contentSha256: {
          projectId: data.projectId,
          contentSha256: data.contentSha256,
        },
      },
      create: data,
      update: { expiresAt: data.expiresAt },
    });
  }
}
