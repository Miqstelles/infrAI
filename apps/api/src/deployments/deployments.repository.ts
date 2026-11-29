import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import {
  ACTIVE_RUNS,
  openSnapshot,
  resultSchema,
  requiresDataLossApproval,
  snapshotHash,
} from "./deployment.contracts.js";
import type { z } from "zod";
import { randomUUID } from "node:crypto";
import { recordJob } from "../jobs/outbox.repository.js";

@Injectable()
export class DeploymentsRepository {
  constructor(private readonly db: PrismaService) {}
  private async lockProject(
    tx: Prisma.TransactionClient,
    ownerId: string,
    projectId: string,
  ) {
    const rows = await tx.$queryRaw<
      Array<{ id: string }>
    >`SELECT id FROM public.projects WHERE id = ${projectId}::uuid AND owner_id = ${ownerId}::uuid AND archived_at IS NULL FOR UPDATE`;
    if (!rows.length) throw new NotFoundException("Projeto não encontrado.");
  }
  async list(ownerId: string, projectId: string) {
    const project = await this.db.project.findFirst({
      where: { id: projectId, ownerId, archivedAt: null },
      select: { id: true, name: true },
    });
    if (!project) throw new NotFoundException("Projeto não encontrado.");
    const [connections, environments] = await Promise.all([
      this.db.awsConnection.findMany({
        where: { projectId },
        omit: { ssoSessionId: true },
        include: {
          ssoSession: {
            select: { status: true, startUrl: true, region: true },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
      this.db.deploymentEnvironment.findMany({
        where: { projectId },
        include: {
          connection: {
            omit: { ssoSessionId: true },
            include: {
              ssoSession: {
                select: { status: true, startUrl: true, region: true },
              },
            },
          },
          runs: {
            orderBy: { createdAt: "desc" },
            take: 20,
            omit: { snapshot: true },
          },
        },
        omit: { lastSnapshot: true },
        orderBy: { createdAt: "asc" },
      }),
    ]);
    return { project, connections, environments };
  }
  async createConnection(
    ownerId: string,
    projectId: string,
    input: {
      id: string;
      accountId: string;
      region: string;
      roleArn: string;
      externalId: string;
      oidcIssuer?: string;
      bucket: string;
      executionPolicyArn: string;
    },
  ) {
    return this.db.$transaction(async (tx) => {
      await this.lockProject(tx, ownerId, projectId);
      if ((await tx.awsConnection.count({ where: { projectId } })) >= 10)
        throw new ConflictException("Limite de dez conexões por projeto.");
      return tx.awsConnection.create({ data: { ...input, projectId } });
    });
  }
  async connection(ownerId: string, projectId: string, id: string) {
    const result = await this.db.awsConnection.findFirst({
      where: { id, projectId, project: { ownerId, archivedAt: null } },
    });
    if (!result) throw new NotFoundException("Conexão AWS não encontrada.");
    return result;
  }
  verifyConnection(id: string, oidcIssuer: string | null) {
    return this.db.awsConnection.update({
      where: { id },
      data: { verifiedAt: new Date(), oidcIssuer },
    });
  }
  async createEnvironment(
    ownerId: string,
    projectId: string,
    input: { id: string; connectionId: string; name: string },
  ) {
    return this.db.$transaction(async (tx) => {
      await this.lockProject(tx, ownerId, projectId);
      const connection = await tx.awsConnection.findFirst({
        where: {
          id: input.connectionId,
          projectId,
          verifiedAt: { not: null },
          OR: [
            {
              authMode: "SSO",
              ssoSessionId: { not: null },
              ssoSession: { status: "CONNECTED" },
            },
            { authMode: "OIDC", oidcIssuer: { not: null } },
          ],
        },
      });
      if (!connection)
        throw new ConflictException(
          "Verifique a conexão AWS antes de criar um ambiente.",
        );
      if (
        await tx.deploymentEnvironment.findFirst({
          where: { projectId, name: input.name },
        })
      )
        throw new ConflictException("Já existe um ambiente com esse nome.");
      if (
        (await tx.deploymentEnvironment.count({ where: { projectId } })) >= 20
      )
        throw new ConflictException("Limite de vinte ambientes por projeto.");
      return tx.deploymentEnvironment.create({ data: { ...input, projectId } });
    });
  }
  async defaultEnvironment(
    ownerId: string,
    projectId: string,
    connectionId: string,
  ) {
    return this.db.$transaction(async (tx) => {
      await this.lockProject(tx, ownerId, projectId);
      const connection = await tx.awsConnection.findFirst({
        where: { id: connectionId, projectId, verifiedAt: { not: null } },
      });
      if (!connection)
        throw new ConflictException(
          "Conecte e autorize a conta AWS antes do deploy.",
        );
      const existing = await tx.deploymentEnvironment.findMany({
        where: { projectId, connectionId },
        orderBy: { createdAt: "asc" },
      });
      if (existing.length === 1) return existing[0]!;
      if (existing.length > 1)
        throw new ConflictException(
          "Selecione o ambiente em Opções avançadas.",
        );
      const name = "principal";
      if (
        await tx.deploymentEnvironment.findFirst({ where: { projectId, name } })
      )
        throw new ConflictException(
          "Selecione o ambiente ou crie um ambiente para esta conta em Opções avançadas.",
        );
      return tx.deploymentEnvironment.create({
        data: { id: randomUUID(), projectId, connectionId, name },
      });
    });
  }
  async environment(ownerId: string, projectId: string, id: string) {
    const result = await this.db.deploymentEnvironment.findFirst({
      where: { id, projectId, project: { ownerId, archivedAt: null } },
      include: {
        connection: { include: { ssoSession: { select: { status: true } } } },
      },
    });
    if (!result) throw new NotFoundException("Ambiente não encontrado.");
    return result;
  }
  async artifacts(ownerId: string, projectId: string) {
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
    const [terraform, codebase] = await Promise.all([
      this.db.artifactGeneration.findMany({
        where: {
          ...scope,
          status: "CONCLUIDA",
          validationReport: { path: ["valid"], equals: true },
        },
        orderBy: { createdAt: "desc" },
        take: 10,
        select: { id: true, validationReport: true, createdAt: true },
      }),
      this.db.codebaseArtifact.findFirst({
        where: {
          projectId,
          project: { ownerId, archivedAt: null },
          status: { in: ["READY", "PUBLISHED"] },
        },
        select: {
          id: true,
          files: true,
          terraformValidation: true,
          createdAt: true,
        },
      }),
    ]);
    return { terraform, codebase };
  }
  async createRun(
    ownerId: string,
    projectId: string,
    environmentId: string,
    input: {
      id: string;
      operation: string;
      snapshot: string;
      contentHash: string;
      autoDeployBy?: string;
    },
  ) {
    return this.db.$transaction(async (tx) => {
      await this.lockProject(tx, ownerId, projectId);
      const env = await tx.deploymentEnvironment.findFirst({
        where: { id: environmentId, projectId },
      });
      if (!env) throw new NotFoundException("Ambiente não encontrado.");
      await tx.deploymentRun.updateMany({
        where: {
          environmentId,
          status: "AWAITING_APPROVAL",
          planExpiresAt: { lte: new Date() },
        },
        data: { status: "EXPIRED", completedAt: new Date() },
      });
      if (
        await tx.deploymentRun.count({
          where: { environmentId, status: { in: ACTIVE_RUNS } },
        })
      )
        throw new ConflictException(
          "Este ambiente já tem uma operação em andamento. Revise ou cancele o plano pendente.",
        );
      const queueJobId = await recordJob(tx, "deployment", input.id);
      return tx.deploymentRun.create({
        data: {
          ...input,
          environmentId,
          executor: "RAILWAY",
          queueJobId,
          logs: ["Aguardando o worker de implantação."],
        },
      });
    });
  }
  async run(ownerId: string, projectId: string, id: string) {
    const run = await this.db.deploymentRun.findFirst({
      where: {
        id,
        environment: { projectId, project: { ownerId, archivedAt: null } },
      },
      include: {
        environment: {
          include: {
            connection: {
              include: { ssoSession: { select: { status: true } } },
            },
          },
        },
      },
    });
    if (!run) throw new NotFoundException("Execução não encontrada.");
    return run;
  }
  async approve(
    ownerId: string,
    projectId: string,
    id: string,
    planHash: string,
  ) {
    return this.db.$transaction(async (tx) => {
      await this.lockProject(tx, ownerId, projectId);
      const queueJobId = randomUUID();
      const result = await tx.deploymentRun.updateMany({
        where: {
          id,
          executor: "RAILWAY",
          status: "AWAITING_APPROVAL",
          planHash,
          planExpiresAt: { gt: new Date() },
          environment: { projectId },
        },
        data: {
          status: "APPLYING",
          phase: "apply",
          taskArn: null,
          queueJobId,
          executor: "RAILWAY",
          executionId: null,
          executionStartedAt: null,
          heartbeatAt: null,
          executorStoppedAt: null,
          logs: ["Plano aprovado. Aguardando o worker de implantação."],
          phaseStartedAt: new Date(),
          approvedAt: new Date(),
          approvedBy: ownerId,
        },
      });
      if (result.count !== 1)
        throw new ConflictException(
          "O plano expirou ou já foi aprovado. Atualize o histórico e gere outro plano se necessário.",
        );
      await recordJob(tx, "deployment", id, queueJobId);
      // Even a partially applied operation must keep the project accessible.
      const run = await tx.deploymentRun.findUniqueOrThrow({ where: { id } });
      await tx.deploymentEnvironment.update({
        where: { id: run.environmentId },
        data: { needsReview: true, lastSnapshot: run.snapshot },
      });
      return run;
    });
  }
  async cancel(ownerId: string, projectId: string, id: string) {
    const result = await this.db.deploymentRun.updateMany({
      where: {
        id,
        status: "AWAITING_APPROVAL",
        environment: { projectId, project: { ownerId, archivedAt: null } },
      },
      data: { status: "CANCELLED", completedAt: new Date() },
    });
    if (result.count !== 1)
      throw new ConflictException(
        "Somente planos aguardando aprovação podem ser cancelados.",
      );
  }
  async claimExecution(id: string, queueJobId: string) {
    const executionId = randomUUID();
    const claimed = await this.db.deploymentRun.updateMany({
      where: {
        id,
        queueJobId,
        executor: "RAILWAY",
        executionStartedAt: null,
        status: { in: ["PLANNING", "APPLYING"] },
      },
      data: {
        executionId,
        executionStartedAt: new Date(),
        heartbeatAt: new Date(),
      },
    });
    if (claimed.count !== 1) return null;
    return this.db.deploymentRun.findUniqueOrThrow({
      where: { id },
      include: {
        environment: {
          include: { connection: true, project: { select: { ownerId: true } } },
        },
      },
    });
  }
  heartbeat(id: string, executionId: string) {
    return this.db.deploymentRun.updateMany({
      where: { id, executionId, executorStoppedAt: null },
      data: { heartbeatAt: new Date() },
    });
  }
  stopped(id: string, executionId: string) {
    return this.db.deploymentRun.updateMany({
      where: { id, executionId },
      data: { executorStoppedAt: new Date() },
    });
  }
  markRecovery(id: string, phase: string) {
    return this.db.deploymentRun.updateMany({
      where: { id, phase, status: { in: ["PLANNING", "APPLYING"] } },
      data: { status: "RECOVERY_REQUIRED", errorCode: "EXECUTION_UNCERTAIN" },
    });
  }
  progress(id: string, phase: string, logs: string[]) {
    return this.db.deploymentRun.updateMany({
      where: { id, phase, status: { in: ["PLANNING", "APPLYING"] } },
      data: { logs },
    });
  }
  pending(afterId?: string) {
    return this.db.deploymentRun.findMany({
      where: {
        ...(afterId ? { id: { gt: afterId } } : {}),
        status: {
          in: [
            "PLANNING",
            "APPLYING",
            "RECOVERY_REQUIRED",
            "AWAITING_APPROVAL",
          ],
        },
      },
      include: { environment: { include: { connection: true } } },
      orderBy: { id: "asc" },
      take: 100,
    });
  }
  async finish(
    id: string,
    phase: string,
    report: z.infer<typeof resultSchema> | null,
    snapshotKey?: Buffer,
  ) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM public.deployment_runs WHERE id = ${id}::uuid FOR UPDATE`;
      const run = await tx.deploymentRun.findUniqueOrThrow({ where: { id } });
      if (
        run.phase !== phase ||
        !["PLANNING", "APPLYING", "RECOVERY_REQUIRED"].includes(run.status)
      )
        return;
      if (
        report &&
        (report.contentHash !== run.contentHash ||
          report.runId !== id ||
          report.phase !== phase ||
          (phase === "apply" && report.planHash !== run.planHash))
      )
        throw new Error("INVALID_RUN_REPORT");
      const success = report?.success === true;
      const awaiting = phase === "plan" && success && !!report?.planHash;
      if (phase === "plan" && success && !awaiting)
        throw new Error("INVALID_RUN_REPORT");
      if (
        awaiting &&
        run.operation === "DEPLOY" &&
        (run.autoDeployBy || snapshotKey) &&
        !report?.siteBuildHash
      ) {
        // An infrastructure-only deploy can plan without building an application.
        if (!snapshotKey) throw new Error("INVALID_SITE_BUILD_REPORT");
        const snapshot = openSnapshot(
          run.snapshot,
          snapshotKey,
          run.environmentId,
        );
        if (snapshotHash(snapshot) !== run.contentHash)
          throw new Error("INVALID_RUN_REPORT");
        if (snapshot.site || snapshot.lambda || snapshot.container)
          throw new Error("INVALID_SITE_BUILD_REPORT");
      }
      let trackRegistry = false;
      if (
        phase === "plan" &&
        run.operation === "DEPLOY" &&
        (report?.registryPreparation ||
          (!report && snapshotKey && run.executionStartedAt))
      ) {
        if (!snapshotKey) throw new Error("INVALID_RUN_REPORT");
        const snapshot = openSnapshot(
          run.snapshot,
          snapshotKey,
          run.environmentId,
        );
        if (
          snapshotHash(snapshot) !== run.contentHash ||
          (report?.registryPreparation && !snapshot.container)
        )
          throw new Error("INVALID_RUN_REPORT");
        trackRegistry = !!snapshot.container;
      }
      const automatic =
        awaiting &&
        !!run.autoDeployBy &&
        run.operation === "DEPLOY" &&
        !requiresDataLossApproval(run.operation, report!.changes);
      const queueJobId = automatic
        ? await recordJob(tx, "deployment", id)
        : null;
      await tx.deploymentRun.update({
        where: { id },
        data: {
          status: automatic
            ? "APPLYING"
            : awaiting
              ? "AWAITING_APPROVAL"
              : success
                ? "SUCCEEDED"
                : "FAILED",
          planHash:
            phase === "plan" ? (report?.planHash ?? null) : run.planHash,
          changes:
            phase === "plan" ? (report?.changes ?? []) : (run.changes ?? []),
          logs: report?.logs ?? [
            "O executor encerrou sem relatório. Revise o estado antes de continuar.",
          ],
          errorCode: success
            ? null
            : (report?.errorCode ?? "REPORT_UNAVAILABLE"),
          planExpiresAt: awaiting
            ? new Date(Date.now() + 15 * 60000)
            : run.planExpiresAt,
          completedAt: awaiting ? null : new Date(),
          ...(success && phase === "apply" && run.operation === "DEPLOY"
            ? {
                siteUrl: report?.siteUrl ?? null,
                apiUrl: report?.apiUrl ?? null,
              }
            : {}),
          ...(phase === "plan" && report?.siteBuildHash
            ? { siteBuildHash: report.siteBuildHash }
            : {}),
          ...(automatic
            ? {
                phase: "apply",
                queueJobId,
                executionId: null,
                executionStartedAt: null,
                heartbeatAt: null,
                executorStoppedAt: null,
                phaseStartedAt: new Date(),
                approvedAt: new Date(),
                approvedBy: run.autoDeployBy,
                logs: [
                  ...report!.logs,
                  "Deploy autorizado pelo usuário. Aguardando a aplicação do plano salvo.",
                ],
              }
            : {}),
        },
      });
      if (automatic || trackRegistry)
        await tx.deploymentEnvironment.update({
          where: { id: run.environmentId },
          data: {
            needsReview: true,
            lastSnapshot: run.snapshot,
            ...(trackRegistry && report?.registryPreparation === "ready"
              ? { hasResources: true }
              : {}),
          },
        });
      if (phase === "apply")
        await tx.deploymentEnvironment.update({
          where: { id: run.environmentId },
          data: {
            needsReview: !success,
            ...(success ? { hasResources: run.operation !== "DESTROY" } : {}),
          },
        });
      return queueJobId;
    });
  }
  expire(id: string) {
    return this.db.deploymentRun.updateMany({
      where: {
        id,
        status: "AWAITING_APPROVAL",
        planExpiresAt: { lte: new Date() },
      },
      data: { status: "EXPIRED", completedAt: new Date() },
    });
  }
}
