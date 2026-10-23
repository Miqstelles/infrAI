import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import {
  CurrentUser,
  type AuthenticatedUser,
} from "../auth/authenticated-user.js";
import { SupabaseJwtGuard } from "../auth/supabase-jwt.guard.js";
import { AgentConfig } from "./agent.config.js";
import { AgentService } from "./agent.service.js";
import { confirmInput, messageInput, parseInput } from "./agent.contracts.js";
import { diagramEditInput } from "./diagram-edit.js";

@Controller("agent")
@UseGuards(SupabaseJwtGuard)
export class AgentController {
  constructor(
    private readonly agent: AgentService,
    private readonly config: AgentConfig,
  ) {}
  @Get("status") status() {
    return { enabled: this.config.enabled, model: this.config.model };
  }
  @Post("projects/:projectId/sessions") create(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
  ) {
    return this.agent.createSession(user.id, projectId);
  }
  @Get("projects/:projectId/sessions") list(
    @CurrentUser() user: AuthenticatedUser,
    @Param("projectId", ParseUUIDPipe) projectId: string,
  ) {
    return this.agent.listSessions(user.id, projectId);
  }
  @Get("sessions/:id") get(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.agent.getSession(user.id, id);
  }
  @Post("sessions/:id/messages") async message(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    const controller = new AbortController();
    const disconnect = () => {
      if (!response.writableEnded) controller.abort();
    };
    response.once("close", disconnect);
    try {
      return await this.agent.message(
        user.id,
        id,
        parseInput(messageInput, body),
        controller.signal,
      );
    } finally {
      response.off("close", disconnect);
    }
  }
  @Post("sessions/:id/confirm") confirm(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.agent.confirm(
      user.id,
      id,
      parseInput(confirmInput, body).draftId,
    );
  }
  @Post("sessions/:id/diagram") editDiagram(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.agent.editDiagram(
      user.id,
      id,
      parseInput(diagramEditInput, body),
    );
  }
}
