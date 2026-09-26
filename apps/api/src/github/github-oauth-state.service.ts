import { Injectable, UnauthorizedException } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import { PrismaService } from "../database/prisma.service.js";

const STATE_LIFETIME_MS = 10 * 60 * 1000;

function hashState(state: string): string {
  return createHash("sha256").update(state).digest("hex");
}

@Injectable()
export class GitHubOAuthStateService {
  constructor(private readonly prisma: PrismaService) {}

  async create(ownerId: string): Promise<string> {
    const state = randomBytes(32).toString("base64url");
    const now = new Date();

    await this.prisma.$transaction([
      this.prisma.gitHubOAuthState.deleteMany({
        where: {
          ownerId,
          OR: [{ expiresAt: { lt: now } }, { consumedAt: { not: null } }],
        },
      }),
      this.prisma.gitHubOAuthState.create({
        data: {
          ownerId,
          stateHash: hashState(state),
          expiresAt: new Date(now.getTime() + STATE_LIFETIME_MS),
        },
      }),
    ]);

    return state;
  }

  async assertPending(state: string): Promise<void> {
    const oauthState = await this.prisma.gitHubOAuthState.findUnique({
      where: { stateHash: hashState(state) },
      select: { expiresAt: true, consumedAt: true },
    });

    if (
      !oauthState ||
      oauthState.consumedAt ||
      oauthState.expiresAt.getTime() <= Date.now()
    ) {
      throw new UnauthorizedException(
        "GitHub OAuth state is invalid or expired",
      );
    }
  }

  async consume(state: string): Promise<string> {
    const stateHash = hashState(state);
    const now = new Date();

    return this.prisma.$transaction(async (transaction) => {
      const oauthState = await transaction.gitHubOAuthState.findUnique({
        where: { stateHash },
        select: { id: true, ownerId: true, expiresAt: true, consumedAt: true },
      });

      if (
        !oauthState ||
        oauthState.consumedAt ||
        oauthState.expiresAt.getTime() <= now.getTime()
      ) {
        throw new UnauthorizedException(
          "GitHub OAuth state is invalid or expired",
        );
      }

      const claimed = await transaction.gitHubOAuthState.updateMany({
        where: { id: oauthState.id, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });

      if (claimed.count !== 1) {
        throw new UnauthorizedException(
          "GitHub OAuth state was already consumed",
        );
      }

      return oauthState.ownerId;
    });
  }
}
