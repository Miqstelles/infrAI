import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "../generated/prisma/client.js";
import { PrismaService } from "../database/prisma.service.js";
import {
  parseInput,
  planSchema,
  sanitize,
  toolSchemas,
  type Plan,
} from "./agent.contracts.js";

export const MONTHLY_UNITS = [
  "instancia-mes",
  "gb-mes",
  "pacote-mes",
  "servico-mes",
  "plano-mes",
];
type Price = {
  id: string;
  cloudServiceId: string;
  currency: string;
  billingUnit: string;
  region: string;
  unitPrice: Prisma.Decimal;
  validFrom: Date;
  validTo: Date | null;
  collectedAt: Date;
  sourceUrl: string;
  cloudService: {
    name: string;
    active: boolean;
    provider: { active: boolean; name: string };
  };
};
export function calculateQuote(
  items: Plan["items"],
  prices: Price[],
  now = new Date(),
) {
  parseInput(toolSchemas.simular_custo, { items });
  const day = new Date(now.toISOString().slice(0, 10));
  if (new Set(items.map((item) => item.priceId)).size !== items.length)
    throw new BadRequestException("Não repita o mesmo preço no plano.");
  const lines = items.map((item) => {
    const price = prices.find((candidate) => candidate.id === item.priceId);
    if (
      !price ||
      !price.cloudService.active ||
      !price.cloudService.provider.active ||
      price.currency !== "USD" ||
      !MONTHLY_UNITS.includes(price.billingUnit) ||
      price.validFrom > day ||
      (price.validTo && price.validTo < day) ||
      price.unitPrice.isNegative() ||
      !price.unitPrice.isFinite()
    ) {
      throw new BadRequestException(
        "Preço indisponível, vencido ou unidade/moeda não suportada. Consulte o catálogo novamente.",
      );
    }
    return {
      ...item,
      cloudServiceId: price.cloudServiceId,
      service: price.cloudService.name,
      provider: price.cloudService.provider.name,
      region: price.region,
      billingUnit: price.billingUnit,
      unitPrice: price.unitPrice.toString(),
      monthlyCost: price.unitPrice
        .mul(item.quantity)
        .toDecimalPlaces(4)
        .toFixed(4),
      collectedAt: price.collectedAt.toISOString(),
      sourceUrl: price.sourceUrl,
    };
  });
  return {
    currency: "USD" as const,
    asOf: day.toISOString().slice(0, 10),
    monthlyCost: lines
      .reduce((sum, line) => sum.add(line.monthlyCost), new Prisma.Decimal(0))
      .toFixed(4),
    limitations:
      "Estimativa das unidades mensais informadas. Não inclui impostos, descontos nem consumo não modelado. Quantidades são premissas para revisão.",
    items: lines,
  };
}
export type Quote = ReturnType<typeof calculateQuote>;

@Injectable()
export class AgentTools {
  constructor(private readonly db: PrismaService) {}
  async project(
    ownerId: string,
    projectId: string,
    tx: Prisma.TransactionClient = this.db,
  ) {
    const project = await tx.project.findFirst({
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
      },
    });
    if (!project) throw new NotFoundException("Projeto não encontrado.");
    return project;
  }
  async quote(plan: Plan["items"], tx: Prisma.TransactionClient = this.db) {
    const prices = await tx.servicePrice.findMany({
      where: { id: { in: plan.map((item) => item.priceId) } },
      include: { cloudService: { include: { provider: true } } },
    });
    return calculateQuote(plan, prices);
  }
  async execute(
    name: string,
    args: unknown,
    ownerId: string,
    projectId: string,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    if (!Object.hasOwn(toolSchemas, name))
      throw new BadRequestException("Ferramenta não permitida.");
    return this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET LOCAL statement_timeout = '2500ms'`;
        const project = await this.project(ownerId, projectId, tx);
        signal.throwIfAborted();
        let result: unknown;
        if (name === "consultar_projeto") {
          parseInput(toolSchemas.consultar_projeto, args);
          // JSON serialization removes Prisma-specific prototypes before sanitization.
          result = JSON.parse(JSON.stringify(project));
        } else if (name === "buscar_catalogo") {
          const { query } = parseInput(toolSchemas.buscar_catalogo, args);
          const today = new Date(new Date().toISOString().slice(0, 10));
          result = await tx.servicePrice.findMany({
            where: {
              currency: "USD",
              billingUnit: { in: MONTHLY_UNITS },
              validFrom: { lte: today },
              OR: [{ validTo: null }, { validTo: { gte: today } }],
              cloudService: {
                active: true,
                provider: { active: true },
                ...(query
                  ? { name: { contains: query, mode: "insensitive" as const } }
                  : {}),
              },
            },
            select: {
              id: true,
              unitPrice: true,
              region: true,
              currency: true,
              billingUnit: true,
              collectedAt: true,
              sourceUrl: true,
              cloudService: {
                select: {
                  name: true,
                  category: true,
                  description: true,
                  limitations: true,
                  provider: { select: { name: true } },
                },
              },
            },
            orderBy: [{ collectedAt: "desc" }, { id: "asc" }],
            take: 30,
          });
          result = JSON.parse(JSON.stringify(result));
        } else if (name === "simular_custo") {
          result = await this.quote(
            parseInput(toolSchemas.simular_custo, args).items,
            tx,
          );
        } else if (name === "propor_plano") {
          const plan = sanitize(parseInput(planSchema, args));
          const quote = await this.quote(plan.items, tx);
          result = { plan, quote, requiresConfirmation: true };
        } else {
          parseInput(toolSchemas.encerrar_consulta, args);
          result = {
            stop: true,
            message: "Continue pelo formulário guiado em /projetos/novo.",
          };
        }
        signal.throwIfAborted();
        return sanitize(result);
      },
      { timeout: 4000, maxWait: 1000 },
    );
  }
}
