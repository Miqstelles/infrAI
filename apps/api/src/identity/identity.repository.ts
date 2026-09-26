import type { Prisma } from "../generated/prisma/client.js";
import { Injectable } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.js";
@Injectable()
export class IdentityRepository {
  seedCountProfile() {
    return this.db.profile.count();
  }
  constructor(private readonly db: PrismaService) {}
  async upsertUser(user: { id: string; email: string; name: string }) {
    await this.db.$executeRaw`
      INSERT INTO auth.users (id, email, raw_user_meta_data)
      VALUES (${user.id}::uuid, ${user.email}, ${JSON.stringify({ name: user.name })}::jsonb)
      ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, raw_user_meta_data = EXCLUDED.raw_user_meta_data
    `;
    return this.db.profile.upsert({
      where: { id: user.id },
      update: { email: user.email, name: user.name },
      create: user,
    });
  }

  // Maintenance operations used by the local seed, not exposed by HTTP controllers.
  seedCountAuthUser() {
    return this.db.authUser.count();
  }
}
