import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
  NotFoundException,
} from "@nestjs/common";
import {
  CurrentUser,
  type AuthenticatedUser,
} from "../auth/authenticated-user.js";
import { SupabaseJwtGuard } from "../auth/supabase-jwt.guard.js";
import { PrismaService } from "../database/prisma.service.js";
import { parseInput, projectInput, sanitize } from "./agent.contracts.js";

@Controller("projects")
@UseGuards(SupabaseJwtGuard)
export class ProjectsController {
  constructor(private readonly db: PrismaService) {}
  @Post() create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ) {
    const input = sanitize(parseInput(projectInput, body));
    return this.db.project.create({
      data: { ...input, ownerId: user.id },
      select: { id: true, name: true },
    });
  }
  @Get() async list(@CurrentUser() user: AuthenticatedUser) {
    const [projects, catalogSize] = await Promise.all([
      this.db.project.findMany({
        where: { ownerId: user.id, archivedAt: null },
        orderBy: { updatedAt: "desc" },
        take: 100,
        include: {
          demandProfiles: {
            orderBy: { createdAt: "desc" },
            take: 1,
            include: {
              recommendations: {
                orderBy: { createdAt: "desc" },
                take: 1,
                include: { alternatives: true },
              },
            },
          },
        },
      }),
      this.db.cloudService.count({
        where: { active: true, provider: { active: true } },
      }),
    ]);
    return { projects, catalogSize };
  }
  @Get(":id") async get(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    const project = await this.db.project.findFirst({
      where: { id, ownerId: user.id, archivedAt: null },
      include: {
        demandProfiles: {
          orderBy: { createdAt: "desc" },
          take: 1,
          include: {
            recommendations: {
              orderBy: { createdAt: "desc" },
              take: 1,
              include: {
                alternatives: {
                  orderBy: { estimatedMonthlyCost: "asc" },
                  include: {
                    items: {
                      include: {
                        cloudService: { include: { provider: true } },
                        appliedPrice: true,
                      },
                    },
                  },
                },
                attempts: { orderBy: { startedAt: "desc" }, take: 1 },
              },
            },
          },
        },
      },
    });
    if (!project) throw new NotFoundException("Projeto não encontrado.");
    return project;
  }
}
