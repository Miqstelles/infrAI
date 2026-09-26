import { Injectable } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { MONTHLY_UNITS } from "../agent/cost-calculator.js";
@Injectable()
export class CatalogRepository {
  constructor(private readonly db: PrismaService) {}
  async prices(priceIds: string[], client: Prisma.TransactionClient = this.db) {
    return client.servicePrice.findMany({
      where: { id: { in: priceIds } },
      include: { cloudService: { include: { provider: true } } },
    });
  }
  async search(query?: string, client: Prisma.TransactionClient = this.db) {
    const today = new Date(new Date().toISOString().slice(0, 10));
    return client.servicePrice.findMany({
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
  }
  countActive() {
    return this.db.cloudService.count({
      where: { active: true, provider: { active: true } },
    });
  }

  // Maintenance operations used by the local seed, not exposed by HTTP controllers.
  seedUpsertCloudProvider(args: Prisma.CloudProviderUpsertArgs) {
    return this.db.cloudProvider.upsert(args);
  }
  seedUpsertCloudService(args: Prisma.CloudServiceUpsertArgs) {
    return this.db.cloudService.upsert(args);
  }
  seedFindUniqueServicePrice(args: Prisma.ServicePriceFindUniqueArgs) {
    return this.db.servicePrice.findUnique(args);
  }
  seedCreateServicePrice(args: Prisma.ServicePriceCreateArgs) {
    return this.db.servicePrice.create(args);
  }
  seedCountCloudProvider() {
    return this.db.cloudProvider.count();
  }
  seedCountCloudService() {
    return this.db.cloudService.count();
  }
  seedCountServicePrice() {
    return this.db.servicePrice.count();
  }

  seedCreateCloudProvider(args: Prisma.CloudProviderCreateArgs) {
    return this.db.cloudProvider.create(args);
  }
  seedCreateCloudService(args: Prisma.CloudServiceCreateArgs) {
    return this.db.cloudService.create(args);
  }
  updateServiceForMaintenance(args: Prisma.CloudServiceUpdateArgs) {
    return this.db.cloudService.update(args);
  }
}
