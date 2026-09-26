import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { AuthenticatedRequest } from "./authenticated-user.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Injectable()
export class SupabaseJwtGuard implements CanActivate {
  private keySet: JWTVerifyGetKey | undefined;

  constructor(private readonly configService: ConfigService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;

    if (!authorization?.startsWith("Bearer ")) {
      throw new UnauthorizedException("Bearer token is required");
    }

    const supabaseUrl = this.configService
      .get<string>("SUPABASE_URL")
      ?.replace(/\/$/, "");
    if (!supabaseUrl) {
      throw new ServiceUnavailableException(
        "Supabase authentication is not configured",
      );
    }

    try {
      const { payload } = await jwtVerify(
        authorization.slice("Bearer ".length),
        this.getKeySet(supabaseUrl),
        {
          issuer: `${supabaseUrl}/auth/v1`,
          audience:
            this.configService.get<string>("SUPABASE_JWT_AUDIENCE") ??
            "authenticated",
        },
      );

      if (typeof payload.sub !== "string" || !UUID_PATTERN.test(payload.sub)) {
        throw new UnauthorizedException("Token subject is invalid");
      }

      request.user = { id: payload.sub };
      return true;
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      throw new UnauthorizedException("Access token is invalid or expired");
    }
  }

  private getKeySet(supabaseUrl: string): JWTVerifyGetKey {
    this.keySet ??= createRemoteJWKSet(
      new URL(`${supabaseUrl}/auth/v1/.well-known/jwks.json`),
    );
    return this.keySet;
  }
}
