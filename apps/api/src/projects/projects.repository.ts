import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Prisma } from "../generated/prisma/client.js";
import { PrismaService } from "../database/prisma.service.js";

@Injectable()
export class ProjectsRepository {
  constructor(private readonly db: PrismaService) {}
  create(
    ownerId: string,
    input: {
      name: string;
      description: string;
      origin: "GREENFIELD" | "EXISTING_CODEBASE";
    },
  ) {
    return this.db.project.create({
      data: { ...input, ownerId },
      select: { id: true, name: true },
    });
  }
  async list(ownerId: string) {
    return this.db.project.findMany({
      where: { ownerId, archivedAt: null },
      orderBy: { updatedAt: "desc" },
      take: 100,
      include: {
        demandProfiles: {
          orderBy: { createdAt: "desc" },
          take: 1,
          include: {
            recommendations: {
              orderBy: { createdAt: "desc" },
              take: 1,
              include: { alternatives: true },
            },
          },
        },
      },
    });
  }
  async remove(ownerId: string, id: string) {
    await this.db.$transaction(async (tx) => {
      // Lock the project before disconnecting, also serializing with GitHub connect.
      const result = await tx.project.updateMany({
        where: { id, ownerId, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (result.count !== 1)
        throw new NotFoundException("Projeto não encontrado.");
      const activeEnvironment = await tx.deploymentEnvironment.findFirst({
        where: {
          projectId: id,
          OR: [
            { hasResources: true },
            { needsReview: true },
            {
              runs: {
                some: {
                  status: {
                    in: [
                      "PLANNING",
                      "APPLYING",
                      "RECOVERY_REQUIRED",
                      "AWAITING_APPROVAL",
                    ],
                  },
                },
              },
            },
          ],
        },
        select: { id: true },
      });
      if (activeEnvironment)
        throw new ConflictException(
          "Destrua os recursos e conclua as operações pendentes antes de excluir o projeto.",
        );
      await tx.repositoryConnection.updateMany({
        where: { projectId: id, disconnectedAt: null },
        data: { disconnectedAt: new Date() },
      });
      await tx.agentSession.updateMany({
        where: { projectId: id, ownerId, status: "ACTIVE" },
        data: { status: "CLOSED" },
      });
    });
    return { id, deleted: true };
  }
  async get(ownerId: string, id: string) {
    const project = await this.db.project.findFirst({
      where: { id, ownerId, archivedAt: null },
      include: {
        demandProfiles: {
          orderBy: { createdAt: "desc" },
          take: 1,
          include: {
            recommendations: {
              orderBy: { createdAt: "desc" },
              take: 1,
              include: {
                alternatives: {
                  orderBy: { estimatedMonthlyCost: "asc" },
                  include: {
                    items: {
                      include: {
                        cloudService: { include: { provider: true } },
                        appliedPrice: true,
                      },
                    },
                  },
                },
                attempts: { orderBy: { startedAt: "desc" }, take: 1 },
              },
            },
          },
        },
      },
    });
    if (!project) throw new NotFoundException("Projeto não encontrado.");
    return project;
  }
  async context(
    ownerId: string,
    projectId: string,
    client: Prisma.TransactionClient = this.db,
  ) {
    const project = await client.project.findFirst({
      where: { id: projectId, ownerId, archivedAt: null },
      select: {
        id: true,
        name: true,
        description: true,
        origin: true,
        demandProfiles: {
          orderBy: { createdAt: "desc" },
          take: 1,
          include: {
            recommendations: {
              orderBy: { createdAt: "desc" },
              take: 1,
              select: {
                summary: true,
                assumptions: true,
                status: true,
                createdAt: true,
                alternatives: {
                  take: 3,
                  select: {
                    name: true,
                    estimatedMonthlyCost: true,
                    architectureSpec: true,
                    currency: true,
                    items: {
                      take: 12,
                      select: {
                        quantity: true,
                        justification: true,
                        estimatedMonthlyCost: true,
                        cloudService: { select: { name: true } },
                        appliedPrice: {
                          select: {
                            unitPrice: true,
                            billingUnit: true,
                            region: true,
                            collectedAt: true,
                            sourceUrl: true,
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        repositoryConnection: {
          select: { fullName: true, defaultBranch: true },
        },
        sourceSnapshots: {
          where: {
            inspectionStatus: "CONCLUIDA",
            expiresAt: { gt: new Date() },
            repositoryConnection: {
              disconnectedAt: null,
              installation: { ownerId, status: "ACTIVE" },
            },
          },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { commitSha: true, inspectionReport: true },
        },
        sourceInspections: {
          where: {
            expiresAt: { gt: new Date() },
            connection: {
              disconnectedAt: null,
              installation: { ownerId, status: "ACTIVE" },
            },
          },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: {
            id: true,
            status: true,
            repository: true,
            branch: true,
            commitSha: true,
            processedFiles: true,
            totalFiles: true,
            errorCode: true,
            snapshot: { select: { commitSha: true, inspectionReport: true } },
          },
        },
      },
    });
    if (!project) throw new NotFoundException("Projeto não encontrado.");
    project.sourceSnapshots = project.sourceSnapshots.filter((snapshot) => {
      const report = snapshot.inspectionReport as {
        repository?: string;
      } | null;
      return report?.repository === project.repositoryConnection?.fullName;
    });
    project.sourceInspections = project.sourceInspections.filter(
      (inspection) =>
        inspection.repository === project.repositoryConnection?.fullName &&
        inspection.branch === project.repositoryConnection?.defaultBranch,
    );
    const latestInspection = project.sourceInspections[0];
    if (latestInspection)
      project.sourceSnapshots =
        latestInspection.status === "CONCLUIDA" && latestInspection.snapshot
          ? [latestInspection.snapshot]
          : [];
    return {
      ...project,
      sourceInspections: project.sourceInspections.map(
        ({ snapshot, ...inspection }) => inspection,
      ),
    };
  }

  findOwned(ownerId: string, id: string) {
    return this.db.project.findFirst({
      where: { id, ownerId, archivedAt: null },
      select: { id: true },
    });
  }
  async assertOwned(ownerId: string, projectId: string) {
    const project = await this.findOwned(ownerId, projectId);
    if (!project) throw new NotFoundException("Projeto não encontrado.");
    return project;
  }
  createDemandProfile(
    data: Prisma.DemandProfileUncheckedCreateInput,
    client: Prisma.TransactionClient = this.db,
  ) {
    return client.demandProfile.create({ data });
  }

  // Maintenance operations used by the local seed, not exposed by HTTP controllers.
  seedUpsertProject(args: Prisma.ProjectUpsertArgs) {
    return this.db.project.upsert(args);
  }
  seedFindUniqueDemandProfile(args: Prisma.DemandProfileFindUniqueArgs) {
    return this.db.demandProfile.findUnique(args);
  }
  seedCreateDemandProfile(args: Prisma.DemandProfileCreateArgs) {
    return this.db.demandProfile.create(args);
  }
  seedFindUniqueSourceSnapshot(args: Prisma.SourceSnapshotFindUniqueArgs) {
    return this.db.sourceSnapshot.findUnique(args);
  }
  seedCreateSourceSnapshot(args: Prisma.SourceSnapshotCreateArgs) {
    return this.db.sourceSnapshot.create(args);
  }
  seedCountProject() {
    return this.db.project.count();
  }
  seedCountDemandProfile() {
    return this.db.demandProfile.count();
  }
  seedCountSourceSnapshot() {
    return this.db.sourceSnapshot.count();
  }

  seedCreateProject(args: Prisma.ProjectCreateArgs) {
    return this.db.project.create(args);
  }
  countDemandProfiles(args: Prisma.DemandProfileCountArgs) {
    return this.db.demandProfile.count(args);
  }
}
