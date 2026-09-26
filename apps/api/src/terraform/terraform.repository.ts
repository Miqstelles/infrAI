import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { digest, TEMPLATE_VERSION, type ArtifactFile } from "./aws-template.js";

@Injectable()
export class TerraformRepository {
  constructor(private readonly db: PrismaService) {}
  async alternative(
    ownerId: string,
    projectId: string,
    recommendationId: string,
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
        recommendationId,
        recommendation: {
          status: "CONCLUIDA",
          demandProfile: { projectId, project: { ownerId, archivedAt: null } },
        },
      },
      include: {
        items: { include: { cloudService: { include: { provider: true } } } },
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
        status: "CONCLUIDA",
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
      },
    });
    if (!generation) throw new NotFoundException("Artefato não encontrado.");
    return generation;
  }
  latest(ownerId: string, projectId: string) {
    return this.db.artifactGeneration.findFirst({
      where: {
        generatorVersion: TEMPLATE_VERSION,
        status: "CONCLUIDA",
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
