import {
  Body,
  Controller,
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
import { SsoService } from "./sso.service.js";
import { DeploymentsService } from "./deployments.service.js";
import { ssoStartInput, ssoConnectInput } from "./sso.contracts.js";

const pageInput = z.strictObject({
  nextToken: z.string().max(4096).optional(),
});
@Controller("projects/:projectId/deployments/sso")
@UseGuards(SupabaseJwtGuard)
export class SsoController {
  constructor(
    private readonly sso: SsoService,
    private readonly deployments: DeploymentsService,
  ) {}
  @Post("start") start(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Body() body: unknown,
  ) {
    return this.sso.start(user.id, projectId, parseInput(ssoStartInput, body));
  }
  @Post(":id/poll") poll(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.sso.poll(user.id, projectId, id);
  }
  @Post(":id/accounts") accounts(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.sso.accounts(
      user.id,
      projectId,
      id,
      parseInput(pageInput, body).nextToken,
    );
  }
  @Post(":id/accounts/:accountId/roles") roles(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("accountId") accountId: string,
    @Body() body: unknown,
  ) {
    return this.sso.roles(
      user.id,
      projectId,
      id,
      parseInput(z.string().regex(/^\d{12}$/), accountId),
      parseInput(pageInput, body).nextToken,
    );
  }
  @Post(":id/connect") async connect(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const connection = await this.sso.connect(
      user.id,
      projectId,
      id,
      parseInput(ssoConnectInput, body),
    );
    await this.deployments.verify(user.id, projectId, connection.id);
    return { id: connection.id, verified: true };
  }
  @Post(":id/cancel") cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.sso.cancel(user.id, projectId, id);
  }
}
