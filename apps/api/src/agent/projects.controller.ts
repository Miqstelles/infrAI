import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from "@nestjs/common";
import {
  CurrentUser,
  type AuthenticatedUser,
} from "../auth/authenticated-user.js";
import { SupabaseJwtGuard } from "../auth/supabase-jwt.guard.js";
import { CatalogRepository } from "../catalog/catalog.repository.js";
import { ProjectsRepository } from "../projects/projects.repository.js";
import { parseInput, projectInput, sanitize } from "./agent.contracts.js";

@Controller("projects")
@UseGuards(SupabaseJwtGuard)
export class ProjectsController {
  constructor(
    private readonly repository: ProjectsRepository,
    private readonly catalog: CatalogRepository,
  ) {}
  @Post() create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ) {
    return this.repository.create(
      user.id,
      sanitize(parseInput(projectInput, body)),
    );
  }
  @Get() async list(@CurrentUser() user: AuthenticatedUser) {
    const [projects, catalogSize] = await Promise.all([
      this.repository.list(user.id),
      this.catalog.countActive(),
    ]);
    return { projects, catalogSize };
  }
  @Get(":id") get(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.repository.get(user.id, id);
  }
  @Delete(":id") remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.repository.remove(user.id, id);
  }
}
