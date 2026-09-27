import {
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import {
  parseInput,
  proposalSchema,
  redact,
  sanitize,
} from "./agent.contracts.js";
import { calculateQuote } from "./cost-calculator.js";
import { ProjectsRepository } from "../projects/projects.repository.js";
import { CatalogRepository } from "../catalog/catalog.repository.js";
import { RecommendationsRepository } from "../recommendations/recommendations.repository.js";
import type { RunResult } from "./agent.runner.js";

type TurnLimits = {
  sessionBudget: number;
  turnBudget: number;
  dailyBudget: number;
  timeoutMs: number;
  model: string;
};
const json = (value: unknown) =>
  JSON.parse(JSON.stringify(sanitize(value))) as Prisma.InputJsonValue;

@Injectable()
export class AgentRepository {
  constructor(
    private readonly db: PrismaService,
    private readonly projects: ProjectsRepository,
    private readonly catalog: CatalogRepository,
    private readonly recommendations: RecommendationsRepository,
  ) {}
  readContext<T>(
    work: (reader: {
      project: (
        ownerId: string,
        projectId: string,
      ) => ReturnType<ProjectsRepository["context"]>;
      catalog: (query?: string) => ReturnType<CatalogRepository["search"]>;
      prices: (ids: string[]) => ReturnType<CatalogRepository["prices"]>;
    }) => Promise<T>,
  ) {
    return this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET LOCAL statement_timeout = '2500ms'`;
        return work({
          project: (ownerId, projectId) =>
            this.projects.context(ownerId, projectId, tx),
          catalog: (query) => this.catalog.search(query, tx),
          prices: (ids) => this.catalog.prices(ids, tx),
        });
      },
      { timeout: 4000, maxWait: 1000 },
    );
  }
  async createSession(ownerId: string, projectId: string) {
    if (
      (await this.db.agentSession.count({
        where: { ownerId, createdAt: { gte: new Date(Date.now() - 86400000) } },
      })) >= 30
    ) {
      throw new HttpException("Limite diário de conversas atingido.", 429);
    }
    return this.db.agentSession.create({
      data: { ownerId, projectId },
      select: { id: true },
    });
  }

  async listSessions(ownerId: string, projectId: string) {
    return this.db.agentSession.findMany({
      where: { ownerId, projectId },
      select: { id: true, status: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
  }

  async getSession(ownerId: string, id: string) {
    const session = await this.db.agentSession.findFirst({
      where: { id, ownerId, project: { ownerId, archivedAt: null } },
      select: {
        id: true,
        projectId: true,
        status: true,
        draft: true,
        draftId: true,
        confirmedRecommendationId: true,
        reservedTokens: true,
        lockedUntil: true,
        turns: {
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          take: 40,
          select: {
            id: true,
            userMessage: true,
            answer: true,
            status: true,
            stopReason: true,
            model: true,
            inputTokens: true,
            outputTokens: true,
            durationMs: true,
            createdAt: true,
            calls: {
              orderBy: { sequence: "asc" },
              select: { name: true, durationMs: true, result: true },
            },
          },
        },
      },
    });
    if (!session) throw new NotFoundException("Conversa não encontrada.");
    return session;
  }

  async claimTurn(
    ownerId: string,
    id: string,
    input: { requestId: string; message: string },
    leaseId: string,
    limits: TurnLimits,
  ) {
    const now = new Date();
    const day = new Date(now.toISOString().slice(0, 10));
    return this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET LOCAL statement_timeout = '3000ms'`;
        const session = await tx.agentSession.findFirst({
          where: { id, ownerId, project: { ownerId, archivedAt: null } },
        });
        if (!session) throw new NotFoundException("Conversa não encontrada.");
        const existing = await tx.agentTurn.findUnique({
          where: {
            sessionId_requestId: { sessionId: id, requestId: input.requestId },
          },
        });
        if (existing) {
          if (existing.userMessage !== redact(input.message))
            throw new ConflictException(
              "requestId já utilizado com outra mensagem.",
            );
          return { duplicate: true as const, session, turn: existing };
        }
        const lock = await tx.agentSession.updateMany({
          where: {
            id,
            ownerId,
            status: "ACTIVE",
            reservedTokens: {
              lte: limits.sessionBudget - limits.turnBudget,
            },
            OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
          },
          data: {
            leaseId,
            lockedUntil: new Date(now.getTime() + limits.timeoutMs + 15000),
            reservedTokens: { increment: limits.turnBudget },
            draft: Prisma.DbNull,
            draftId: null,
          },
        });
        if (lock.count !== 1)
          throw new ConflictException(
            "Conversa ocupada, encerrada ou com orçamento esgotado. Aguarde ou abra uma nova conversa.",
          );
        await tx.agentDailyUsage.upsert({
          where: { ownerId_day: { ownerId, day } },
          create: { ownerId, day },
          update: {},
        });
        const quota = await tx.agentDailyUsage.updateMany({
          where: {
            ownerId,
            day,
            reservedTokens: {
              lte: limits.dailyBudget - limits.turnBudget,
            },
          },
          data: { reservedTokens: { increment: limits.turnBudget } },
        });
        if (quota.count !== 1)
          throw new HttpException(
            "Cota diária do consultor atingida. Use o formulário guiado.",
            429,
          );
        await tx.agentTurn.updateMany({
          where: { sessionId: id, status: "PROCESSING" },
          data: {
            status: "FAILED",
            stopReason: "interrupted",
            answer:
              "Turno interrompido. Envie uma nova mensagem para continuar.",
          },
        });
        const turn = await tx.agentTurn.create({
          data: {
            sessionId: id,
            requestId: input.requestId,
            userMessage: redact(input.message),
            model: limits.model,
            promptVersion: "consultor@1.0.0",
            toolsVersion: "tools@1.0.0",
          },
        });
        return { duplicate: false as const, session, turn };
      },
      { timeout: 5000, maxWait: 2000 },
    );
  }
  async history(id: string) {
    return this.db.agentTurn.findMany({
      where: { sessionId: id, status: "COMPLETED" },
      orderBy: { createdAt: "desc" },
      take: 4,
      select: { userMessage: true, answer: true },
    });
  }
  async completeTurn(
    ownerId: string,
    id: string,
    leaseId: string,
    turnId: string,
    result: RunResult,
    model: string,
    durationMs: number,
  ) {
    return this.db.$transaction(async (tx) => {
      const updated = await tx.agentSession.updateMany({
        where: { id, ownerId, leaseId, lockedUntil: { gt: new Date() } },
        data: {
          lockedUntil: null,
          leaseId: null,
          ...(result.draft
            ? {
                draft: json({ ...result.draft, model }),
                draftId: randomUUID(),
              }
            : {}),
          ...(result.stopReason === "escalated" ? { status: "CLOSED" } : {}),
        },
      });
      if (!updated.count)
        throw new ConflictException("Turno expirado. Recarregue a conversa.");
      await tx.agentTurn.update({
        where: { id: turnId },
        data: {
          answer: result.answer,
          status: result.stopReason === "final_answer" ? "COMPLETED" : "FAILED",
          stopReason: result.stopReason,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          durationMs,
          calls: {
            create: result.calls.map((call) => ({
              ...call,
              arguments: json(call.arguments),
              result: json(call.result),
            })),
          },
        },
      });
    });
  }
  async failTurn(ownerId: string, id: string, leaseId: string, turnId: string) {
    return this.db
      .$transaction(async (tx) => {
        const unlocked = await tx.agentSession.updateMany({
          where: { id, ownerId, leaseId },
          data: { lockedUntil: null, leaseId: null },
        });
        if (unlocked.count)
          await tx.agentTurn.update({
            where: { id: turnId },
            data: {
              status: "FAILED",
              stopReason: "persistence_failure",
              answer: "Turno interrompido. Nenhuma proposta foi confirmada.",
            },
          });
      })
      .catch(() => undefined); // The expiring lease also recovers from database outages.
  }
  async confirm(ownerId: string, id: string, draftId: string, model: string) {
    return this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET LOCAL statement_timeout = '3000ms'`;
        // Fixed SQL, parameterized identifiers. This row lock makes double-clicks idempotent across replicas.
        await tx.$queryRaw`SELECT id FROM public.agent_sessions WHERE id = ${id}::uuid AND owner_id = ${ownerId}::uuid FOR UPDATE`;
        const session = await tx.agentSession.findFirst({
          where: { id, ownerId, project: { ownerId, archivedAt: null } },
        });
        if (!session) throw new NotFoundException("Conversa não encontrada.");
        if (session.draftId !== draftId)
          throw new ConflictException(
            "A proposta mudou. Recarregue e revise antes de confirmar.",
          );
        if (session.confirmedRecommendationId)
          return {
            recommendationId: session.confirmedRecommendationId,
            projectId: session.projectId,
          };
        if (
          session.status !== "ACTIVE" ||
          (session.lockedUntil && session.lockedUntil > new Date())
        )
          throw new ConflictException("Aguarde o turno terminar.");
        const draft = session.draft as {
          plan?: unknown;
          model?: string;
        } | null;
        const plan = parseInput(proposalSchema, draft?.plan);
        const quote =
          "items" in plan
            ? calculateQuote(
                plan.items,
                await this.catalog.prices(
                  plan.items.map((item) => item.priceId),
                  tx,
                ),
              )
            : null;
        const previous = session.draft as {
          quote?: { monthlyCost?: string; items?: unknown };
        };
        if (quote && !isDeepStrictEqual(quote.items, previous.quote?.items))
          throw new ConflictException(
            "Os preços mudaram. Peça uma nova proposta antes de confirmar.",
          );
        const recommendationId = randomUUID();
        const profile = await this.projects.createDemandProfile(
          {
            projectId: session.projectId,
            productType: plan.productType,
            stack: plan.stack,
            estimatedUsers: plan.estimatedUsers,
            monthlyBudget: plan.monthlyBudget,
            requirements: {
              origin: "AGENTE",
              items: plan.requirements,
              confirmedDraftId: draftId,
            },
          },
          tx,
        );
        if ("items" in plan && quote)
          await this.recommendations.createConfirmed(
            profile.id,
            recommendationId,
            draftId,
            plan,
            quote,
            draft?.model ?? model,
            tx,
          );
        else if ("services" in plan)
          await this.recommendations.createConfirmedUnpriced(
            profile.id,
            recommendationId,
            draftId,
            plan,
            draft?.model ?? model,
            tx,
          );
        await tx.agentSession.update({
          where: { id },
          data: {
            status: "CLOSED",
            confirmedRecommendationId: recommendationId,
          },
        });
        return { recommendationId, projectId: session.projectId };
      },
      { timeout: 8000, maxWait: 2000 },
    );
  }

  updateSessionForMaintenance(args: Prisma.AgentSessionUpdateArgs) {
    return this.db.agentSession.update(args);
  }
  createTurnForMaintenance(args: Prisma.AgentTurnCreateArgs) {
    return this.db.agentTurn.create(args);
  }
  browserPrivileges() {
    return this.db
      .$queryRaw`SELECT has_table_privilege('authenticated','public.agent_sessions','INSERT') AS can_insert,
      has_table_privilege('anon','public.agent_turns','SELECT') AS can_read`;
  }
}
