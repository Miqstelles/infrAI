import { BadRequestException, Injectable } from "@nestjs/common";
import {
  parseInput,
  planSchema,
  sanitize,
  toolSchemas,
} from "./agent.contracts.js";
import { calculateQuote } from "./cost-calculator.js";
import { AgentRepository } from "./agent.repository.js";
import { ProjectsRepository } from "../projects/projects.repository.js";
export { calculateQuote, type Quote } from "./cost-calculator.js";

@Injectable()
export class AgentTools {
  constructor(
    private readonly repository: AgentRepository,
    private readonly projects: ProjectsRepository,
  ) {}
  project(ownerId: string, projectId: string) {
    return this.projects.context(ownerId, projectId);
  }
  async execute(
    name: string,
    args: unknown,
    ownerId: string,
    projectId: string,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    if (!Object.hasOwn(toolSchemas, name))
      throw new BadRequestException("Ferramenta não permitida.");
    return this.repository.readContext(async (reader) => {
      const project = await reader.project(ownerId, projectId);
      signal.throwIfAborted();
      let result: unknown;
      if (name === "consultar_projeto") {
        parseInput(toolSchemas.consultar_projeto, args);
        // JSON serialization removes Prisma-specific prototypes before sanitization.
        result = JSON.parse(JSON.stringify(project));
      } else if (name === "buscar_catalogo") {
        const { query } = parseInput(toolSchemas.buscar_catalogo, args);
        result = await reader.catalog(query);
        result = JSON.parse(JSON.stringify(result));
      } else if (name === "simular_custo") {
        const items = parseInput(toolSchemas.simular_custo, args).items;
        result = calculateQuote(
          items,
          await reader.prices(items.map((item) => item.priceId)),
        );
      } else if (name === "propor_plano") {
        const plan = sanitize(parseInput(planSchema, args));
        const quote = calculateQuote(
          plan.items,
          await reader.prices(plan.items.map((item) => item.priceId)),
        );
        result = { plan, quote, requiresConfirmation: true };
      } else {
        parseInput(toolSchemas.encerrar_consulta, args);
        result = {
          stop: true,
          message: "Continue pelo formulário guiado em /projetos/novo.",
        };
      }
      signal.throwIfAborted();
      return sanitize(result);
    });
  }
}
