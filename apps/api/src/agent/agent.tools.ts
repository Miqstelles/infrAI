import { BadRequestException, Injectable } from "@nestjs/common";
import { sanitize, toolSchemas } from "./agent.contracts.js";
import { parseToolInput } from "./tool-validation.js";
import { calculateQuote } from "./cost-calculator.js";
import { AgentRepository } from "./agent.repository.js";
import { ProjectsRepository } from "../projects/projects.repository.js";
import { SourceRepository } from "../source/source.repository.js";
import { projectForLlm } from "../repository-analysis/semantic-analysis/context.js";
export { calculateQuote, type Quote } from "./cost-calculator.js";

@Injectable()
export class AgentTools {
  constructor(
    private readonly repository: AgentRepository,
    private readonly projects: ProjectsRepository,
    private readonly sources: SourceRepository,
  ) {}
  project(ownerId: string, projectId: string) {
    return this.projects.context(ownerId, projectId).then(projectForLlm);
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
    if (name === "perguntar_ao_usuario") {
      return sanitize(parseToolInput(toolSchemas.perguntar_ao_usuario, args));
    }
    if (name === "buscar_codigo") {
      const input = parseToolInput(toolSchemas.buscar_codigo, args);
      return this.sources.search(
        ownerId,
        projectId,
        input.query,
        input.offset,
        input.inspectionId,
      );
    }
    if (name === "ler_arquivo") {
      const input = parseToolInput(toolSchemas.ler_arquivo, args);
      return this.sources.read(
        ownerId,
        projectId,
        input.path,
        input.offset,
        input.inspectionId,
      );
    }
    if (name === "propor_arquitetura_sem_custo") {
      await this.projects.assertOwned(ownerId, projectId);
      signal.throwIfAborted();
      const plan = sanitize(
        parseToolInput(toolSchemas.propor_arquitetura_sem_custo, args),
      );
      return { plan, quote: null, requiresConfirmation: true };
    }
    return this.repository.readContext(async (reader) => {
      const project = await reader.project(ownerId, projectId);
      signal.throwIfAborted();
      let result: unknown;
      if (name === "consultar_projeto") {
        parseToolInput(toolSchemas.consultar_projeto, args);
        // JSON serialization removes Prisma-specific prototypes before sanitization.
        result = projectForLlm(JSON.parse(JSON.stringify(project)));
      } else if (name === "buscar_catalogo") {
        const { query } = parseToolInput(toolSchemas.buscar_catalogo, args);
        result = await reader.catalog(query);
        result = JSON.parse(JSON.stringify(result));
      } else if (name === "simular_custo") {
        const items = parseToolInput(toolSchemas.simular_custo, args).items;
        result = calculateQuote(
          items,
          await reader.prices(items.map((item) => item.priceId)),
        );
      } else if (name === "propor_plano") {
        const plan = sanitize(parseToolInput(toolSchemas.propor_plano, args));
        const quote = calculateQuote(
          plan.items,
          await reader.prices(plan.items.map((item) => item.priceId)),
        );
        result = { plan, quote, requiresConfirmation: true };
      } else {
        parseToolInput(toolSchemas.encerrar_consulta, args);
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
