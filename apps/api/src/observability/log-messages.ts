type Fields = Record<string, unknown>;

const workers: Record<string, string> = {
  source: "Indexação do código",
  terraform: "Geração do Terraform",
  codebase: "Geração da codebase",
};
const tools: Record<string, string> = {
  consultar_projeto: "consulta do projeto",
  buscar_codigo: "busca no código",
  ler_arquivo: "leitura de arquivo",
  buscar_catalogo: "consulta do catálogo",
  simular_custo: "simulação de custos",
  propor_plano: "proposta com estimativa de custos",
  propor_arquitetura_sem_custo:
    "proposta de arquitetura sem estimativa de custos",
  encerrar_consulta: "encerramento da consulta",
};
const stages: Record<string, string> = {
  QUEUED: "aguardando na fila",
  CONTEXT: "preparando o contexto do código",
  SCHEMA: "consultando o schema do provider AWS",
  GENERATING: "a IA está escrevendo os arquivos",
  REPAIRING: "a IA está corrigindo os arquivos rejeitados",
  VALIDATING: "verificando os arquivos com Terraform",
  ESTIMATING_COST: "consultando preços da infraestrutura no Infracost",
  COMPLETED: "arquivos concluídos e verificados",
  FAILED: "geração encerrada com falha",
  INIT: "preparação do Terraform e do provider AWS",
  PLAN: "planejamento das alterações AWS",
  APPLY: "aplicação do plano aprovado",
  SITE_BUILD: "compilação isolada do frontend no CodeBuild",
  SITE_UPLOAD: "publicação dos arquivos no S3",
  SITE_VERIFY: "atualização do CloudFront e verificação do site",
  DESTROY_FILES:
    "remoção das versões dos arquivos confirmadas no plano de destruição",
  PROVIDER_SCHEMA: "leitura do schema do provider AWS",
  POLICY: "verificação da política dos arquivos",
  FMT: "formatação dos arquivos Terraform",
  VALIDATE: "validação dos arquivos Terraform",
};
const reasons: Record<string, string> = {
  DEPENDENCY_CYCLE: "ciclo de dependências entre recursos, variáveis ou locals",
  DEPENDENCIES_NOT_APPROVED: "dependências diferentes da arquitetura aprovada",
  RESOURCE_COUNT_NOT_APPROVED:
    "quantidade de recursos diferente da arquitetura aprovada",
  RESOURCE_NOT_APPROVED_OR_DUPLICATE: "recurso não aprovado ou duplicado",
  APPROVED_RESOURCE_MISSING: "recurso aprovado ausente nos arquivos",
  VALIDATION_FAILED: "erros na verificação do Terraform",
  TERRAFORM_VALIDATION_ERROR:
    "erro de validação do Terraform sem categoria reconhecida",
  UNSUPPORTED_ARGUMENT: "argumento não aceito pelo recurso",
  UNSUPPORTED_ATTRIBUTE: "referência a um atributo inexistente",
  UNSUPPORTED_BLOCK_TYPE: "bloco não aceito pelo recurso",
  MISSING_REQUIRED_ARGUMENT: "argumento obrigatório ausente",
  REFERENCE_TO_UNDECLARED_INPUT_VARIABLE:
    "referência a uma variável não declarada",
  REFERENCE_TO_UNDECLARED_LOCAL_VALUE: "referência a um local não declarado",
  REFERENCE_TO_UNDECLARED_RESOURCE: "referência a um recurso não declarado",
  MISSING_RESOURCE_INSTANCE_KEY:
    "referência a um recurso sem o índice da instância",
  UNEXPECTED_RESOURCE_INSTANCE_KEY:
    "índice informado para um recurso sem instâncias",
  INCORRECT_ATTRIBUTE_VALUE_TYPE: "tipo de valor incompatível com o atributo",
  INVALID_EXPRESSION: "expressão Terraform inválida",
  MISSING_NEWLINE_AFTER_ARGUMENT: "falta uma quebra de linha após o argumento",
  INVALID_SINGLE_ARGUMENT_BLOCK_DEFINITION:
    "bloco escrito em uma linha com estrutura inválida",
  GENERATION_EXPIRED: "prazo da geração esgotado",
  GENERATION_INTERRUPTED: "geração interrompida",
  INSPECTION_INTERRUPTED: "indexação interrompida",
  RETRY_EXHAUSTED: "tentativas automáticas esgotadas",
  CONNECTION_CHANGED: "conexão com o repositório alterada",
  SOURCE_CHANGED: "leitura do código alterada ou expirada",
  CANCELLED: "operação cancelada",
  PROVIDER_RATE_LIMIT: "limite de requisições do provedor de IA atingido",
  PROVIDER_AUTH: "acesso ao provedor de IA rejeitado",
  PROVIDER_UNAVAILABLE: "provedor de IA indisponível",
  INVALID_RESPONSE: "resposta da IA em formato inválido",
  INVALID_GENERATION_JSON: "resposta da IA com JSON inválido",
  INVALID_GENERATION_FILES: "arquivos da IA fora do formato esperado",
  HCL_PARSE_ERROR: "erro de sintaxe nos arquivos Terraform",
  HCL_PARSER_UNAVAILABLE: "verificação da sintaxe Terraform indisponível",
  TERRAFORM_RUNTIME_UNAVAILABLE:
    "não foi possível preparar a verificação Terraform",
  TERRAFORM_UNAVAILABLE: "verificação Terraform indisponível",
  SECRET_DEFAULT_NOT_ALLOWED:
    "valor padrão proibido em uma variável de credencial",
  KNOWN_SECRET_NOT_ALLOWED: "possível credencial encontrada nos arquivos",
  SECRET_OR_EXECUTION_ATTRIBUTE_NOT_ALLOWED:
    "atributo de credencial ou execução não permitido",
  EXECUTION_BLOCK_NOT_ALLOWED: "bloco de execução não permitido",
  UNKNOWN_AWS_RESOURCE: "tipo de recurso não reconhecido pelo provider AWS",
  FUNCTION_NOT_ALLOWED: "função não permitida nos arquivos Terraform",
  PROVIDER_FUNCTION_NOT_ALLOWED: "função de provider não permitida",
  TOOL_INPUT_INVALID: "entrada inválida enviada à ferramenta",
  TOOL_REJECTED: "ferramenta rejeitada por acesso ou validação",
  TOOL_UNAVAILABLE: "ferramenta indisponível",
  LEASE_LOST: "posse da tarefa perdida para outro processo",
  LEASE_RENEWAL_FAILED: "falha ao renovar a posse da tarefa",
  UNEXPECTED_ERROR: "falha inesperada",
  invalid_type: "tipo de valor inválido",
  invalid_value: "valor fora das opções permitidas",
  unknown_dependency: "dependência não declarada na proposta",
  cyclic_dependencies: "ciclo de dependências na proposta",
  duplicate_resources: "recursos repetidos na proposta",
  invalid_json: "JSON inválido",
  too_small: "valor abaixo do limite permitido",
  too_big: "valor acima do limite permitido",
  cancelled: "consulta cancelada",
  escalated: "consulta encaminhada ao formulário guiado",
};

const counts = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
function number(fields: Fields, key: string): number | undefined {
  const value = fields[key];
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= Number.MAX_SAFE_INTEGER
    ? value
    : undefined;
}
function token(fields: Fields, key: string): string | undefined {
  const value = fields[key];
  return typeof value === "string" &&
    /^[a-zA-Z_][a-zA-Z0-9_.:-]{0,100}$/.test(value) &&
    !/Bearer|gh[pousr]_|github_pat_|AKIA|PRIVATE|SENTINEL|postgres|https?|sb_secret_|password|api_key|token|secret/i.test(
      value,
    )
    ? value
    : undefined;
}
function lookup(
  table: Record<string, string>,
  fields: Fields,
  key: string,
  fallback: string,
) {
  const value = fields[key];
  return typeof value === "string" && Object.hasOwn(table, value)
    ? table[value]!
    : fallback;
}
function reason(fields: Fields) {
  const value = fields.code;
  if (
    fields.errorType === "TimeoutError" &&
    (value === "UNEXPECTED_ERROR" || value === undefined)
  )
    return "tempo limite da operação excedido";
  if (typeof value === "string" && Object.hasOwn(reasons, value))
    return reasons[value]!;
  const code = token(fields, "code");
  return code && /^[A-Z][A-Z0-9_]{0,79}$/.test(code)
    ? `falha identificada por ${code}`
    : "erro não classificado";
}
function duration(fields: Fields) {
  const value = number(fields, "durationMs");
  if (value === undefined) return "";
  const ms = Math.round(value);
  if (ms < 1000) return ` em ${counts.format(ms)} ms`;
  if (ms < 60000)
    return ` em ${(ms / 1000).toFixed(1).replace(/\.0$/, "").replace(".", ",")} s`;
  let minutes = Math.floor(ms / 60000);
  let seconds = Math.round((ms % 60000) / 1000);
  if (seconds === 60) {
    minutes++;
    seconds = 0;
  }
  return ` em ${counts.format(minutes)} min${seconds ? ` ${seconds} s` : ""}`;
}
function count(fields: Fields, key: string, singular: string, plural: string) {
  const value = number(fields, key);
  return value === undefined
    ? undefined
    : `${counts.format(Math.floor(value))} ${value === 1 ? singular : plural}`;
}
function retry(fields: Fields) {
  return fields.retryable === true
    ? " Uma nova tentativa será feita."
    : fields.retryable === false
      ? " Sem nova tentativa automática."
      : "";
}
function position(fields: Fields) {
  const index = number(fields, "fileIndex");
  const line = number(fields, "line");
  const field = token(fields, "field");
  const parts = [
    index === undefined ? undefined : `files[${Math.floor(index)}]`,
    line === undefined ? undefined : `linha ${Math.floor(line)}`,
    field ? `campo ${field}` : undefined,
  ].filter(Boolean);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

/** Human summaries use only known, previously allowlisted metadata, never log bodies. */
export function humanLogMessage(
  event: string,
  fields: Fields,
): string | undefined {
  const worker = lookup(workers, fields, "worker", "Tarefa");
  const tool = lookup(tools, fields, "tool", "ferramenta do consultor");
  const attempt = number(fields, "attempt");
  const attemptText =
    attempt === undefined ? "" : ` (tentativa ${Math.floor(attempt)})`;
  switch (event) {
    case "job.enqueued":
      return `${worker} enfileirada.`;
    case "job.started":
      return `${worker} iniciada${attemptText}.`;
    case "job.completed":
      return `${worker} concluída${duration(fields)}${number(fields, "filesCount") === undefined ? "" : `; ${count(fields, "filesCount", "arquivo", "arquivos")} disponíveis`}.`;
    case "job.failed":
      return `${worker} falhou${duration(fields)}: ${reason(fields)}.${retry(fields)}`;
    case "source.progress": {
      const processed = number(fields, "processedFiles");
      const total = number(fields, "totalFiles");
      const progress =
        processed === undefined
          ? "progresso atualizado"
          : total === undefined
            ? `${counts.format(processed)} arquivos processados`
            : `${counts.format(processed)} de ${counts.format(total)} arquivos processados`;
      const batch = count(fields, "batchFiles", "arquivo", "arquivos");
      return `Indexação: ${progress}${batch ? `; lote de ${batch}${duration(fields)}` : ""}.`;
    }
    case "source.analysis_completed":
      return `Análise da arquitetura concluída: ${count(fields, "relevantFiles", "arquivo relevante", "arquivos relevantes")}; cache ${number(fields, "cacheHits") ?? 0} reutilizados, ${number(fields, "cacheMisses") ?? 0} reanalisados; ${count(fields, "deduplicatedTraits", "trait consolidado", "traits consolidados")}.`;
    case "glm.request_started": {
      const model = token(fields, "model");
      const chars = count(
        fields,
        "inputChars",
        "caractere nas mensagens",
        "caracteres nas mensagens",
      );
      const parts = [model, chars].filter(Boolean);
      return `Solicitação à IA iniciada${parts.length ? ` (${parts.join("; ")})` : ""}.`;
    }
    case "glm.request_completed": {
      const input = count(
        fields,
        "inputTokens",
        "token de entrada",
        "tokens de entrada",
      );
      const output = count(
        fields,
        "outputTokens",
        "token de saída",
        "tokens de saída",
      );
      const parts = [input, output].filter(Boolean);
      return `IA respondeu${duration(fields)}${parts.length ? ` (${parts.join(", ")})` : ""}.`;
    }
    case "glm.request_rejected":
      return `Solicitação à IA rejeitada${number(fields, "upstreamStatus") === undefined ? "" : ` (HTTP ${Math.floor(number(fields, "upstreamStatus")!)})`}${duration(fields)}.`;
    case "glm.output":
      return "Saída da IA registrada com proteção de segredos.";
    case "agent.turn_started":
      return "Consultor iniciou a análise e preparação da resposta.";
    case "agent.turn_completed":
      return fields.code === "final_answer"
        ? `Consultor concluiu a resposta${duration(fields)}.`
        : `Consultor encerrou o turno${duration(fields)}: ${reason(fields)}.`;
    case "agent.turn_failed":
      return `Turno do consultor falhou: ${reason(fields)}.`;
    case "agent.run_stopped":
      return `Execução do consultor interrompida: ${reason(fields)}.`;
    case "agent.lease_renewal_failed":
      return "Consultor não conseguiu renovar a posse do turno; a execução será interrompida.";
    case "agent.tool_started":
      return `Consultor iniciou ${tool}.`;
    case "agent.tool_completed":
      return `Consultor concluiu ${tool}${duration(fields)}.`;
    case "agent.tool_failed":
      return `Consultor falhou na ${tool}${duration(fields)}: ${reason(fields)}.`;
    case "agent.tool_input_normalized":
      return "Representações equivalentes da proposta ajustadas localmente; a validação completa e a confirmação do usuário permanecem obrigatórias.";
    case "agent.tool_input_invalid":
      return `Entrada da ${tool} rejeitada${position(fields)}${attemptText}: ${lookup(reasons, fields, "validationRule", "entrada fora das regras da ferramenta")}.${retry(fields)}`;
    case "terraform.stage":
      return `Terraform: ${lookup(stages, fields, "stage", "etapa de geração atualizada")}.`;
    case "infracost.estimate_completed":
      return `Estimativa de custo da infraestrutura concluída${duration(fields)}.`;
    case "infracost.estimate_failed":
      return `Estimativa de custo indisponível${duration(fields)}. Os arquivos Terraform continuam disponíveis.`;
    case "terraform.attempt_started":
      return `Terraform: tentativa ${attempt === undefined ? "de geração" : Math.floor(attempt)} iniciada.`;
    case "terraform.attempt_failed":
      return `Terraform: tentativa ${attempt === undefined ? "de geração" : Math.floor(attempt)} falhou: ${reason(fields)}.${fields.repeatedOutput === true ? " A IA repetiu um resultado equivalente ao já rejeitado." : ""}${retry(fields)}`;
    case "terraform.validation_rejected":
      return `Verificação Terraform rejeitou o código${position(fields)}: ${lookup(reasons, fields, "validationRule", "regra de validação não reconhecida")}.`;
    case "terraform.repair_prepared": {
      const parts = [
        count(
          fields,
          "repairFileCount",
          "arquivo para corrigir",
          "arquivos para corrigir",
        ),
        count(
          fields,
          "preservedFileCount",
          "arquivo preservado",
          "arquivos preservados",
        ),
        count(
          fields,
          "schemaTypeCount",
          "tipo de recurso no contexto",
          "tipos de recurso no contexto",
        ),
      ].filter(Boolean);
      return `Reparo Terraform preparado${fields.focused === true ? " para os arquivos diagnosticados" : ""}${parts.length ? `: ${parts.join(", ")}` : ""}.`;
    }
    case "terraform.dependencies_corrected":
      return `Dependências Terraform materializadas a partir da arquitetura aprovada${position(fields)}.`;
    case "terraform.function_corrected":
      return `Função Terraform corrigida${position(fields)}${token(fields, "functionName") && token(fields, "replacement") ? `: ${token(fields, "functionName")} → ${token(fields, "replacement")}` : ""}.`;
    case "terraform.function_rejected":
      return `Função Terraform bloqueada${token(fields, "functionName") ? `: ${token(fields, "functionName")}` : ""}${position(fields)}.${retry(fields)}`;
    case "terraform.runtime_step_started":
      return `Verificação Terraform iniciou ${lookup(stages, fields, "stage", "uma etapa do runtime")}.`;
    case "terraform.runtime_step_completed":
      return `Verificação Terraform concluiu ${lookup(stages, fields, "stage", "uma etapa do runtime")}${duration(fields)}.`;
    case "terraform.runtime_failed":
      return `Verificação Terraform falhou na ${lookup(stages, fields, "stage", "etapa do runtime")}: ${reason(fields)}.`;
    case "terraform.repair_snapshot_failed":
      return "Não foi possível comparar os arquivos para detectar um reparo repetido; a política de validação permanece obrigatória.";
    case "worker.configured":
      return `${worker}: worker ${fields.enabled === false ? "desabilitado" : fields.enabled === true ? "habilitado" : "configurado"}.`;
    case "deployment.claim_started":
      return "Deploy recebido. Registrando o início no banco.";
    case "deployment.execution_started":
      return "Execução do deploy iniciada.";
    case "deployment.execution_finished":
      return fields.valid === true
        ? "Etapa do deploy concluída."
        : "Etapa do deploy terminou com falha.";
    case "deployment.execution_failed":
      return `Execução do deploy interrompida: ${reason(fields)}.`;
    case "deployment.stage":
      return `Deploy: ${lookup(stages, fields, "stage", "executando etapa")}.`;
    case "deployment.runner_failed":
      return `Executor do deploy falhou${token(fields, "code") ? `: ${token(fields, "code")}` : ""}${token(fields, "field") ? ` (${token(fields, "field")})` : ""}.`;
    case "deployment.runner_exited":
      return `Executor do deploy encerrou com código ${fields.status}.`;
    case "deployment.site_build_failed":
      return `Build do site falhou na etapa ${token(fields, "stage") ?? "desconhecida"}: ${token(fields, "code") ?? "CODEBUILD_FAILED"}.`;
    case "deployment.site_destruction_failed":
      return `Destruição do site falhou na etapa ${token(fields, "stage") ?? "desconhecida"}: ${token(fields, "errorType") ?? "SITE_DESTRUCTION_FAILED"}.`;
    case "worker.stopping":
      return `${worker}: worker sendo encerrado.`;
    case "worker.poll_failed":
      return `${worker}: falha ao consultar a fila: ${reason(fields)}.`;
    case "operation.started":
    case "operation.completed":
    case "operation.returned":
    case "operation.failed": {
      const operation = token(fields, "operation");
      if (!operation) return undefined;
      return event === "operation.failed"
        ? `Operação ${operation} falhou${duration(fields)}: ${reason(fields)}.`
        : `Operação ${operation} ${event === "operation.started" ? "iniciada" : "concluída"}${duration(fields)}.`;
    }
    default:
      return undefined;
  }
}
