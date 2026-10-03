import { Injectable, UnauthorizedException } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import { GitHubRepository } from "./github.repository.js";

const STATE_LIFETIME_MS = 10 * 60 * 1000;

function hashState(state: string): string {
  return createHash("sha256").update(state).digest("hex");
}

@Injectable()
export class GitHubOAuthStateService {
  constructor(private readonly repository: GitHubRepository) {}

  async create(
    ownerId: string,
    context?: Record<string, string>,
  ): Promise<string> {
    const state = randomBytes(32).toString("base64url");
    const now = new Date();

    await this.repository.createOAuthState(
      ownerId,
      hashState(state),
      now,
      new Date(now.getTime() + STATE_LIFETIME_MS),
      context,
    );

    return state;
  }

  async assertPending(state: string): Promise<void> {
    const oauthState = await this.repository.findOAuthState(hashState(state));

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

    return this.repository.consumeOAuthState(stateHash, now);
  }
  async consumeContext(state: string) {
    const row = await this.repository.findOAuthState(hashState(state));
    const ownerId = await this.consume(state);
    return { ownerId, context: row?.context ?? null };
  }
}
