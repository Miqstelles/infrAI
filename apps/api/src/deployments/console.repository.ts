import {
  Injectable,
  NotFoundException,
  ConflictException,
} from "@nestjs/common";
import type { Prisma } from "../generated/prisma/client.js";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../database/prisma.service.js";

@Injectable()
export class ConsoleRepository {
  constructor(private readonly db: PrismaService) {}
  private async lockProject(
    tx: Prisma.TransactionClient,
    ownerId: string,
    projectId: string,
  ) {
    const rows = await tx.$queryRaw<
      Array<{ id: string }>
    >`SELECT id FROM public.projects WHERE id=${projectId}::uuid AND owner_id=${ownerId}::uuid AND archived_at IS NULL FOR UPDATE`;
    if (!rows.length) throw new NotFoundException("Projeto não encontrado.");
  }
  async create(
    ownerId: string,
    projectId: string,
    input: {
      id: string;
      connectionId: string | null;
      region: string;
      encryptedData: string;
      expiresAt: Date;
    },
  ) {
    return this.db.$transaction(async (tx) => {
      await this.lockProject(tx, ownerId, projectId);
      await tx.awsConsoleAuthorization.updateMany({
        where: {
          ownerId,
          projectId,
          status: { in: ["PENDING", "GRANTED"] },
          expiresAt: { lte: new Date() },
        },
        data: { status: "EXPIRED", encryptedData: null },
      });
      if (
        (await tx.awsConsoleAuthorization.count({
          where: {
            ownerId,
            projectId,
            status: { in: ["PENDING", "GRANTED", "CONNECTING"] },
          },
        })) >= 5
      )
        throw new ConflictException(
          "Conclua ou cancele um login AWS antes de iniciar outro.",
        );
      return tx.awsConsoleAuthorization.create({
        data: { ...input, ownerId, projectId },
      });
    });
  }
  async owned(ownerId: string, projectId: string, id: string) {
    const row = await this.db.awsConsoleAuthorization.findFirst({
      where: { id, ownerId, projectId, project: { ownerId, archivedAt: null } },
    });
    if (!row) throw new NotFoundException("Autorização AWS não encontrada.");
    return row;
  }
  async claim(id: string, status: "PENDING" | "GRANTED") {
    const leaseId = randomUUID(),
      now = new Date();
    const result = await this.db.awsConsoleAuthorization.updateMany({
      where: {
        id,
        status,
        expiresAt: { gt: now },
        OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
      },
      data: { leaseId, lockedUntil: new Date(Date.now() + 120000) },
    });
    return result.count === 1 ? leaseId : null;
  }
  async update(
    id: string,
    leaseId: string,
    input: { status?: string; encryptedData?: string | null; expiresAt?: Date },
  ) {
    const result = await this.db.awsConsoleAuthorization.updateMany({
      where: { id, leaseId, status: { in: ["PENDING", "GRANTED"] } },
      data: { ...input, leaseId: null, lockedUntil: null },
    });
    if (result.count !== 1)
      throw new ConflictException(
        "A autorização AWS mudou. Atualize a página.",
      );
  }
  release(id: string, leaseId: string) {
    return this.db.awsConsoleAuthorization.updateMany({
      where: { id, leaseId },
      data: { leaseId: null, lockedUntil: null },
    });
  }
  expire(id: string) {
    return this.db.awsConsoleAuthorization.updateMany({
      where: { id, status: { in: ["PENDING", "GRANTED"] } },
      data: {
        status: "EXPIRED",
        encryptedData: null,
        leaseId: null,
        lockedUntil: null,
      },
    });
  }
  cancel(ownerId: string, projectId: string, id: string) {
    return this.db.awsConsoleAuthorization.updateMany({
      where: {
        id,
        ownerId,
        projectId,
        lockedUntil: null,
        status: { in: ["PENDING", "GRANTED"] },
      },
      data: { status: "CANCELLED", encryptedData: null },
    });
  }
  cleanup() {
    return this.db.awsConsoleAuthorization.updateMany({
      where: {
        status: { in: ["PENDING", "GRANTED"] },
        expiresAt: { lte: new Date() },
        OR: [{ lockedUntil: null }, { lockedUntil: { lt: new Date() } }],
      },
      data: {
        status: "EXPIRED",
        encryptedData: null,
        leaseId: null,
        lockedUntil: null,
      },
    });
  }
  async connection(
    ownerId: string,
    projectId: string,
    id: string,
    leaseId: string,
    input: {
      accountId: string;
      region: string;
      policyArn: string;
      issuer: string;
    },
  ) {
    return this.db.$transaction(async (tx) => {
      await this.lockProject(tx, ownerId, projectId);
      const auth = await tx.awsConsoleAuthorization.findFirst({
        where: {
          id,
          ownerId,
          projectId,
          leaseId,
          status: "GRANTED",
          expiresAt: { gt: new Date() },
        },
      });
      if (!auth)
        throw new ConflictException(
          "A autorização expirou ou está sendo usada. Inicie outro login se necessário.",
        );
      const connectionId = auth.connectionId ?? auth.id;
      const existing = await tx.awsConnection.findFirst({
        where: { id: connectionId, projectId },
      });
      if (existing) {
        if (
          existing.authMode !== "OIDC" ||
          existing.onboardingMethod !== "CONSOLE" ||
          existing.accountId !== input.accountId ||
          existing.region !== input.region ||
          existing.executionPolicyArn !== input.policyArn ||
          existing.oidcIssuer !== input.issuer
        )
          throw new ConflictException(
            "A autorização precisa manter a conta, a região e a policy originais.",
          );
        return existing;
      }
      if ((await tx.awsConnection.count({ where: { projectId } })) >= 10)
        throw new ConflictException("Limite de dez conexões por projeto.");
      const connection = await tx.awsConnection.create({
        data: {
          id: connectionId,
          projectId,
          onboardingMethod: "CONSOLE",
          accountId: input.accountId,
          region: input.region,
          roleArn: `arn:aws:iam::${input.accountId}:role/infrai-${connectionId}`,
          externalId: randomUUID(),
          oidcIssuer: input.issuer,
          executionPolicyArn: input.policyArn,
          bucket: `infrai-state-${input.accountId}-${connectionId}`,
        },
      });
      await tx.awsConsoleAuthorization.update({
        where: { id },
        data: { connectionId },
      });
      return connection;
    });
  }
}
