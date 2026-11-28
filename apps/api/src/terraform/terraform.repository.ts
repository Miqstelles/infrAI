import { recordJob } from "../jobs/outbox.repository.js";
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { digest, TEMPLATE_VERSION, type ArtifactFile } from "./aws-template.js";
import { randomUUID } from "node:crypto";
import { DYNAMIC_VERSION } from "./dynamic-files.js";
import { repairReview, type RepairCheckpoint } from "./generation-review.js";
import type { CostEstimate } from "./cost-estimate.contracts.js";

@Injectable()
export class TerraformRepository {
  constructor(private readonly db: PrismaService) {}
  // Used only by the URL-guarded disposable database integration tests.
  updateGenerationForMaintenance(args: Prisma.ArtifactGenerationUpdateArgs) {
    return this.db.artifactGeneration.update(args);
  }
  async enqueue(
    ownerId: string,
    projectId: string,
    input: {
      alternativeId: string;
      snapshotId: string;
      jobInput: Prisma.InputJsonObject;
    },
  ) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM public.profiles WHERE id = ${ownerId}::uuid FOR UPDATE`;
      const scope = {
        infrastructurePlan: {
          alternative: {
            recommendation: {
              demandProfile: {
                projectId,
                project: { ownerId, archivedAt: null },
              },
            },
          },
        },
      };
      const active = await tx.artifactGeneration.findFirst({
        where: {
          ...scope,
          generatorVersion: DYNAMIC_VERSION,
          status: { in: ["PENDENTE", "PROCESSANDO"] },
        },
      });
      if (active) return active;
      const document = { version: DYNAMIC_VERSION, ...input.jobInput };
      const plan = await tx.infrastructurePlan.upsert({
        where: { alternativeId: input.alternativeId },
        update: {},
        create: {
          alternativeId: input.alternativeId,
          schemaVersion: "plan@2",
          templateVersion: DYNAMIC_VERSION,
          planSha256: digest({ alternativeId: input.alternativeId, document }),
          document,
        },
      });
      const existing = await tx.artifactGeneration.findFirst({
        where: {
          infrastructurePlanId: plan.id,
          sourceSnapshotId: input.snapshotId,
          generatorVersion: DYNAMIC_VERSION,
          status: "CONCLUIDA",
          validationReport: { path: ["valid"], equals: true },
          artifact: { expiresAt: { gt: new Date() } },
        },
      });
      if (existing) return existing;
      const id = randomUUID();
      const queueJobId = await recordJob(tx, "terraform", id);
      return tx.artifactGeneration.create({
        data: {
          id,
          queueJobId,
          infrastructurePlanId: plan.id,
          sourceSnapshotId: input.snapshotId,
          kind: "CODEBASE_WITH_TERRAFORM",
          generatorVersion: DYNAMIC_VERSION,
          terraformVersion: ">=1.14,<2",
          jobInput: input.jobInput,
          stage: "QUEUED",
        },
      });
    });
  }
  async claimGeneration(id: string, queueJobId: string) {
    return this.db.$transaction(async (tx) => {
      const claimed = await tx.artifactGeneration.updateMany({
        where: {
          id,
          queueJobId,
          generatorVersion: DYNAMIC_VERSION,
          status: { in: ["PENDENTE", "PROCESSANDO"] },
        },
        data: {
          status: "PROCESSANDO",
          stage: "CONTEXT",
          startedAt: new Date(),
          completedAt: null,
          sanitizedError: Prisma.DbNull,
          attempts: { increment: 1 },
          leaseId: randomUUID(),
          lockedUntil: new Date(Date.now() + 12 * 60000),
        },
      });
      if (!claimed.count) return null;
      return tx.artifactGeneration.findUnique({
        where: { id },
        include: {
          sourceSnapshot: true,
          infrastructurePlan: {
            include: {
              alternative: {
                include: {
                  recommendation: {
                    include: { demandProfile: { include: { project: true } } },
                  },
                },
              },
            },
          },
        },
      });
    });
  }
  async generationStage(id: string, leaseId: string, stage: string) {
    const result = await this.db.artifactGeneration.updateMany({
      where: {
        id,
        leaseId,
        status: "PROCESSANDO",
        lockedUntil: { gt: new Date() },
      },
      data: { stage },
    });
    if (result.count !== 1)
      throw new ConflictException("GENERATION_LEASE_LOST");
  }
  async checkpointRepair(id: string, leaseId: string, draft: RepairCheckpoint) {
    return this.db.$transaction(async (tx) => {
      const current = await tx.artifactGeneration.findUnique({ where: { id } });
      const previous = repairReview(current?.validationReport);
      const result = await tx.artifactGeneration.updateMany({
        where: {
          id,
          leaseId,
          status: "PROCESSANDO",
          lockedUntil: { gt: new Date() },
        },
        data: {
          validationReport: {
            repairDraft: {
              ...draft,
              firstFailureAt:
                previous?.firstFailureAt ?? new Date().toISOString(),
            },
          },
        },
      });
      if (result.count !== 1)
        throw new ConflictException("GENERATION_LEASE_LOST");
    });
  }
  async finishGeneration(
    id: string,
    leaseId: string,
    input: {
      files: ArtifactFile[];
      validation: object;
      connectionId: string;
      branch: string;
      commitSha: string;
    },
    continuation?: { ownerId: string; projectId: string; contentHash: string },
  ) {
    return this.db.$transaction(async (tx) => {
      const updated = await tx.artifactGeneration.updateMany({
        where: {
          id,
          ...(continuation
            ? {
                status: { in: ["PROCESSANDO", "FALHOU"] },
                validationReport: {
                  path: ["repairDraft", "contentHash"],
                  equals: continuation.contentHash,
                },
                infrastructurePlan: {
                  alternative: {
                    recommendation: {
                      demandProfile: {
                        projectId: continuation.projectId,
                        project: {
                          ownerId: continuation.ownerId,
                          archivedAt: null,
                        },
                      },
                    },
                  },
                },
              }
            : {
                leaseId,
                status: "PROCESSANDO",
                lockedUntil: { gt: new Date() },
              }),
        },
        data: {
          stage:
            "valid" in input.validation && input.validation.valid === false
              ? "COMPLETED_WITH_ERRORS"
              : "COMPLETED",
        },
      });
      if (updated.count !== 1)
        throw new ConflictException("GENERATION_LEASE_LOST");
      const contentHash = digest(input.files);
      await tx.generatedArtifact.create({
        data: {
          generationId: id,
          storageKey: `db://artifact-generations/${id}/validationReport/files`,
          fileName: "infrai-terraform.json",
          contentType: "application/json",
          sizeBytes: Buffer.byteLength(JSON.stringify(input.files)),
          sha256: contentHash,
          expiresAt: new Date(Date.now() + 7 * 86400000),
        },
      });
      await tx.repositoryDelivery.create({
        data: {
          generationId: id,
          repositoryConnectionId: input.connectionId,
          baseBranch: input.branch,
          baseCommitSha: input.commitSha,
          headBranch: `infrai/terraform-${id}`,
        },
      });
      await tx.artifactGeneration.update({
        where: { id },
        data: {
          status: "CONCLUIDA",
          completedAt: new Date(),
          leaseId: null,
          lockedUntil: null,
          validationReport: {
            ...input.validation,
            files: input.files,
            contentHash,
          },
        },
      });
    });
  }
  failGeneration(id: string, leaseId: string, code: string, retry = false) {
    return this.db.artifactGeneration.updateMany({
      where: { id, leaseId, status: "PROCESSANDO" },
      data: {
        status: retry ? "PENDENTE" : "FALHOU",
        stage: retry ? "QUEUED" : "FAILED",
        completedAt: retry ? null : new Date(),
        leaseId: null,
        lockedUntil: null,
        sanitizedError: { code },
      },
    });
  }
  async alternative(
    ownerId: string,
    projectId: string,
    recommendationId: string,
    alternativeId?: string,
  ) {
    // Only recommendations confirmed by this owner's agent session are eligible.
    const session = await this.db.agentSession.findFirst({
      where: {
        ownerId,
        projectId,
        confirmedRecommendationId: recommendationId,
        project: { archivedAt: null, ownerId },
      },
    });
    if (!session)
      throw new NotFoundException(
        "Confirme a arquitetura no consultor antes de gerar Terraform.",
      );
    const alternative = await this.db.architectureAlternative.findFirst({
      where: {
        ...(alternativeId ? { id: alternativeId } : {}),
        recommendationId,
        recommendation: {
          status: "CONCLUIDA",
          demandProfile: { projectId, project: { ownerId, archivedAt: null } },
        },
      },
      include: {
        items: { include: { cloudService: { include: { provider: true } } } },
        recommendation: { select: { assumptions: true } },
      },
      orderBy: { id: "asc" },
    });
    if (!alternative)
      throw new NotFoundException("Arquitetura não encontrada.");
    return alternative;
  }
  async save(input: {
    alternativeId: string;
    snapshotId: string;
    connectionId: string;
    branch: string;
    commitSha: string;
    files: ArtifactFile[];
    validation: object;
    services: object[];
  }) {
    const contentHash = digest(input.files);
    const document = { version: TEMPLATE_VERSION, services: input.services };
    return this.db.$transaction(async (tx) => {
      const plan = await tx.infrastructurePlan.upsert({
        where: { alternativeId: input.alternativeId },
        update: {},
        create: {
          alternativeId: input.alternativeId,
          schemaVersion: "plan@1",
          templateVersion: TEMPLATE_VERSION,
          planSha256: digest({ alternativeId: input.alternativeId, document }),
          document,
        },
      });
      await tx.$queryRaw`SELECT id FROM public.infrastructure_plans WHERE id = ${plan.id}::uuid FOR UPDATE`;
      const existing = await tx.artifactGeneration.findFirst({
        where: {
          infrastructurePlanId: plan.id,
          sourceSnapshotId: input.snapshotId,
          generatorVersion: TEMPLATE_VERSION,
          status: "CONCLUIDA",
        },
        include: { repositoryDelivery: true },
      });
      if (existing) return existing;
      const generation = await tx.artifactGeneration.create({
        data: {
          infrastructurePlanId: plan.id,
          sourceSnapshotId: input.snapshotId,
          kind: "CODEBASE_WITH_TERRAFORM",
          status: "PROCESSANDO",
          generatorVersion: TEMPLATE_VERSION,
          terraformVersion: ">=1.14,<2",
          startedAt: new Date(),
          validationReport: {
            ...input.validation,
            files: input.files,
            contentHash,
          },
        },
      });
      await tx.generatedArtifact.create({
        data: {
          generationId: generation.id,
          storageKey: `db://artifact-generations/${generation.id}/validationReport/files`,
          fileName: "infrai-terraform.json",
          contentType: "application/json",
          sizeBytes: Buffer.byteLength(JSON.stringify(input.files)),
          sha256: contentHash,
          expiresAt: new Date(Date.now() + 7 * 86400000),
        },
      });
      await tx.repositoryDelivery.create({
        data: {
          generationId: generation.id,
          repositoryConnectionId: input.connectionId,
          baseBranch: input.branch,
          baseCommitSha: input.commitSha,
          headBranch: `infrai/terraform-${generation.id}`,
        },
      });
      return tx.artifactGeneration.update({
        where: { id: generation.id },
        data: { status: "CONCLUIDA", completedAt: new Date() },
        include: { repositoryDelivery: true },
      });
    });
  }
  async get(ownerId: string, projectId: string, id: string) {
    const generation = await this.db.artifactGeneration.findFirst({
      where: {
        id,
        infrastructurePlan: {
          alternative: {
            recommendation: {
              demandProfile: {
                projectId,
                project: { ownerId, archivedAt: null },
              },
            },
          },
        },
      },
      include: {
        repositoryDelivery: true,
        sourceSnapshot: true,
        artifact: true,
        infrastructurePlan: {
          select: { alternative: { select: { recommendationId: true } } },
        },
      },
    });
    if (!generation) throw new NotFoundException("Artefato não encontrado.");
    return generation;
  }
  latest(ownerId: string, projectId: string) {
    return this.db.artifactGeneration.findFirst({
      where: {
        generatorVersion: { in: [TEMPLATE_VERSION, DYNAMIC_VERSION] },
        infrastructurePlan: {
          alternative: {
            recommendation: {
              demandProfile: {
                projectId,
                project: { ownerId, archivedAt: null },
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
  }
  async updateCostEstimate(
    ownerId: string,
    projectId: string,
    id: string,
    contentHash: string,
    costEstimate: CostEstimate,
  ) {
    const current = await this.get(ownerId, projectId, id);
    const result = await this.db.artifactGeneration.updateMany({
      where: {
        id,
        status: "CONCLUIDA",
        validationReport: { path: ["contentHash"], equals: contentHash },
        infrastructurePlan: {
          alternative: {
            recommendation: {
              demandProfile: {
                projectId,
                project: { ownerId, archivedAt: null },
              },
            },
          },
        },
      },
      data: {
        validationReport: JSON.parse(
          JSON.stringify({
            ...(current.validationReport as object),
            costEstimate,
          }),
        ),
      },
    });
    if (result.count !== 1)
      throw new ConflictException("O Terraform mudou. Atualize a entrega.");
  }
  async claim(id: string, startedAt: Date) {
    const result = await this.db.repositoryDelivery.updateMany({
      where: {
        id,
        OR: [
          { status: { in: ["PENDENTE", "FALHOU"] } },
          {
            status: "PROCESSANDO",
            startedAt: { lt: new Date(Date.now() - 180000) },
          },
        ],
      },
      data: {
        status: "PROCESSANDO",
        startedAt,
        completedAt: null,
        sanitizedError: Prisma.DbNull,
      },
    });
    if (result.count !== 1)
      throw new ConflictException(
        "Publicação em andamento. Atualize o estado antes de tentar novamente.",
      );
  }
  async complete(
    id: string,
    startedAt: Date,
    headSha: string,
    number: number,
    url: string,
  ) {
    return this.db.repositoryDelivery.updateMany({
      where: { id, startedAt, status: "PROCESSANDO" },
      data: {
        status: "PULL_REQUEST_ABERTO",
        headCommitSha: headSha,
        pullRequestNumber: number,
        pullRequestUrl: url,
      },
    });
  }
  fail(id: string, startedAt: Date) {
    return this.db.repositoryDelivery.updateMany({
      where: { id, startedAt, status: "PROCESSANDO" },
      data: {
        status: "FALHOU",
        completedAt: new Date(),
        sanitizedError: {
          message:
            "Falha ao publicar. A branch pode ter sido criada; repetir retoma a mesma entrega.",
        },
      },
    });
  }
}
