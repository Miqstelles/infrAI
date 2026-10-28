import {
  Body,
  Controller,
  Get,
  HttpCode,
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
import { CodebaseService } from "./codebase.service.js";
import { prepareCodebaseSchema } from "./codebase.contracts.js";
import { costEstimateInput } from "../terraform/cost-estimate.contracts.js";

@Controller("projects/:projectId/codebase")
@UseGuards(SupabaseJwtGuard)
export class CodebaseController {
  constructor(private readonly service: CodebaseService) {}
  @Get("latest") latest(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
  ) {
    return this.service.latest(user.id, projectId);
  }
  @Post("prepare") @HttpCode(202) prepare(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Body() body: unknown,
  ) {
    return this.service.prepare(
      user.id,
      projectId,
      parseInput(prepareCodebaseSchema, body),
    );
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
    return this.service.continueWithErrors(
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
    return this.service.estimateCost(
      user.id,
      projectId,
      id,
      input.contentHash,
      input.awsRegion,
    );
  }
  @Post(":id/publish") @HttpCode(201) publish(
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
    return this.service.startPublication(
      user.id,
      projectId,
      id,
      input.contentHash,
    );
  }
}
