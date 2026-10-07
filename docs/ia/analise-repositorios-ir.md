# Análise incremental de repositórios

O modo padrão é `architecture-ir`. O pipeline transforma evidências estáticas em arquitetura da aplicação antes de usar o GLM. A escolha dos recursos AWS continua nas propostas existentes, com a confirmação humana, diagrama e geração Terraform atuais.

## Mapa da arquitetura anterior

| Responsabilidade                 | Implementação existente                                                                                |
| -------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Conectar/importar repositório    | `github/github-integration.service.ts`, `github/github.repository.ts`                                  |
| Obter código                     | `SourceService.process`: GitHub App, branch → commit SHA → Git tree → blobs. Não há clone local        |
| Selecionar/sanitizar arquivos    | `source/source-policy.ts`                                                                              |
| Persistir inspeções e snapshots  | `source/source.repository.ts`, `prisma/projects.prisma`                                                |
| Construir prompt de recomendação | `agent/agent.contracts.ts` (`SYSTEM_PROMPT`), `agent/agent.runner.ts`                                  |
| Chamar GLM                       | `agent/glm.provider.ts`                                                                                |
| Validar propostas                | `planSchema`, `unpricedPlanSchema`, `proposalSchema` em `agent/agent.contracts.ts`                     |
| Representar infraestrutura       | `terraform/architecture.contracts.ts`: resources, services, connections; Prisma `InfrastructurePlan`   |
| Persistir recomendação           | `recommendations/recommendations.repository.ts`                                                        |
| Construir diagrama               | `apps/web/src/lib/proposal.ts`: grafo derivado de `connections`, com ícones de `aws-resource-icons.ts` |
| Gerar e validar Terraform        | `terraform/terraform.worker.ts`, `terraform.generator.ts`, `dynamic-validator.ts`, políticas HCL       |

O código encontrado **já não enviava a codebase inteira automaticamente**. A inspeção armazenava arquivos filtrados/sanitizados e sinais por regex; o consultor podia usar `buscar_codigo` e `ler_arquivo`. O gerador Terraform recebia até 20.000 caracteres de trechos, até 4.000 por arquivo. Não existe um benchmark anterior de “repositório inteiro → GLM” neste checkout.

## Fluxo novo

```mermaid
flowchart TD
  A[Git tree e blobs por commit] --> B[Scanner e classificação]
  B --> C[SHA-256 e cache persistido por arquivo]
  C --> D[Analyzers estáticos]
  D --> E[Traits com evidências]
  E --> F[Deduplicação]
  F --> G[ArchitectureIR da aplicação]
  G --> H[GLM semântico com saída estruturada]
  H --> I[ArchitectureIR enriquecido]
  H --> J[Busca ou leitura seletiva sanitizada]
  J --> H
  I --> K[Planner existente: proposta de infraestrutura]
  K --> L[Confirmação e diagrama existentes]
  L --> M[Gerador e validação Terraform existentes]
```

`ArchitectureIR` é independente de cloud: componentes, recursos da aplicação, relações, comportamentos, variáveis de ambiente e perguntas. Um polling de jobs pode virar `behaviors[].type = "asynchronous-processing"`, sem criar SQS. `InfrastructurePlan` reutiliza `Plan | UnpricedPlan`; o modelo Prisma de mesmo nome continua representando o contrato cloud aprovado.

## Scanner e análise estática

`repository-scanner.ts` classifica manifests, containers, schemas, ambiente, configs, IaC, CI e source. Testes/documentação, builds, dependências vendorizadas, binários, snapshots, lockfiles, state, tfvars e caminhos de credenciais são excluídos do novo modo. `.env` é lido apenas para extrair nomes; seu conteúdo persistido contém nomes com valores vazios.

A coleta mantém os limites de segurança existentes: 1.000 arquivos, 256 KB por arquivo, 20 MB de conteúdo, árvore não truncada e no máximo 20.000 entradas. O relatório informa arquivos excluídos, adiados e ilegíveis. Uma base maior não é declarada totalmente analisada.

A Compiler API do TypeScript trata imports com aliases, CommonJS, chamadas, construções, decorators, portas, variáveis e roles de mensageria. Manifests, Prisma e configurações explícitas têm analyzers separados. Há sinais de runtime Java/Python e imports FastAPI/Django; a análise profunda por AST se concentra em JS/TS.

ORM sozinho não prova qual banco é usado. Prisma datasource e dialect explícito de TypeORM/Sequelize determinam a tecnologia; uma configuração ausente vira pergunta. Dependência instalada tem confiança menor que chamada concreta. Identidade ausente de recurso compartilhado também gera pergunta, e exposição pública fica pendente até haver evidência semântica.

## Cache

`source_inspection_files.analysis` armazena `CachedFileAnalysis`: versão do analyzer, caminho, componente, SHA-256 do conteúdo original, traits/metadados seguros e data. O cache é carregado da última inspeção concluída e não expirada da mesma conexão/projeto/usuário, e dos arquivos já persistidos de uma lease retomada.

Hash, versão e componente iguais reutilizam a análise. Mudança de conteúdo ou escopo reprocessa o arquivo. Exclusões são refletidas porque o IR é reconstruído apenas a partir dos arquivos da inspeção atual. O cache tem a retenção das inspeções existentes (sete dias); não é cache de prompt do provedor. Os blobs continuam sendo obtidos do GitHub; a otimização desta entrega é a análise estática incremental, não um cache de downloads.

## GLM e segurança

A etapa semântica recebe árvore resumida, IR e traits, com visão limitada a 60.000 caracteres de JSON válido. Evidências completas permanecem no snapshot; reduzir o contexto do modelo não apaga o histórico.

O modelo pode chamar `searchCode`, `readFile`, `findSymbol` e `findReferences`. Leituras têm até 4.000 caracteres e offset; buscas retornam caminhos. Símbolos/referências usam AST e retornam candidatos **sintáticos**, sem alegar resolução completa de tipos/imports. As ferramentas operam apenas sobre os arquivos da inspeção autorizada, sem filesystem arbitrário. Limites: quatro rodadas, oito consultas e 24.000 caracteres de respostas de código. A última rodada só oferece a ferramenta de enriquecimento.

`enrichArchitecture` tem JSON Schema derivado de Zod; todos os argumentos são validados. Evidência semântica exige arquivo existente e linha válida. Inferências devem ter confiança menor que 1; abaixo de 0,6 ficam como perguntas. Adições preservam as conclusões estáticas. Resultado inválido recebe feedback limitado; se não houver resultado válido, o IR estático permanece com `semanticStatus: incomplete` e aviso explícito. Falhas do provedor continuam a política de retries do worker.

Valores de strings/templates/regex, comentários, texto JSX e números são removidos do código persistido. Configuração não JS/TS é representada pelas evidências estáticas; leitura seletiva retorna estrutura removida, não valores arbitrários. Manifests expõem nomes de dependências, sem scripts/registry/config. A fronteira final de `GlmProvider` sanitiza mensagens, respostas de ferramentas e argumentos reutilizados em qualquer fluxo.

O consultor usa o IR como entrada do plano e só pede código para dúvidas/inconsistências. `SourceRepository.generationContext` devolve zero arquivos ao gerador Terraform para snapshots com IR válido. O gerador usa a visão limitada do relatório junto aos recursos cloud aprovados e schemas do provider. Snapshots legados mantêm o caminho anterior de trechos limitados.

## Observabilidade e comparação

`source.analysis_completed` e `inspectionReport.metrics` têm contagem de arquivos/bytes, hits/misses, traits antes/depois, tokens reais retornados pelo provedor, duração estática, semântica e total. `source_inspections.analysis_metrics` mantém as métricas **de cada execução**, também retornadas pelo endpoint de status; isso é necessário porque um snapshot do mesmo commit pode ser reutilizado sem mudar seu relatório imutável.

`legacyContextBytes` projeta o tamanho dos trechos legados sobre o corpus indexado no novo modo, com sanitização antiga e limite de 20.000 bytes. Não inclui documentação/testes omitidos pelo novo scanner e não equivale aos tokens totais de uma chamada antiga. `semanticContextBytes` mede o JSON inicial e respostas seletivas, sem contabilizar retransmissões; `llmInputTokens` inclui todas as rodadas reais. Tokens do planner/Terraform continuam nos eventos `glm.request_completed` e nos registros já existentes.

Compare o mesmo repositório/commit em inspeções novas, uma fria e outra quente, nos dois modos. Correlacione `jobId`, `projectId`, `analysisMode` e chamadas GLM. Fixtures com provedor simulado validam o pipeline; não são medições de latência/custo do GLM em produção.

## Ativação, rollback e testes

A migration é aditiva e deve ser aplicada antes de executar o novo binário:

```bash
pnpm db:migrate:deploy
pnpm db:generate
pnpm --filter @infrai/api build
```

O modo padrão não precisa de variável. Para comparação/rollback, configure `REPOSITORY_ANALYSIS_MODE=legacy-full-context` na API/worker e faça **nova inspeção**. Esse nome designa o fluxo anterior encontrado (sinais e trechos limitados), não o envio integral do repositório. Não apaga snapshots/cache.

```bash
pnpm --filter @infrai/api test:repository-analysis
pnpm --filter @infrai/api typecheck
pnpm db:validate
pnpm check:repositories
```

Os testes cobrem classificação/limites, PostgreSQL, S3 com alias/evidências, SQS produtor/consumidor, recursos distintos, CommonJS, falsos positivos em comentários, cache quente/mudanças/versão, ambiente/secrets, consulta seletiva, saída semântica validada, confiança/perguntas, polling sem SQS, limites de contexto, ownership do cache, entrada Terraform e pipeline integrado com persistência/provedor simulados.

Para testes PostgreSQL, use somente o banco descartável documentado em `docs/ia/integracao-glm.md`, aplique as migrations nele e execute `test:source:db`. A fixture de `.env` nesse teste legado precisa oferecer um blob sanitizável quando o modo novo for utilizado; para verificar o contrato antigo sem alterar a fixture, execute com `REPOSITORY_ANALYSIS_MODE=legacy-full-context`. Nenhuma migration ou deployment de produção foi executado nesta entrega.

## Arquivos desta entrega

Criados em `apps/api/src/repository-analysis/`:

- `contracts.ts`, `file-classifier.ts`, `repository-scanner.ts`, `source-sanitizer.ts`;
- `static-analysis/trait-factory.ts`, `dependency-analyzer.ts`, `environment-analyzer.ts`, `config-analyzer.ts`, `ast-analyzer.ts`, `file-analyzer.ts`;
- `traits/trait-deduplicator.ts`, `semantic-trait-merger.ts`;
- `architecture-ir/builder.ts`, `validator.ts`;
- `semantic-analysis/code-access.ts`, `context.ts`, `llm-analyzer.ts`;
- `cache/file-analysis-cache.ts`.

Também criados: `apps/api/test/repository-analysis.test.mjs`, esta documentação e `prisma/migrations/20261007120000_repository_architecture_ir/migration.sql`.

Alterados: `source/source.service.ts`, `source/source.repository.ts`, `agent/agent.contracts.ts`, `agent/agent.tools.ts`, `agent/glm.provider.ts`, `config/environment.ts`, `observability/logging.ts`, `observability/log-messages.ts`, `terraform/terraform.module.ts`, `terraform/terraform.generator.ts`, `apps/api/test/source-inspection.test.mjs`, `apps/api/test/terraform.test.mjs`, `apps/api/package.json`, `pnpm-lock.yaml` e `prisma/projects.prisma`.

## Próximas melhorias

Resolver referências entre arquivos com TypeChecker/LanguageService; melhorar descoberta de processos múltiplos no mesmo package; adicionar ASTs para outras linguagens e parsers de configurações; mapear relações HTTP por clientes/rotas; cache de blobs por Git SHA e cache semântico por IR/modelo/prompt; atribuir cada recurso do plano às evidências/traits correspondentes na UI; medir p50/p95 e tokens com o GLM real em repositórios representativos. A presença de SDK/config não prova uso em produção; chamadas indiretas e reflexão podem permanecer como perguntas.

## Validação desta implementação

Foram aprovados 641 testes em 26 arquivos (incluindo 31 novos cenários de repository analysis). O schema Prisma foi validado, a API foi compilada, os typechecks da API e do web passaram e a regra de isolamento de repositories passou. Os testes locais usam o provedor GLM simulado. O daemon Docker estava indisponível; os testes PostgreSQL descartáveis e a aplicação real da migration não foram executados. Não houve chamadas ao GLM/GitHub reais para geração, validação visual nem deploy.

Referência para aplicar migrations no Prisma ORM 7: [prisma migrate deploy](https://docs.prisma.io/docs/cli/migrate/deploy).
