import {
  Injectable,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.js";
import { randomUUID } from "node:crypto";

@Injectable()
export class SsoRepository {
  constructor(private readonly db: PrismaService) {}
  async create(
    ownerId: string,
    projectId: string,
    input: {
      id: string;
      reconnectId: string | null;
      startUrl: string;
      region: string;
      encryptedData: string;
      intervalSeconds: number;
      expiresAt: Date;
    },
  ) {
    return this.db.$transaction(async (tx) => {
      const project = await tx.$queryRaw<
        Array<{ id: string }>
      >`SELECT id FROM public.projects WHERE id=${projectId}::uuid AND owner_id=${ownerId}::uuid AND archived_at IS NULL FOR UPDATE`;
      if (!project.length)
        throw new NotFoundException("Projeto não encontrado.");
      await tx.awsSsoSession.updateMany({
        where: {
          ownerId,
          projectId,
          status: { in: ["PENDING", "GRANTED"] },
          expiresAt: { lte: new Date() },
        },
        data: { status: "EXPIRED", encryptedData: null },
      });
      if (
        (await tx.awsSsoSession.count({
          where: { ownerId, projectId, status: { in: ["PENDING", "GRANTED"] } },
        })) >= 5
      )
        throw new ConflictException(
          "Conclua ou cancele um login SSO antes de iniciar outro.",
        );
      return tx.awsSsoSession.create({
        data: {
          ...input,
          ownerId,
          projectId,
          nextPollAt: new Date(Date.now() + input.intervalSeconds * 1000),
        },
      });
    });
  }
  async owned(ownerId: string, projectId: string, id: string) {
    const row = await this.db.awsSsoSession.findFirst({
      where: { id, ownerId, projectId, project: { ownerId, archivedAt: null } },
    });
    if (!row) throw new NotFoundException("Login SSO não encontrado.");
    return row;
  }
  async internal(id: string) {
    const row = await this.db.awsSsoSession.findUnique({ where: { id } });
    if (!row) throw new NotFoundException("Sessão SSO não encontrada.");
    return row;
  }
  async claim(
    id: string,
    revision: number,
    status: "PENDING" | "CONNECTED",
    intervalSeconds = 5,
  ) {
    const leaseId = randomUUID();
    const now = new Date();
    const result = await this.db.awsSsoSession.updateMany({
      where: {
        id,
        revision,
        status,
        expiresAt: { gt: now },
        ...(status === "PENDING" ? { nextPollAt: { lte: now } } : {}),
        OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
      },
      data: {
        leaseId,
        lockedUntil: new Date(Date.now() + 60000),
        ...(status === "PENDING"
          ? {
              nextPollAt: new Date(
                Date.now() + Math.max(5, intervalSeconds) * 1000,
              ),
            }
          : {}),
      },
    });
    return result.count === 1 ? leaseId : null;
  }
  async update(
    id: string,
    leaseId: string,
    input: {
      status?: string;
      encryptedData?: string | null;
      expiresAt?: Date;
      intervalSeconds?: number;
      nextPollAt?: Date;
    },
  ) {
    const result = await this.db.awsSsoSession.updateMany({
      where: { id, leaseId, status: { in: ["PENDING", "CONNECTED"] } },
      data: {
        ...input,
        revision: { increment: 1 },
        leaseId: null,
        lockedUntil: null,
      },
    });
    if (result.count !== 1)
      throw new ConflictException("A sessão SSO mudou. Atualize a conexão.");
  }
  release(id: string, leaseId: string) {
    return this.db.awsSsoSession.updateMany({
      where: { id, leaseId },
      data: { leaseId: null, lockedUntil: null },
    });
  }
  expire(id: string) {
    return this.db.awsSsoSession.updateMany({
      where: { id, status: { in: ["PENDING", "GRANTED", "CONNECTED"] } },
      data: {
        status: "EXPIRED",
        encryptedData: null,
        revision: { increment: 1 },
        leaseId: null,
        lockedUntil: null,
      },
    });
  }
  cancel(ownerId: string, projectId: string, id: string) {
    return this.db.awsSsoSession.updateMany({
      where: { id, ownerId, projectId, status: { in: ["PENDING", "GRANTED"] } },
      data: {
        status: "CANCELLED",
        encryptedData: null,
        revision: { increment: 1 },
      },
    });
  }
  expireAbandoned() {
    return this.db.awsSsoSession.updateMany({
      where: {
        status: { in: ["PENDING", "GRANTED"] },
        expiresAt: { lte: new Date() },
      },
      data: {
        status: "EXPIRED",
        encryptedData: null,
        leaseId: null,
        lockedUntil: null,
        revision: { increment: 1 },
      },
    });
  }
  async connect(
    ownerId: string,
    projectId: string,
    id: string,
    input: {
      accountId: string;
      roleName: string;
      region: string;
      sessionExpiresAt: Date;
    },
  ) {
    return this.db.$transaction(async (tx) => {
      const project = await tx.$queryRaw<
        Array<{ id: string }>
      >`SELECT id FROM public.projects WHERE id=${projectId}::uuid AND owner_id=${ownerId}::uuid AND archived_at IS NULL FOR UPDATE`;
      if (!project.length)
        throw new NotFoundException("Projeto não encontrado.");
      await tx.$queryRaw`SELECT id FROM public.aws_sso_sessions WHERE id=${id}::uuid FOR UPDATE`;
      const auth = await tx.awsSsoSession.findFirst({
        where: { id, ownerId, projectId },
      });
      if (!auth) throw new NotFoundException("Login SSO não encontrado.");
      const previous = await tx.awsConnection.findFirst({
        where: { ssoSessionId: id, projectId },
      });
      if (previous) {
        if (
          previous.accountId !== input.accountId ||
          previous.ssoRoleName !== input.roleName ||
          previous.region !== input.region
        )
          throw new ConflictException(
            "Essa autorização já foi vinculada a outro destino.",
          );
        return previous;
      }
      if (auth.status !== "GRANTED" || auth.expiresAt <= new Date())
        throw new ConflictException("O login SSO expirou. Entre novamente.");
      if (auth.reconnectId) {
        const connection = await tx.awsConnection.findFirst({
          where: { id: auth.reconnectId, projectId, authMode: "SSO" },
        });
        if (
          !connection ||
          connection.accountId !== input.accountId ||
          connection.ssoRoleName !== input.roleName ||
          connection.region !== input.region
        )
          throw new ConflictException(
            "A reconexão precisa usar a conta, o perfil e a região originais.",
          );
        if (connection.ssoSessionId)
          await tx.awsSsoSession.update({
            where: { id: connection.ssoSessionId },
            data: {
              status: "RETIRED",
              encryptedData: null,
              revision: { increment: 1 },
              leaseId: null,
              lockedUntil: null,
            },
          });
        await tx.awsSsoSession.update({
          where: { id },
          data: { status: "CONNECTED", expiresAt: input.sessionExpiresAt },
        });
        return tx.awsConnection.update({
          where: { id: connection.id },
          data: { ssoSessionId: id },
        });
      }
      if ((await tx.awsConnection.count({ where: { projectId } })) >= 10)
        throw new ConflictException("Limite de dez conexões por projeto.");
      await tx.awsSsoSession.update({
        where: { id },
        data: { status: "CONNECTED", expiresAt: input.sessionExpiresAt },
      });
      return tx.awsConnection.create({
        data: {
          id,
          projectId,
          authMode: "SSO",
          accountId: input.accountId,
          region: input.region,
          roleArn: null,
          executionPolicyArn: null,
          externalId: randomUUID(),
          ssoRoleName: input.roleName,
          ssoSessionId: id,
          bucket: `infrai-state-${input.accountId}-${id}`,
        },
      });
    });
  }
}
