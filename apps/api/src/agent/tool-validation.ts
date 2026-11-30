import { BadRequestException } from "@nestjs/common";
import { z } from "zod";

const fields = new Set([
  "productType",
  "stack",
  "codebaseStack",
  "frontend",
  "backend",
  "runtime",
  "database",
  "orm",
  "auth",
  "estimatedUsers",
  "monthlyBudget",
  "requirements",
  "question",
  "summary",
  "assumptions",
  "items",
  "priceId",
  "quantity",
  "justification",
  "pricingStatus",
  "provider",
  "services",
  "slug",
  "resources",
  "type",
  "name",
  "purpose",
  "dependsOn",
  "connections",
  "from",
  "to",
  "kind",
  "label",
  "inspectionId",
  "query",
  "offset",
  "path",
]);
const rules: Record<string, string> = {
  invalid_type: "Preencha o campo com o tipo definido no schema da ferramenta.",
  invalid_value: "Use um dos valores permitidos no schema da ferramenta.",
  invalid_format: "Use o formato definido no schema da ferramenta.",
  too_small: "Respeite o mínimo definido no schema da ferramenta.",
  too_big: "Respeite o máximo definido no schema da ferramenta.",
  not_multiple_of:
    "Respeite a precisão numérica definida no schema da ferramenta.",
  unrecognized_keys:
    "Remova campos extras; use somente os campos declarados no schema.",
  duplicate_resources: "Cada recurso precisa de um endereço type.name único.",
  unsupported_cloudfront_distribution_policy:
    "Remova aws_cloudfront_distribution_policy da proposta. Para origem S3 privada, conceda acesso em aws_s3_bucket_policy e vincule o OAC à aws_cloudfront_distribution. Ajuste as referências ao recurso removido.",
  resource_total_exceeded:
    "A soma de quantity dos recursos deve ser no máximo 100.",
  unknown_dependency:
    "dependsOn deve apontar para type.name de um recurso declarado. Integrações existentes ficam nas premissas, não em dependsOn.",
  cyclic_dependencies:
    "Remova dependências circulares, incluindo referências ao próprio recurso.",
  ecs_execution_role_order:
    "A role de execução de tarefas ECS deve existir antes da task definition e do serviço. Remova de dependsOn caminhos para aws_ecs_task_definition ou aws_ecs_service; relações de uso pertencem a connections.",
  unknown_connection_endpoint:
    "connections deve apontar para users ou type.name de um recurso declarado; integrações externas ficam nas premissas.",
  connection_instance_required:
    "Para recurso com quantity maior que 1, identifique a instância com type.name[indice], começando em 0.",
  connection_instance_out_of_range:
    "O índice da conexão deve ser menor que quantity do recurso declarado.",
  self_connection:
    "Uma conexão deve ligar dois nós diferentes, sem referência ao próprio recurso ou instância.",
  duplicate_connections:
    "Declare uma única conexão por par de endpoints e kind; alterar a label não cria outro fluxo.",
  invalid_json: "Envie um objeto JSON válido completo, sem markdown.",
  invalid_input: "Revise os campos conforme o schema da ferramenta.",
};
export type ToolInputIssue = { field: string; rule: string; message: string };

export class ToolInputError extends BadRequestException {
  readonly code = "TOOL_INPUT_INVALID";
  constructor(readonly issues: ToolInputIssue[]) {
    super({
      message: "A proposta enviada pela IA contém campos inválidos.",
      code: "TOOL_INPUT_INVALID",
      issues,
    });
  }
  static invalidJson() {
    return new ToolInputError([
      {
        field: "arguments",
        rule: "invalid_json",
        message: rules.invalid_json!,
      },
    ]);
  }
}

export function parseToolInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  throw new ToolInputError(
    parsed.error.issues.slice(0, 12).map((issue) => {
      const candidate =
        issue.code === "custom" ? issue.params?.rule : issue.code;
      const rule =
        typeof candidate === "string" && Object.hasOwn(rules, candidate)
          ? candidate
          : "invalid_input";
      // Do not forward Zod messages, received values, unknown keys or arbitrary paths.
      const field =
        issue.path
          .map((part) =>
            typeof part === "number" && Number.isSafeInteger(part) && part >= 0
              ? String(part)
              : typeof part === "string" && fields.has(part)
                ? part
                : "field",
          )
          .join(".") || "arguments";
      const endpointField = /^connections\.\d+\.(?:from|to)$/.test(field);
      const message =
        endpointField && (rule === "invalid_type" || rule === "invalid_format")
          ? 'Este endpoint deve ser UMA string JSON, como "users" ou "aws_s3_bucket.static_site", usando um recurso declarado. Nunca array, objeto ou null. Para vários destinos, declare conexões separadas; use índice na string para quantity > 1.'
          : field === "connections" && rule === "invalid_type"
            ? "Informe connections com todos os fluxos conhecidos da aplicação. Use [] somente quando o fluxo for desconhecido; não omita o campo."
            : field === "provider" && rule === "invalid_value"
              ? 'Use exatamente a string minúscula "aws".'
              : field === "question" && rule === "invalid_format"
                ? "Escreva em question a pergunta que o usuário precisa responder."
                : rules[rule]!;
      return { field, rule, message };
    }),
  );
}
