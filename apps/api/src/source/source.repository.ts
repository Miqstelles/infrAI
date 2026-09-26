import { Injectable } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";

@Injectable()
export class SourceRepository {
  constructor(private readonly db: PrismaService) {}
  latest(ownerId: string, projectId: string) {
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
