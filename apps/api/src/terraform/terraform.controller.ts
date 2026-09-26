import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import { SupabaseJwtGuard } from "../auth/supabase-jwt.guard.js";
import {
  CurrentUser,
  type AuthenticatedUser,
} from "../auth/authenticated-user.js";
import { parseInput } from "../agent/agent.contracts.js";
import { SourceService } from "../source/source.service.js";
import { SourceRepository } from "../source/source.repository.js";
import { TerraformService } from "./terraform.service.js";

@Controller("projects/:projectId/terraform")
@UseGuards(SupabaseJwtGuard)
export class TerraformController {
  constructor(
    private readonly sources: SourceService,
    private readonly sourceRepository: SourceRepository,
    private readonly terraform: TerraformService,
  ) {}
  @Post("inspect") async inspect(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Body() body: unknown,
  ) {
    parseInput(z.strictObject({ consentToAnalyzeCode: z.literal(true) }), body);
    const snapshot = await this.sources.inspect(user.id, projectId);
    return {
      id: snapshot.id,
      report: snapshot.inspectionReport,
      expiresAt: snapshot.expiresAt,
    };
  }
  @Get("inspection") async inspection(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
  ) {
    const snapshot = await this.sourceRepository.latest(user.id, projectId);
    return snapshot
      ? {
          id: snapshot.id,
          report: snapshot.inspectionReport,
          expiresAt: snapshot.expiresAt,
        }
      : null;
  }
  @Post("prepare") prepare(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Body() body: unknown,
  ) {
    const input = parseInput(
      z.strictObject({ recommendationId: z.uuid() }),
      body,
    );
    return this.terraform.prepare(user.id, projectId, input.recommendationId);
  }
  @Get("latest") latest(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
  ) {
    return this.terraform.latest(user.id, projectId);
  }
  @Post(":id/publish") publish(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const input = parseInput(
      z.strictObject({
        confirm: z.literal(true),
        contentHash: z.string().regex(/^[a-f0-9]{64}$/),
      }),
      body,
    );
    return this.terraform.publish(user.id, projectId, id, input.contentHash);
  }
}
