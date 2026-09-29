# Logs da API

A API escreve eventos JSON, uma linha por evento, no stdout. O Railway captura essas linhas nos logs do serviço. Não é necessário instalar coletor ou alterar o banco.

## Ativar detalhes

No serviço da API, configure `LOG_LEVEL=debug` e faça redeploy. Depois de investigar, use `LOG_LEVEL=info` (padrão) para reduzir volume. Valores aceitos: `debug`, `info`, `warn`, `error`. Debug não habilita registro de payloads.

| Nível   | Conteúdo                                                                                                                                                 |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `info`  | HTTP concluído, jobs/etapas/progresso, ferramentas do consultor, chamadas GLM e uso de tokens; operações que levam pelo menos 1s. Inclui warnings/erros. |
| `debug` | Inclui início e fim/retorno de métodos instrumentados e chamadas GitHub. Gera mais volume, inclusive polling.                                            |
| `warn`  | Rejeições, interrupções e respostas HTTP 4xx. Inclui erros.                                                                                              |
| `error` | Falhas de operações, filas, geração, startup e HTTP 5xx.                                                                                                 |

## Encontrar um erro

1. Na aba Network do navegador, abra a resposta da API e copie o header `X-Request-Id`. Ele é gerado no servidor e exposto pelo CORS; um header fornecido pelo cliente não é reutilizado.
2. Busque esse ID nos logs. `http.completed` informa método, template da rota, status e duração. `http.failed` e `operation.failed` informam código, tipo e localização do erro quando disponíveis.
3. Para inspeção ou Terraform, procure `job.enqueued` no mesmo request. Ele contém o `jobId` que conecta a requisição ao processamento posterior. Um enqueue idempotente pode referenciar um job já existente.
4. Busque o `jobId` para acompanhar `job.started`, `source.progress`, `terraform.stage`, tentativas e `job.completed`/`job.failed`. O request original não é persistido na fila; o elo é o `jobId`.
5. No consultor, `agent.turn_started` associa `runId` e `projectId` ao request; `agent.tool_started/completed/failed` mostra a ferramenta e sua duração. `agent.turn_completed` registra motivo de parada e uso de tokens, mesmo quando o endpoint HTTP responde 200.

Exemplo ilustrativo de rejeição recuperável:

```json
{
  "level": "warn",
  "event": "terraform.attempt_failed",
  "jobId": "...",
  "attempt": 1,
  "code": "FUNCTION_NOT_ALLOWED",
  "functionName": "file",
  "retryable": true
}
```

Um erro intermediário não significa necessariamente falha final: consulte o evento final do job. `terraform.publish_started/completed/failed` cobre a publicação solicitada pelo usuário; registrar um log nunca cria PR ou provisiona recursos.

Na geração Terraform, `terraform.attempt_failed` é `warn` enquanto há reparo e `error` na falha final. `terraform.function_rejected` registra cada função bloqueada separadamente, com `jobId`, `attempt`, `functionName`, `fileIndex`, `line` e `retryable`, também em `error` quando terminal. `fileIndex` aponta para a posição na lista `files` devolvida pelo gerador e `line` para a linha antes de `terraform fmt`; não são gravados o caminho nem o conteúdo do arquivo. Assim `LOG_LEVEL=error` não esconde a localização da função na falha final. Hints antigos sem localização continuam registrando apenas o identificador. Nunca são registrados argumentos ou código HCL.

`terraform.attempt_failed` também informa `repeatedOutput`: `true` significa que a IA repetiu uma resposta inválida já rejeitada, encerrando o ciclo sem publicar. `terraform.function_corrected` (`info`) mostra conversões locais de `encode` para `jsonencode`, com `functionName`, `replacement`, `fileIndex` e `line` da resposta original. A conversão assume JSON mesmo fora de atributos conhecidos; esse evento não indica geração concluída: ainda são obrigatórios `fmt`, `validate` e o evento final do job.

`terraform.runtime_step_started/completed` separa `INIT` e `PROVIDER_SCHEMA` com duração; uma falha registra `stage` em `terraform.runtime_failed`. Isso distingue um atraso/cancelamento na inicialização do provider de rejeição dos arquivos da IA, sem registrar stdout/stderr do Terraform.

Se não aparecerem logs novos, confirme que clicou **Gerar infra**. Reabrir a tela ou **Atualizar estado** apenas consulta `/latest` e pode mostrar uma falha anterior, sem iniciar processamento. Após redeploy da API, é necessário gerar novamente: logs novos não reconstroem diagnósticos de jobs antigos. Filtre por `terraform.function_rejected` ou `job.failed` nos Deploy Logs do serviço da API; `LOG_LEVEL=info` permite acompanhar também as tentativas recuperáveis.

Para rejeições de argumentos do consultor, procure `agent.tool_input_invalid`: registra `tool`, `field`, `validationRule`, `attempt` e `retryable`. Por exemplo, `resources.0.dependsOn.0` com `unknown_dependency` identifica uma referência a recurso não declarado, sem registrar o nome recebido. O evento final do turno informa se a correção funcionou. `TOOL_UNAVAILABLE` distingue falhas internas de erros corrigíveis na entrada da ferramenta.

## Cobertura e limites

- Middleware global cobre requisições HTTP, inclusive falhas e desconexões (`http.aborted`, status de log 499). Rotas não resolvidas são registradas como `unmatched`, sem copiar a URL recebida.
- Serviços, repositories, guard, provider GLM, geradores, validadores e workers dos módulos de domínio são instrumentados automaticamente. Novos métodos dessas classes entram na cobertura; novos módulos precisam ser incluídos em `domainModules`.
- Cada operação recebe `operationId` e, quando aninhada, `parentOperationId`; `AsyncLocalStorage` mantém contextos concorrentes separados.
- Nenhum argumento ou resultado é serializado. Promises nativas mantêm sua identidade; thenables lazy (como PrismaPromise) não são consumidos pelo logger, preservando transações. Métodos síncronos/thenables registram `operation.returned`, não uma conclusão de consulta. Erros posteriores são capturados no chamador assíncrono ou filtro HTTP.
- Não há logging de SQL/params, headers/cookies, códigos OAuth, tokens/chaves, corpos de requisição/resposta, mensagens/prompts/raciocínio da IA, arquivos do repositório ou saídas brutas de subprocessos. Nomes de repositórios/branches e IDs de usuários também não são incluídos.
- Exceções registram códigos e uma localização `arquivo.js:linha:coluna`, sem mensagem/stack brutos. Isso evita que mensagens de drivers incluam SQL, URLs ou credenciais. O identificador de função Terraform é limitado e filtrado; seus argumentos não são registrados.
- Eventos do framework Nest omitem mensagens brutas, mantendo severidade/componente. Startup e configuração de workers têm eventos próprios. O parser HCL continua com stdout reservado ao seu protocolo JSON, sem logs adicionais no subprocesso.
- Não é auditoria persistida nem monitoramento distribuído: retenção e acesso aos logs dependem da configuração do Railway. Mesmo IDs internos e metadados devem ter acesso restrito. Evite deixar `debug` permanentemente habilitado.

Implementação em `apps/api/src/observability/`. Usa recursos já instalados, sem nova biblioteca, migration, serviço ou alteração do frontend. Referências: [DiscoveryService do Nest](https://docs.nestjs.com/fundamentals/discovery-service) e [filtros de exceção](https://docs.nestjs.com/exception-filters).

## Verificação local

`pnpm --filter @infrai/api test:logging` cobre filtragem, níveis, isolamento concorrente, erros, descoberta, promises lazy e contratos HTTP com fixtures. Também foi executado smoke com Nest/Express reais e serviços isolados: 200/401/404/500, correlação, CORS e ausência de sentinelas sensíveis nos logs. Não equivale a homologação com o banco, GitHub, GLM ou Railway reais.
