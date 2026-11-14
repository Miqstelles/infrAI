import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(configService: ConfigService) {
    const connectionString = configService.get<string>("DATABASE_URL");
    const poolMax = Number(
      configService.get<string>("DATABASE_POOL_MAX") ?? "5",
    );

    if (!connectionString) {
      throw new Error("DATABASE_URL is required to start the API");
    }

    if (!Number.isInteger(poolMax) || poolMax < 1) {
      throw new Error("DATABASE_POOL_MAX must be a positive integer");
    }

    super({
      adapter: new PrismaPg({
        connectionString,
        max: poolMax,
        connectionTimeoutMillis: 10000,
        query_timeout: 30000,
        keepAlive: true,
        keepAliveInitialDelayMillis: 10000,
      }),
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
