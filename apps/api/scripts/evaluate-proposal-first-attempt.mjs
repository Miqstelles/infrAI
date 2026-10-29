// Opt-in live evaluation: uses GLM credentials, incurs model usage, writes no project data.
// Run after pnpm --filter @infrai/api build with AGENT_ENABLED=true and GLM_API_KEY.
import "reflect-metadata";
import { ConfigService } from "@nestjs/config";
import { AgentConfig } from "../dist/agent/agent.config.js";
import { GlmProvider } from "../dist/agent/glm.provider.js";
import {
  SYSTEM_PROMPT,
  toolDefinitions,
  toolSchemas,
} from "../dist/agent/agent.contracts.js";
import { normalizeProposalInput } from "../dist/agent/proposal-input-normalization.js";

const cases = [
  [
    "static",
    "Landing page React SPA estática, sem backend, banco ou autenticação. S3 privado, CloudFront, TLS e DNS. 500 usuários, orçamento USD 30/mês.",
  ],
  [
    "ecs",
    "Aplicação Next.js SSR e API Hono/Node em ECS Fargate, ALB HTTPS, duas tarefas, PostgreSQL externo existente. ECR, IAM de execução/tarefa, SSM para configuração não secreta, CloudWatch, rede em duas zonas. 1000 usuários, orçamento USD 300/mês.",
  ],
  [
    "async",
    "React SPA, API Hono/Node, PostgreSQL externo existente, Prisma e better-auth. API Gateway HTTP -> Lambda producer -> SQS -> Lambda consumer; funções distintas. IAM, CloudWatch e rede necessários. 500 usuários, orçamento USD 100/mês.",
  ],
  [
    "existing",
    "Projeto EXISTING_CODEBASE: API Node/Express existente, PostgreSQL Supabase externo e autenticação externa existente. Hospedar container no ECS Fargate privado com ALB HTTPS, ECR, IAM, rede e logs. Não criar outro banco nem scaffold. 100 usuários, orçamento USD 150/mês.",
  ],
];
const config = new AgentConfig(new ConfigService(process.env));
const provider = new GlmProvider(config);
const name = "propor_arquitetura_sem_custo";
const tools = toolDefinitions.filter((tool) => tool.function.name === name);
// One request per case, no repair loop. Do not print model output or credentials.
const results = await Promise.all(
  cases.map(async ([id, description]) => {
    const started = performance.now();
    try {
      const response = await provider.complete(
        [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content:
              "O contexto e premissas estão confirmados. Proponha arquitetura AWS sem cotação para revisão, com recursos auxiliares e fluxos conhecidos. Envie a ferramenta de proposta agora.",
          },
          {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "context",
                type: "function",
                function: { name: "consultar_projeto", arguments: "{}" },
              },
            ],
          },
          {
            role: "tool",
            tool_call_id: "context",
            content: JSON.stringify({
              id: "synthetic",
              origin: id === "existing" ? "EXISTING_CODEBASE" : "GREENFIELD",
              description,
            }),
          },
        ],
        AbortSignal.timeout(180000),
        tools,
      );
      const call = response.message.tool_calls?.find(
        (call) => call.function.name === name,
      );
      if (!call)
        return {
          id,
          accepted: false,
          reason: "no_proposal",
          durationMs: Math.round(performance.now() - started),
        };
      const input = JSON.parse(call.function.arguments);
      const normalized = normalizeProposalInput(name, input);
      const parsed = toolSchemas[name].safeParse(normalized.input);
      return {
        id,
        accepted: parsed.success,
        durationMs: Math.round(performance.now() - started),
        resources: parsed.success ? parsed.data.resources.length : undefined,
        explicitDependencyEdges: parsed.success
          ? parsed.data.resources.reduce((n, r) => n + r.dependsOn.length, 0)
          : undefined,
        issues: parsed.success
          ? []
          : parsed.error.issues.map((issue) => ({
              path: issue.path,
              code: issue.code,
              rule: issue.params?.rule,
            })),
      };
    } catch (error) {
      return {
        id,
        accepted: false,
        reason: error.code ?? error.name,
        durationMs: Math.round(performance.now() - started),
      };
    }
  }),
);
console.log(
  JSON.stringify(
    {
      model: config.model,
      trials: results.length,
      firstAttemptSuccesses: results.filter((r) => r.accepted).length,
      results,
    },
    null,
    2,
  ),
);
process.exitCode = results.every((result) => result.accepted) ? 0 : 1;
