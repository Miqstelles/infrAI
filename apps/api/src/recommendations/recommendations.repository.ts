import { Injectable } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { Plan, UnpricedPlan } from "../agent/agent.contracts.js";
import type { Quote } from "../agent/cost-calculator.js";
import { diagramLayoutSchema } from "../agent/diagram-edit.js";
@Injectable()
export class RecommendationsRepository {
  constructor(private readonly db: PrismaService) {}
  async createConfirmedUnpriced(
    demandProfileId: string,
    recommendationId: string,
    draftId: string,
    plan: UnpricedPlan,
    model: string,
    client: Prisma.TransactionClient,
    diagramLayout?: unknown,
  ) {
    await client.recommendation.create({
      data: {
        id: recommendationId,
        demandProfileId,
        version: 1,
        status: "PROCESSANDO",
        idempotencyKey: draftId,
        summary: plan.summary,
        assumptions: plan.assumptions,
        llmModel: model,
        alternatives: {
          create: {
            name: "Arquitetura AWS · custo não estimado",
            description: plan.summary,
            currency: "USD",
            estimatedMonthlyCost: null,
            architectureSpec: {
              ...(diagramLayout
                ? { diagramLayout: diagramLayoutSchema.parse(diagramLayout) }
                : {}),
              provider: plan.provider,
              services: plan.services,
              ...(plan.resources ? { resources: plan.resources } : {}),
              ...(plan.connections !== undefined
                ? { connections: plan.connections }
                : {}),
              ...(plan.codebaseStack
                ? { codebaseStack: plan.codebaseStack }
                : {}),
            },
          },
        },
      },
    });
    return client.recommendation.update({
      where: { id: recommendationId },
      data: { status: "CONCLUIDA", completedAt: new Date() },
    });
  }
  async createConfirmed(
    demandProfileId: string,
    recommendationId: string,
    draftId: string,
    plan: Plan,
    quote: Quote,
    model: string,
    client: Prisma.TransactionClient,
    diagramLayout?: unknown,
  ) {
    await client.recommendation.create({
      data: {
        demandProfileId,
        id: recommendationId,
        version: 1,
        status: "PROCESSANDO",
        idempotencyKey: draftId,
        summary: plan.summary,
        assumptions: plan.assumptions,
        llmModel: model,
        alternatives: {
          create: {
            name: "Arquitetura revisada",
            description: plan.summary,
            currency: quote.currency,
            estimatedMonthlyCost: quote.monthlyCost,
            ...(plan.resources || plan.codebaseStack || diagramLayout
              ? {
                  architectureSpec: {
                    ...(diagramLayout
                      ? {
                          diagramLayout:
                            diagramLayoutSchema.parse(diagramLayout),
                        }
                      : {}),
                    provider: plan.provider ?? "aws",
                    ...(plan.resources ? { resources: plan.resources } : {}),
                    ...(plan.connections !== undefined
                      ? { connections: plan.connections }
                      : {}),
                    ...(plan.codebaseStack
                      ? { codebaseStack: plan.codebaseStack }
                      : {}),
                  },
                }
              : {}),
            items: {
              create: quote.items.map((item) => ({
                cloudServiceId: item.cloudServiceId,
                appliedPriceId: item.priceId,
                quantity: item.quantity,
                justification: item.justification,
                estimatedMonthlyCost: item.monthlyCost,
                configuration: {
                  region: item.region,
                  billingUnit: item.billingUnit,
                  source: "agent-confirmed",
                },
              })),
            },
          },
        },
      },
    });
    return client.recommendation.update({
      where: { id: recommendationId },
      data: { status: "CONCLUIDA", completedAt: new Date() },
    });
  }

  // Maintenance operations used by the local seed, not exposed by HTTP controllers.
  seedFindUniqueInfrastructurePlan(
    args: Prisma.InfrastructurePlanFindUniqueArgs,
  ) {
    return this.db.infrastructurePlan.findUnique(args);
  }
  seedCreateInfrastructurePlan(args: Prisma.InfrastructurePlanCreateArgs) {
    return this.db.infrastructurePlan.create(args);
  }
  seedFindUniqueArtifactGeneration(
    args: Prisma.ArtifactGenerationFindUniqueArgs,
  ) {
    return this.db.artifactGeneration.findUnique(args);
  }
  seedCreateArtifactGeneration(args: Prisma.ArtifactGenerationCreateArgs) {
    return this.db.artifactGeneration.create(args);
  }
  seedFindUniqueRecommendation(args: Prisma.RecommendationFindUniqueArgs) {
    return this.db.recommendation.findUnique(args);
  }
  seedCreateRecommendation(args: Prisma.RecommendationCreateArgs) {
    return this.db.recommendation.create(args);
  }
  seedCountRecommendation() {
    return this.db.recommendation.count();
  }
  seedCountArchitectureAlternative() {
    return this.db.architectureAlternative.count();
  }
  seedCountInfrastructureItem() {
    return this.db.infrastructureItem.count();
  }
  seedCountRecommendationShare() {
    return this.db.recommendationShare.count();
  }
  seedCountRecommendationAttempt() {
    return this.db.recommendationAttempt.count();
  }
  seedCountInfrastructurePlan() {
    return this.db.infrastructurePlan.count();
  }
  seedCountArtifactGeneration() {
    return this.db.artifactGeneration.count();
  }
  seedCountGeneratedArtifact() {
    return this.db.generatedArtifact.count();
  }
  seedCompleted(input: {
    recommendation: Prisma.RecommendationCreateArgs;
    alternatives: Prisma.ArchitectureAlternativeCreateManyArgs;
    items: Prisma.InfrastructureItemCreateManyArgs;
    attempt: Prisma.RecommendationAttemptCreateArgs;
    share: Prisma.RecommendationShareCreateArgs;
    completion: Prisma.RecommendationUpdateArgs;
  }) {
    return this.db.$transaction(async (tx) => {
      await tx.recommendation.create(input.recommendation);
      await tx.architectureAlternative.createMany(input.alternatives);
      await tx.infrastructureItem.createMany(input.items);
      await tx.recommendationAttempt.create(input.attempt);
      await tx.recommendationShare.create(input.share);
      await tx.recommendation.update(input.completion);
    });
  }

  findWithItems(input: { where: { id: string } }) {
    return this.db.recommendation.findUnique({
      where: input.where,
      include: { alternatives: { include: { items: true } } },
    });
  }
}
