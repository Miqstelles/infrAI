import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { AgentConfig } from "./agent.config.js";
import { AgentRunner } from "./agent.runner.js";
import { AgentTools } from "./agent.tools.js";
import { parseInput, planSchema, redact, sanitize } from "./agent.contracts.js";
import type { LlmMessage } from "./glm.provider.js";

const json = (value: unknown) =>
  JSON.parse(JSON.stringify(sanitize(value))) as Prisma.InputJsonValue;

@Injectable()
export class AgentService {
  constructor(
    private readonly db: PrismaService,
    private readonly config: AgentConfig,
    private readonly tools: AgentTools,
    private readonly runner: AgentRunner,
  ) {}

  async createSession(ownerId: string, projectId: string) {
    this.config.requireKey();
    await this.tools.project(ownerId, projectId);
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
    await this.tools.project(ownerId, projectId);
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
  async message(
    ownerId: string,
    id: string,
    input: { requestId: string; message: string },
  ) {
    this.config.requireKey();
    const leaseId = randomUUID();
    const now = new Date();
    const day = new Date(now.toISOString().slice(0, 10));
    const claimed = await this.db.$transaction(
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
              lte: this.config.sessionBudget - this.config.turnBudget,
            },
            OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
          },
          data: {
            leaseId,
            lockedUntil: new Date(
              now.getTime() + this.config.timeoutMs + 15000,
            ),
            reservedTokens: { increment: this.config.turnBudget },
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
              lte: this.config.dailyBudget - this.config.turnBudget,
            },
          },
          data: { reservedTokens: { increment: this.config.turnBudget } },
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
            model: this.config.model,
            promptVersion: "consultor@1.0.0",
            toolsVersion: "tools@1.0.0",
          },
        });
        return { duplicate: false as const, session, turn };
      },
      { timeout: 5000, maxWait: 2000 },
    );
    if (claimed.duplicate) return this.getSession(ownerId, id);

    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try {
      const history = await this.db.agentTurn.findMany({
        where: { sessionId: id, status: "COMPLETED" },
        orderBy: { createdAt: "desc" },
        take: 4,
        select: { userMessage: true, answer: true },
      });
      const messages: LlmMessage[] = history.reverse().flatMap((turn) => [
        { role: "user" as const, content: turn.userMessage.slice(0, 1000) },
        {
          role: "assistant" as const,
          content: (turn.answer ?? "").slice(0, 1500),
        },
      ]);
      const result = await this.runner.run(
        ownerId,
        claimed.session.projectId,
        messages,
        claimed.turn.userMessage,
        controller.signal,
      );
      await this.db.$transaction(async (tx) => {
        const updated = await tx.agentSession.updateMany({
          where: { id, ownerId, leaseId, lockedUntil: { gt: new Date() } },
          data: {
            lockedUntil: null,
            leaseId: null,
            ...(result.draft
              ? {
                  draft: json({ ...result.draft, model: this.config.model }),
                  draftId: randomUUID(),
                }
              : {}),
            ...(result.stopReason === "escalated" ? { status: "CLOSED" } : {}),
          },
        });
        if (!updated.count)
          throw new ConflictException("Turno expirado. Recarregue a conversa.");
        await tx.agentTurn.update({
          where: { id: claimed.turn.id },
          data: {
            answer: result.answer,
            status:
              result.stopReason === "final_answer" ? "COMPLETED" : "FAILED",
            stopReason: result.stopReason,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            durationMs: Date.now() - started,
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
    } catch (error) {
      // Failure after reservation must not leave a live lease or a permanently processing turn.
      await this.db
        .$transaction(async (tx) => {
          const unlocked = await tx.agentSession.updateMany({
            where: { id, ownerId, leaseId },
            data: { lockedUntil: null, leaseId: null },
          });
          if (unlocked.count)
            await tx.agentTurn.update({
              where: { id: claimed.turn.id },
              data: {
                status: "FAILED",
                stopReason: "persistence_failure",
                answer: "Turno interrompido. Nenhuma proposta foi confirmada.",
              },
            });
        })
        .catch(() => undefined); // The expiring lease also recovers from database outages.
      throw error;
    } finally {
      clearTimeout(timer);
    }
    return this.getSession(ownerId, id);
  }

  async confirm(ownerId: string, id: string, draftId: string) {
    this.config.requireKey();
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
        const plan = parseInput(planSchema, draft?.plan);
        const quote = await this.tools.quote(plan.items, tx);
        const previous = session.draft as {
          quote?: { monthlyCost?: string; items?: unknown };
        };
        if (!isDeepStrictEqual(quote.items, previous.quote?.items))
          throw new ConflictException(
            "Os preços mudaram. Peça uma nova proposta antes de confirmar.",
          );
        const recommendationId = randomUUID();
        await tx.demandProfile.create({
          data: {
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
            recommendations: {
              create: {
                id: recommendationId,
                version: 1,
                status: "PROCESSANDO",
                idempotencyKey: draftId,
                summary: plan.summary,
                assumptions: plan.assumptions,
                llmModel: draft?.model ?? this.config.model,
                alternatives: {
                  create: {
                    name: "Arquitetura revisada",
                    description: plan.summary,
                    currency: quote.currency,
                    estimatedMonthlyCost: quote.monthlyCost,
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
            },
          },
        });
        await tx.recommendation.update({
          where: { id: recommendationId },
          data: { status: "CONCLUIDA", completedAt: new Date() },
        });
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
}
