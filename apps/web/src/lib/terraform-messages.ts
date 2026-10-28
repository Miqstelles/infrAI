const STAGES: Record<string, string> = {
  QUEUED: "Na fila de geração",
  SCAFFOLD: "Preparando os arquivos da aplicação",
  CONTEXT: "Preparando o contexto do commit",
  SCHEMA: "Consultando o schema do provider AWS",
  GENERATING: "A IA está escrevendo os arquivos",
  REPAIRING: "A IA está corrigindo erros de validação",
  VALIDATING: "Rodando terraform fmt e validate",
  ESTIMATING_COST: "Consultando a estimativa de custos",
};

export function generationStage(stage?: string | null): string {
  return STAGES[stage ?? ""] ?? "Gerando o Terraform";
}

const ERRORS: Record<string, string> = {
  QUEUE_RETRY_EXHAUSTED:
    "A entrega foi interrompida após novas tentativas. Gere novamente; se persistir, fale com o suporte.",
  PROVIDER_RATE_LIMIT:
    "O provedor de IA atingiu o limite de requisições. Aguarde um pouco e gere de novo.",
  PROVIDER_AUTH:
    "O acesso ao serviço de IA precisa ser ajustado. Peça ao responsável pelo app para revisar a configuração e tente novamente.",
  PROVIDER_UNAVAILABLE:
    "O serviço de IA está indisponível. Aguarde e gere o Terraform de novo.",
  INVALID_GENERATION_JSON:
    "A IA não devolveu a resposta no formato esperado. Gere de novo; a proposta não precisa mudar.",
  INVALID_GENERATION_FILES:
    "A IA devolveu arquivos incompletos ou fora do formato permitido. Revise com a IA e gere os arquivos novamente.",
  INVALID_RESPONSE:
    "O serviço de IA enviou uma resposta que a API não conseguiu ler. Gere de novo.",
  INCOMPLETE_RESPONSE:
    "A resposta da IA foi interrompida antes de concluir os arquivos. Gere de novo; se persistir, peça uma proposta menor.",
  GENERATION_BUDGET_EXHAUSTED:
    "A geração atingiu o limite de contexto da IA. Peça ao consultor uma proposta menor e gere de novo.",
  GENERATION_PROGRESS_FAILED:
    "Não foi possível salvar o progresso da geração. Tente novamente; se continuar, fale com o suporte.",
  VALIDATION_RUNTIME_FAILED:
    "O serviço não conseguiu verificar os arquivos gerados. Tente novamente; se continuar, fale com o suporte.",
  VALIDATION_FAILED:
    "O Terraform encontrou erros que a IA não conseguiu corrigir. Gere de novo; se persistir, peça uma revisão da arquitetura.",
  DEPENDENCIES_NOT_APPROVED:
    "As dependências geradas não batem com a proposta aprovada. Gere de novo; se persistir, peça ao consultor para revisar as dependências.",
  SOURCE_CHANGED:
    "A leitura do repositório mudou ou expirou. Indexe o repositório de novo.",
  CONNECTION_CHANGED:
    "A conexão com o GitHub mudou. Indexe o repositório de novo.",
  UNKNOWN_AWS_RESOURCE:
    "A proposta tem um recurso que o provider AWS não reconhece. Peça uma proposta corrigida.",
  ARCHITECTURE_TOO_LARGE:
    "A arquitetura passou do limite de contexto. Peça uma proposta menor.",
  HCL_PARSER_UNAVAILABLE:
    "A verificação dos arquivos está indisponível. Peça ao suporte para revisar o serviço de geração antes de tentar novamente.",
  TERRAFORM_RUNTIME_UNAVAILABLE:
    "Não foi possível preparar a verificação do Terraform. Tente novamente; se continuar, fale com o suporte.",
  TERRAFORM_UNAVAILABLE:
    "A verificação do Terraform está indisponível. Peça ao suporte para revisar o serviço de geração antes de tentar novamente.",
  GENERATION_EXPIRED: "O prazo da geração expirou. Gere de novo.",
  ARCHITECTURE_CHANGED:
    "A arquitetura aprovada mudou. Revise a proposta e gere o pacote novamente.",
  PROJECT_UNAVAILABLE:
    "O projeto ou a conexão com o GitHub não estão disponíveis. Confira o projeto e reconecte o GitHub.",
  SECRET_DEFAULT_NOT_ALLOWED:
    "O código gerado tentou preencher campos de senha ou chave. Revise com a IA para que esses valores sejam informados apenas na configuração do ambiente e depois gere os arquivos novamente.",
  KNOWN_SECRET_NOT_ALLOWED:
    "A verificação encontrou um valor que parece ser uma credencial nos arquivos gerados. Peça à IA para retirar esse valor e usar uma configuração segura antes de gerar novamente.",
  SECRET_OR_EXECUTION_ATTRIBUTE_NOT_ALLOWED:
    "O código gerado incluiu credenciais ou instruções de execução que precisam ser revisadas. Peça à IA uma alternativa segura e gere os arquivos novamente.",
  EXECUTION_BLOCK_NOT_ALLOWED:
    "O código gerado incluiu comandos de execução que esta entrega não permite. Revise com a IA para usar apenas a configuração da infraestrutura e gere novamente.",
  HCL_PARSE_ERROR:
    "Os arquivos gerados têm um erro de escrita que impede a leitura do Terraform. Peça à IA para revisar a configuração e gere novamente.",
  DUPLICATE_ATTRIBUTE:
    "O código gerado repetiu uma configuração no mesmo recurso. Peça à IA para revisar os campos duplicados e gere novamente.",
  FUNCTION_NOT_ALLOWED:
    "O código gerado usou uma função que esta entrega não suporta. Peça à IA uma alternativa compatível e gere novamente.",
  PROVIDER_FUNCTION_NOT_ALLOWED:
    "O código gerado usou uma função que esta entrega não suporta. Peça à IA uma alternativa compatível e gere novamente.",
  TOP_LEVEL_BLOCK_NOT_ALLOWED:
    "Os arquivos gerados incluíram uma configuração que esta entrega não permite. Peça à IA para revisar a estrutura dos arquivos e gere novamente.",
  TOP_LEVEL_ATTRIBUTE_NOT_ALLOWED:
    "Uma configuração foi escrita fora do lugar nos arquivos gerados. Peça à IA para revisar a estrutura dos arquivos e gere novamente.",
  RESOURCE_NOT_APPROVED_OR_DUPLICATE:
    "O código gerado incluiu um recurso não aprovado ou repetido. Peça à IA para alinhar os recursos à proposta e gere novamente.",
  RESOURCE_COUNT_NOT_APPROVED:
    "A quantidade de recursos no código não corresponde à proposta aprovada. Revise as quantidades com a IA e gere novamente.",
  APPROVED_RESOURCE_MISSING:
    "Um recurso aprovado ficou de fora dos arquivos gerados. Peça à IA para revisar a entrega e incluir todos os recursos da proposta.",
  INVALID_FILES:
    "Os arquivos gerados estão incompletos ou fora do formato permitido. Revise com a IA e gere os arquivos novamente.",
  HCL_TOO_LARGE:
    "Os arquivos gerados ficaram grandes demais para esta entrega. Peça à IA para simplificar a configuração ou dividir a arquitetura em etapas.",
};

const CORRECTIONS: Array<{ codes: string[]; request: string }> = [
  {
    codes: ["SECRET_DEFAULT_NOT_ALLOWED", "KNOWN_SECRET_NOT_ALLOWED"],
    request:
      "A geração do Terraform foi bloqueada porque o código tentou definir valores para campos de senha ou chave. Revise o tratamento de credenciais desta proposta: não inclua senhas, tokens ou chaves nos arquivos, nem valores padrão nessas variáveis, mesmo vazios ou nulos. Use entradas sensíveis obrigatórias ou credenciais gerenciadas quando compatível com os recursos aprovados. Preserve os demais recursos e conexões. Explique os ajustes necessários para eu revisar a proposta e gerar os arquivos novamente.",
  },
  {
    codes: [
      "SECRET_OR_EXECUTION_ATTRIBUTE_NOT_ALLOWED",
      "EXECUTION_BLOCK_NOT_ALLOWED",
    ],
    request:
      "A geração do Terraform foi bloqueada por credenciais ou comandos de execução não permitidos. Revise esta proposta para que os arquivos usem entradas seguras e configuração de infraestrutura, sem credenciais embutidas, scripts ou comandos de execução. Preserve os recursos e conexões aprovados; explique qualquer mudança necessária para eu revisar e gerar novamente.",
  },
  {
    codes: [
      "HCL_PARSE_ERROR",
      "DUPLICATE_ATTRIBUTE",
      "TOP_LEVEL_BLOCK_NOT_ALLOWED",
      "TOP_LEVEL_ATTRIBUTE_NOT_ALLOWED",
      "INVALID_GENERATION_JSON",
      "INVALID_GENERATION_FILES",
      "INVALID_FILES",
      "VALIDATION_FAILED",
    ],
    request:
      "A geração do Terraform não passou na verificação dos arquivos. Revise a proposta atual e as configurações dos recursos para identificar erros de estrutura, campos duplicados ou incompatibilidades. Preserve os recursos e conexões aprovados. Explique o que precisa ser ajustado para eu revisar e gerar os arquivos novamente.",
  },
  {
    codes: ["FUNCTION_NOT_ALLOWED", "PROVIDER_FUNCTION_NOT_ALLOWED"],
    request:
      "A geração do Terraform foi bloqueada por uma função não suportada nesta entrega. Revise as configurações desta proposta para usar funções compatíveis ou entradas explícitas, preservando os recursos e conexões aprovados. Explique o ajuste necessário para eu revisar e gerar os arquivos novamente.",
  },
  {
    codes: [
      "RESOURCE_NOT_APPROVED_OR_DUPLICATE",
      "RESOURCE_COUNT_NOT_APPROVED",
      "APPROVED_RESOURCE_MISSING",
      "DEPENDENCIES_NOT_APPROVED",
      "UNKNOWN_AWS_RESOURCE",
    ],
    request:
      "Os recursos ou dependências do Terraform gerado não correspondem à proposta aprovada. Revise tipos, nomes, quantidades e dependências de criação dos recursos desta proposta, preservando o fluxo da aplicação. Identifique e explique os ajustes necessários para eu revisar, aprovar a proposta e gerar os arquivos novamente.",
  },
  {
    codes: [
      "HCL_TOO_LARGE",
      "ARCHITECTURE_TOO_LARGE",
      "GENERATION_BUDGET_EXHAUSTED",
      "INCOMPLETE_RESPONSE",
    ],
    request:
      "A geração do Terraform não conseguiu concluir esta entrega dentro dos limites disponíveis. Revise a proposta para simplificar a configuração ou dividir a arquitetura em etapas, mantendo os requisitos essenciais. Explique as opções e qualquer mudança nos recursos para eu revisar antes de gerar novamente.",
  },
];

function errorCode(code?: string | null): string {
  return code?.split(":")[0]?.trim() ?? "";
}

export function generationError(code?: string | null): string {
  const normalized = errorCode(code);
  return Object.hasOwn(ERRORS, normalized)
    ? ERRORS[normalized]!
    : "Não foi possível concluir a geração dos arquivos. Tente novamente; se continuar, fale com o suporte para revisar esta entrega.";
}

/** Only known configuration failures get an AI review action. Never echo diagnostics. */
export function generationCorrection(code?: string | null) {
  const normalized = errorCode(code);
  const correction = CORRECTIONS.find((item) =>
    item.codes.includes(normalized),
  );
  return correction ? { code: normalized, prompt: correction.request } : null;
}
