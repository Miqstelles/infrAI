import {
  Controller,
  Post,
  Body,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from "@nestjs/common";
import { SupabaseJwtGuard } from "../auth/supabase-jwt.guard.js";
import {
  CurrentUser,
  type AuthenticatedUser,
} from "../auth/authenticated-user.js";
import { parseInput } from "../agent/agent.contracts.js";
import { ConsoleService } from "./console.service.js";
import {
  consoleStartInput,
  consoleCodeInput,
  consolePolicyPage,
  consoleConnectInput,
} from "./console.contracts.js";

@Controller("projects/:projectId/deployments/console")
@UseGuards(SupabaseJwtGuard)
export class ConsoleController {
  constructor(private readonly consoleLogin: ConsoleService) {}
  @Post("start") start(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Body() body: unknown,
  ) {
    return this.consoleLogin.start(
      user.id,
      projectId,
      parseInput(consoleStartInput, body).connectionId,
    );
  }
  @Post(":id/exchange") exchange(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.consoleLogin.exchange(
      user.id,
      projectId,
      id,
      parseInput(consoleCodeInput, body).code,
    );
  }
  @Post(":id/policies") policies(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const page = parseInput(consolePolicyPage, body);
    return this.consoleLogin.policies(
      user.id,
      projectId,
      id,
      page.scope,
      page.marker,
    );
  }
  @Post(":id/connect") connect(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.consoleLogin.connect(
      user.id,
      projectId,
      id,
      parseInput(consoleConnectInput, body),
    );
  }
  @Post(":id/cancel") cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.consoleLogin.cancel(user.id, projectId, id);
  }
}
