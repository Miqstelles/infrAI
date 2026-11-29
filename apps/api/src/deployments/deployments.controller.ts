import {
  Body,
  BadRequestException,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
  UseInterceptors,
  UploadedFile,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { z } from "zod";
import { SupabaseJwtGuard } from "../auth/supabase-jwt.guard.js";
import {
  CurrentUser,
  type AuthenticatedUser,
} from "../auth/authenticated-user.js";
import { parseInput } from "../agent/agent.contracts.js";
import { DeploymentsService } from "./deployments.service.js";
import {
  approvalInput,
  connectionInput,
  environmentInput,
  planInput,
  deployInput,
} from "./deployment.contracts.js";
import { maxLambdaZipBytes } from "./lambda-artifacts.js";

@Controller("projects/:projectId/deployments")
@UseGuards(SupabaseJwtGuard)
export class DeploymentsController {
  constructor(private readonly deployments: DeploymentsService) {}
  @Post("deploy")
  @UseInterceptors(
    FileInterceptor("lambdaZip", {
      limits: {
        fileSize: maxLambdaZipBytes,
        files: 1,
        fields: 1,
        fieldSize: 250000,
      },
    }),
  )
  deploy(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Body() body: unknown,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    let input = body;
    if (file) {
      const fields = parseInput(
        z.strictObject({ deployment: z.string() }),
        body,
      );
      try {
        input = JSON.parse(fields.deployment);
      } catch {
        throw new BadRequestException(
          "Os dados do deploy precisam ser JSON válido.",
        );
      }
    }
    return this.deployments.deploy(
      user.id,
      projectId,
      parseInput(deployInput, input),
      file?.buffer,
    );
  }
  @Get() status(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
  ) {
    return this.deployments.status(user.id, projectId);
  }
  @Post("connections") connect(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Body() body: unknown,
  ) {
    return this.deployments.connect(
      user.id,
      projectId,
      parseInput(connectionInput, body),
    );
  }
  @Post("connections/:id/verify") verify(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.deployments.verify(user.id, projectId, id);
  }
  @Get("connections/:id/template") template(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.deployments.template(user.id, projectId, id);
  }
  @Post("environments") environment(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Body() body: unknown,
  ) {
    return this.deployments.createEnvironment(
      user.id,
      projectId,
      parseInput(environmentInput, body),
    );
  }
  @Post("environments/:id/plan") plan(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.deployments.plan(
      user.id,
      projectId,
      id,
      parseInput(planInput, body),
    );
  }
  @Post("runs/:id/approve") approve(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.deployments.approve(
      user.id,
      projectId,
      id,
      parseInput(approvalInput, body),
    );
  }
  @Get("runs/:id/plan-log")
  @Header("Cache-Control", "private, no-store")
  planLog(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.deployments.planLog(user.id, projectId, id);
  }
  @Post("runs/:id/cancel") cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    parseInput(z.strictObject({}), body);
    return this.deployments.cancel(user.id, projectId, id);
  }
  @Post("runs/:id/refresh") refresh(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.deployments.refresh(user.id, projectId, id);
  }
}
