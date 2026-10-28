import {
  Body,
  Controller,
  Get,
  HttpCode,
  Query,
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
import { costEstimateInput } from "./cost-estimate.contracts.js";

@Controller("projects/:projectId/terraform")
@UseGuards(SupabaseJwtGuard)
export class TerraformController {
  constructor(
    private readonly sources: SourceService,
    private readonly sourceRepository: SourceRepository,
    private readonly terraform: TerraformService,
  ) {}
  @Post("inspect") @HttpCode(202) async inspect(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Body() body: unknown,
  ) {
    parseInput(z.strictObject({ consentToAnalyzeCode: z.literal(true) }), body);
    return this.sources.inspect(user.id, projectId);
  }
  @Get("inspections/latest") latestInspection(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
  ) {
    return this.sources.status(user.id, projectId);
  }
  @Get("inspections/:id") inspectionStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.sources.status(user.id, projectId, id);
  }
  @Post("inspections/:id/cancel") async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    await this.sourceRepository.cancel(user.id, projectId, id);
    return this.sources.status(user.id, projectId, id);
  }
  @Get("inspections/:id/files") files(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: unknown,
  ) {
    const input = parseInput(
      z.strictObject({
        query: z.string().max(120).default(""),
        offset: z.coerce.number().int().min(0).max(1000).default(0),
      }),
      query,
    );
    return this.sourceRepository.search(
      user.id,
      projectId,
      input.query,
      input.offset,
      id,
    );
  }
  @Get("inspections/:id/file") file(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: unknown,
  ) {
    const input = parseInput(
      z.strictObject({
        path: z.string().min(1).max(1024),
        offset: z.coerce.number().int().min(0).max(1000000).default(0),
      }),
      query,
    );
    return this.sourceRepository.read(
      user.id,
      projectId,
      input.path,
      input.offset,
      id,
    );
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
  @Post("prepare") @HttpCode(202) prepare(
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
  @Post(":id/continue-with-errors") continueWithErrors(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const input = parseInput(
      z.strictObject({
        acceptErrors: z.literal(true),
        contentHash: z.string().regex(/^[a-f0-9]{64}$/),
      }),
      body,
    );
    return this.terraform.continueWithErrors(
      user.id,
      projectId,
      id,
      input.contentHash,
    );
  }
  @Post(":id/cost-estimate") estimateCost(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const input = parseInput(costEstimateInput, body);
    return this.terraform.estimateCost(
      user.id,
      projectId,
      id,
      input.contentHash,
      input.awsRegion,
    );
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
