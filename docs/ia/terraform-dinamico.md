# Geração dinâmica de Terraform

Novas propostas sem cotação incluem `resources`: lista explícita de `type`, `name`, `quantity`, `purpose` e `dependsOn` (`type.name`). O consultor mostra a lista para aprovação. ALB, ECS, VPC, subnets, IAM e outros recursos do provider AWS não dependem de um novo template TypeScript. Tipos inexistentes no schema do provider são rejeitados.

## Fluxo implementado

1. O consultor propõe o grafo de recursos e o usuário confirma. Preços continuam fora da LLM; essa proposta tem custo **não estimado**.
2. `POST /v1/projects/:id/terraform/prepare` retorna **202** com o estado da geração persistida. Não chama o GLM dentro da requisição para propostas dinâmicas.
3. `TerraformWorker` consulta a fila PostgreSQL a cada cinco segundos, com claim transacional e lease. Não usa Redis nem WebSocket. O frontend consulta `GET .../terraform/latest` a cada 2,5 segundos enquanto o job estiver pendente/processando.
4. O worker revalida proprietário, projeto ativo, conexão, branch e snapshot não expirado. Reúne o resumo aprovado, premissas, relatório da inspeção e trechos filtrados do mesmo snapshot (priorizados por configuração/manifestos, até 20.000 caracteres, até 4.000 por arquivo). Não envia toda a base nem afirma análise integral. O README registra a cobertura.
5. Um diretório temporário recebe apenas a configuração de provider controlada pelo servidor. `terraform init -backend=false` instala **hashicorp/aws 6.0.0**; `terraform providers schema -json` fornece os schemas dos tipos aprovados ao modelo. O prompt usa aliases compactos (`a`, `b`, `t`, `nt`, `r`, `o`, `c`, `s`, `d`), explicados ao modelo, para atributos, blocos, tipos, tipos aninhados e flags. Tipos Terraform são preservados integralmente, incluindo nomes de membros de objetos. Campos obrigatórios, cardinalidade de blocos, inputs opcionais/computed e deprecation continuam disponíveis; prose e atributos computed-only são omitidos. A versão é fixa para reprodutibilidade; novos recursos de versões posteriores exigem atualizar e testar o pin.
6. O GLM retorna `{ files: [{ path, content }] }`, com `response_format: { type: "json_object" }` ativado apenas na geração. O modo JSON não substitui a validação local do contrato. O envelope HTTP é JSON; os arquivos entregues ao usuário são **HCL `.tf`**. O modelo escolhe nomes como `alb.tf`, `ecs.tf`, `network.tf`, `iam.tf`. `main.tf`, README, `.gitignore` e lockfile são controlados pelo backend.
7. O parser HCL corrige erros de encoding e materializa `depends_on` a partir de todos os recursos aprovados, em uma única passagem local. Segurança, inventário e quantidades são verificados antes de substituir dependências, e a política completa é repetida depois. Depois executa `fmt` e `validate`. Diagnósticos seguros voltam ao modelo para correção, sem teto de chamadas por processamento. Resposta inválida idêntica já rejeitada encerra o ciclo sem publicar arquivos. O hash e o preview usam os bytes corrigidos e formatados.
8. Somente o job concluído apresenta arquivos para revisão. Abrir PR exige confirmação e hash exato, continua em branch separada/PR rascunho. Não há `plan`, `apply`, merge ou deploy automáticos.

## Limites e recuperação

- Máximo de 60 declarações, 100 instâncias no total, 20 por declaração, sem dependências cíclicas.
- Até 24 arquivos gerados, 60.000 caracteres por arquivo e 200KB de HCL total. Schema selecionado limitado a 65KB.
- Até 16.000 tokens de saída por chamada de geração. Sem orçamento cumulativo de tokens por processamento; o consumo reportado é telemetria e não há teto monetário interno. Usa `GLM_MODEL` e `GLM_API_KEY` existentes, sem ferramentas do consultor durante a geração. As cotas e limites de contexto do provedor continuam externos.
- Sem cota diária de novos jobs por usuário no protótipo. Cliques duplicados em job ativo retornam o mesmo job. Artefato concluído vigente da mesma proposta/snapshot é reutilizado. As políticas de validação e processamento por job continuam aplicadas.
- Prazo operacional de processamento de dez minutos, lease de doze minutos. Após perda do processo, outro worker pode retomar até um segundo processamento. Fencing impede o worker antigo de gravar. Jobs antigos/leases esgotados falham explicitamente. Falhas externas, cancelamento e repetição exata de uma resposta inválida encerram o processamento.
- Etapas: `QUEUED`, `CONTEXT`, `SCHEMA`, `GENERATING`, `REPAIRING`, `VALIDATING`, `COMPLETED` ou `FAILED`.

## Barreiras e limitações de segurança

### Diagnóstico e reparo da resposta

- `INVALID_GENERATION_JSON`: resposta não é JSON válido. A tentativa de reparo explica o envelope e o escape de strings, sem devolver mensagens brutas do parser.
- `INVALID_GENERATION_FILES`: JSON válido, mas contrato de arquivos rejeitado. O GLM recebe até oito orientações estáticas com índices de campos: caminhos, arquivos reservados/duplicados, `variables.tf` ausente e limites de tamanho. Valores e nomes desconhecidos da resposta não entram nesses diagnósticos.
- Erros de escopo/política HCL e `VALIDATION_FAILED` continuam sujeitos às mesmas barreiras. Só códigos explicitamente reconhecidos como corrigíveis geram outra chamada ao modelo. Um hash da resposta inválida e do erro identifica ciclos sem correção, sem registrar a resposta nos logs.
- `DEPENDENCIES_NOT_APPROVED` agora transporta uma orientação do subprocesso HCL até o reparo do GLM: recurso afetado, `depends_on` exato esperado, dependências ausentes, extras entre recursos conhecidos e referências repetidas. Formatos inválidos (strings, índices, atributos ou expressões) recebem orientação específica, sem reproduzir a expressão. Endereços fora da proposta são apenas contados, nunca ecoados; listas de diferenças mostram até seis nomes aprovados por categoria. O diagnóstico é limitado a 12KB e não altera a regra de igualdade com `dependsOn` nem a arquitetura aprovada. Na falha final, apenas o código continua persistido; a tela explica a divergência e a próxima ação. Jobs antigos precisam de nova geração para aproveitar esse reparo.
- No preparo da geração, diferenças de `depends_on` deixam de exigir uma nova chamada ao GLM para cada recurso: o backend substitui ou insere somente esse atributo usando a lista aprovada. O gate estrito continua rejeitando o HCL original divergente; a normalização não altera recursos, quantidades, atributos operacionais, referências implícitas ou arquitetura. Uma função proibida dentro de `depends_on`, atributo duplicado ou recurso não aprovado é rejeitado antes da substituição. `validation.automaticDependencyCorrections` registra índice de recurso/arquivo e linha da resposta original; `terraform.dependencies_corrected` registra índice do arquivo e linha sem HCL.
- `VALIDATION_FAILED` fornece até oito diagnósticos com índice do arquivo e linha, categoria de erro reconhecida e nomes de campos presentes no schema oficial. O contexto da tentativa de reparo recebe o conjunto completo de HCL após normalização e `fmt`, para as linhas corresponderem aos bytes que o Terraform validou. Detalhes brutos do Terraform, snippets, caminhos e valores arbitrários não voltam ao modelo. Assim, por exemplo, `Unsupported attribute` aponta a linha e o atributo oficial mencionado, permitindo reparar o local correto sem expor o conteúdo da expressão. Categorias desconhecidas usam uma mensagem genérica. Esses arquivos intermediários não são registrados em logs nem persistidos como falha.
- `FUNCTION_NOT_ALLOWED` e `PROVIDER_FUNCTION_NOT_ALLOWED` retornam os identificadores distintos bloqueados em todos os arquivos, com índice do arquivo e linha, sem argumentos, expressão ou caminho. Até 32 identificadores entram no diagnóstico, limitado a 12KB; identificadores malformados ou maiores que 160 caracteres são omitidos. A IA recebe todos os bloqueios juntos, evitando gastar uma tentativa por função.
- A lista compartilhada `function-policy.ts` foi revisada contra Terraform 1.14.5: hashes de strings, YAML, testes de prefixo/sufixo, encoding, datas e outros built-ins sem I/O são aceitos, incluindo seus aliases `core::`. `timestamp`, `plantimestamp` e `uuid` são aceitos, mas o prompt recomenda não usá-los em nomes estáveis. Funções de arquivos, `templatestring` (avaliação dinâmica), provider, desconhecidas, `bcrypt` e `rsadecrypt` continuam bloqueadas. `core::` não contorna essas restrições. A validação semântica continua sendo do Terraform.
- `encode` não é uma função Terraform. No protótipo, o preparo assume JSON e corrige todas as chamadas HCL exatas `encode(...)`/`core::encode(...)` para `jsonencode(...)`, inclusive em `locals`, outputs e argumentos não tipados, sem gastar uma tentativa de reparo do GLM. A alteração usa a árvore sintática: só troca o identificador da função, não comentários, strings ou texto literal em heredocs. Não reescreve funções com outros nomes/namespaces. Roda no subprocesso limitado e reaplica toda a política antes de `fmt`/`validate`: funções de arquivo, blocos executáveis e recursos fora da proposta continuam bloqueados. O README gerado avisa que a suposição de JSON precisa de revisão humana; `terraform validate` não prova que JSON é o formato pretendido por cada atributo.
- Correções locais não gastam outra chamada ao GLM. `validation.automaticCorrections` registra função original/substituta, índice e linha na resposta original do modelo (antes de `fmt` e da inclusão de `main.tf`). `terraform.function_corrected` registra esses mesmos metadados sem HCL. Para aplicar esta correção, basta redeploy da API e nova geração; sem migration, biblioteca ou variável de ambiente adicional.
- `VALIDATION_RUNTIME_FAILED` identifica falha inesperada durante a verificação, e `GENERATION_PROGRESS_FAILED`, falha ao gravar o progresso de validação. Esses erros, indisponibilidade do parser/Terraform e códigos desconhecidos não geram tentativas de reparo pela IA. Falhas do provider mantêm seus códigos próprios.
- A persistência continua guardando somente o código sanitizado, não a resposta bruta nem detalhes de exceções. Jobs antigos com `INVALID_JSON_OR_FILES` não podem ser diagnosticados retroativamente por esse código.

Essa correção exige publicar a API e o frontend atualizados, sem nova migration ou variável de ambiente. Nenhum PR é aberto por uma tentativa de reparo. Referência: [JSON Output da Z.ai](https://docs.z.ai/guides/capabilities/struct-output).

Verificação inicial da revisão de funções: 295 testes passaram nas dez suítes de regressão. Build da API, Prettier e verificação de repositories passaram. O fluxo gerador → parser isolado → reparo → `terraform fmt` → `terraform validate` passou com Terraform 1.14.5/provider AWS 6.0.0 reais, sem avisos, incluindo os 27 built-ins revisados e seus aliases `core::`. Uma execução adicional com `LOG_LEVEL=error` confirmou eventos terminais com nome da função, sem argumentos.

Os logs de produção enviados depois identificaram `functionName: encode`, na segunda tentativa, com `retryable: false`. Isso corresponde à repetição de resposta inválida, não a cota diária. O log não contém o HCL rejeitado: o contexto exato da chamada não foi recuperado. A revisão seguinte passou **345 testes em 12 arquivos**, incluindo 50 novos casos de normalização de encoding, protocolo isolado e reparo orientado ao GLM. O smoke real também passou com zero avisos, validando IAM/ECS com `encode` corrigido localmente para JSON, sem chamada adicional ao modelo por esse erro. Não foi medida cobertura percentual. LLM simulada: sem chamada paga ao GLM, deploy, PR ou provisionamento. Banco e frontend não foram alterados nem testados nesta revisão.

Logs de 2026-09-28 trouxeram `attempt: 3`, `functionName: encode`, `repeatedOutput: true` depois do primeiro patch em produção. O patch inicial não cobria `locals`/referências tipadas; também não é possível localizar a chamada exata no job encerrado porque o HCL rejeitado não é persistido. Esta segunda revisão amplia os casos comprovadamente JSON, reduz o prompt de reparo quando o único bloqueio é `encode` e inclui `fileIndex`/`line` nos eventos `terraform.attempt_failed` e `terraform.function_rejected`, sem expor código, caminhos ou argumentos. Se uma próxima geração ainda falhar, esses campos permitirão identificar a posição sem registrar o artefato.

Validação da segunda revisão, antes da conversão permissiva: build da API, **370 testes** em 12 arquivos, Prettier, `check:repositories` e `git diff --check` passaram. O smoke com Terraform 1.14.5/provider AWS 6.0.0 reais validou IAM cujo documento é produzido em `locals` e ECS cujo documento vem de outro `local`, com duas correções locais, zero avisos e nenhuma chamada extra ao GLM por `encode`. Uma primeira execução do smoke expirou durante inicialização/schema do provider, antes da geração; a segunda completou `INIT` em 13s e `PROVIDER_SCHEMA` em 4s. Testes usaram GLM simulado; não houve chamada paga ao modelo, deploy, PR, `plan` ou `apply`. O HCL exato do job de produção não foi reproduzido, portanto essa validação não garante que o caso específico já esteja coberto.

### Política HCL

O HCL é analisado por `web-tree-sitter@0.25.10` com a gramática `@tree-sitter-grammars/tree-sitter-hcl@1.2.0`, sem avaliar expressões. As regras próprias estão em `apps/api/src/terraform/hcl-policy.ts`. São permitidos apenas `resource`, `variable`, `locals` e `output`; provider/terraform são configuração confiável do servidor. Recursos e quantidades precisam coincidir com o grafo aprovado e `depends_on` deve corresponder à lista explícita. Referências implícitas adicionais continuam sujeitas à validação do Terraform e revisão humana.

O parser produz uma árvore sintática (incluindo funções dentro de interpolações, heredocs, mapas e diretivas). Qualquer nó de erro/recuperação ou elemento faltante causa rejeição, assim como atributos duplicados. Não é um conversor JSON nem uma política baseada apenas em regex. `terraform validate` continua obrigatório: a gramática não substitui a semântica oficial do Terraform.

São rejeitados módulos, data sources, provisioners, connection/dynamic blocks, funções fora da lista revisada de built-ins, funções de provider, leitura de arquivos, user_data e atributos conhecidos de credenciais/segredos. Caminhos são limitados a arquivos simples em `infra/terraform/`, sem overrides. Nomes/tipos são verificados contra o provider real. A filtragem não é uma garantia de detecção de todos os segredos.

O parser roda em subprocesso Node com ambiente mínimo, timeout de dez segundos, cancelamento, entrada/saída limitadas e heap V8 limitado a 128MB. Esse limite de heap não limita toda a memória do processo/WASM. O Terraform recebe ambiente mínimo sem chaves da API/AWS, HOME temporário, timeout, saída limitada e arquivos apagados ao final. **O diretório temporário não é uma sandbox de sistema operacional**: parser/provider são dependências confiáveis; para exposição pública com usuários hostis, recomenda-se executar o worker em runtime dedicado com isolamento de filesystem/rede/CPU/memória. Não há certificação de segurança AWS: IAM, exposição pública, criptografia, custos e configuração operacional exigem revisão humana. `validate` não consulta a conta AWS nem substitui `plan`.

### Escolha da biblioteca

- Tree-sitter foi escolhido pela árvore sintática completa e pelos casos locais de HCL moderno validados. Versões fixadas para manter o contrato da árvore estável; upgrades devem repetir os testes de política.
- O pacote entrega a gramática **pré-compilada em WebAssembly**, carregada pelo Node. Todo o código próprio permanece TypeScript, sem scripts Python/Go/C, `pip`, venv ou compilação nativa. O hook opcional `node-gyp-build` do pacote está explicitamente desabilitado em `pnpm-workspace.yaml`; não usamos o binding nativo.
- `hcl-parser-js@0.0.4` foi descartado na avaliação por rejeitar chaves de objetos entre aspas; `codemirror-lang-hcl@0.2.0` foi descartado por rejeitar chamadas de função em certos valores de mapas, incluindo `optional(number)`. Nenhum dos dois permanece nas dependências do projeto.
- A biblioteca cuida da gramática; allowlists, escopo aprovado, quantidades, dependências e mensagens seguras continuam sob responsabilidade da API.

## Publicação e desenvolvimento

1. Aplicar `20260926180000_dynamic_terraform` no banco correto: `pnpm db:migrate:deploy`. A migration adiciona metadados de fila e amplia a especificação; preserva as recomendações existentes. Não executa seed.
2. Publicar API usando o Dockerfile (Node + Terraform, parser instalado pelo pnpm) e frontend compatível. `AGENT_ENABLED=true`, `GLM_API_KEY` e `TERRAFORM_WORKER_ENABLED=true` (default do worker) são necessários. `SOURCE_WORKER_ENABLED` continua independente. `TERRAFORM_POLICY_PYTHON` não é mais usada e pode ser removida do ambiente.
3. Para propostas anteriores sem `resources`, o gerador estático antigo permanece compatível. Para obter ALB/ECS ou geração por IA, pedir **nova proposta com a lista completa de recursos Terraform** e aprová-la; aprovações antigas não autorizam recursos extras.

Localmente, basta instalar as dependências Node e manter Terraform no PATH:

```sh
pnpm install --frozen-lockfile
pnpm --filter @infrai/api build
```

`pnpm --filter @infrai/api test:terraform:dynamic` cobre contratos, reparos e política HCL (somente Node, sem Terraform ou rede). `test:terraform:validate` executa geração/reparo com provider LLM simulado e valida ALB/ECS e os built-ins revisados com Terraform/provider AWS reais, sem conta AWS/GitHub; usa rede para baixar o provider. `test:terraform:db` usa o PostgreSQL descartável descrito em [Integração GLM](integracao-glm.md), incluindo concorrência, recuperação de lease e conclusão pelo worker com LLM simulada.

Para aplicar a revisão de funções: publique novamente a API e clique **Gerar infra** para iniciar outro job. Não requer migration nem novas variáveis. **Atualizar estado** somente lê o resultado persistido; não reprocessa um job que falhou. Consulte também [diagnóstico nos logs](logs-api.md).

Referências da revisão: [built-ins do runtime 1.14.5](https://github.com/hashicorp/terraform/blob/v1.14.5/internal/lang/functions.go), [hash de string](https://developer.hashicorp.com/terraform/language/functions/sha256), [riscos de templates dinâmicos](https://developer.hashicorp.com/terraform/language/functions/templatestring).

Referências: [schema do provider](https://developer.hashicorp.com/terraform/cli/commands/providers/schema), [limites do validate](https://developer.hashicorp.com/terraform/cli/commands/validate), [gramática HCL](https://github.com/tree-sitter-grammars/tree-sitter-hcl), [runtime Node/WASM](https://github.com/tree-sitter/tree-sitter/tree/v0.25.10/lib/binding_web).

## Verificação da implementação inicial (antes da substituição do parser)

- 160 testes de contratos, serviços e política HCL passaram (GLM/GitHub simulados).
- 42 testes de persistência passaram em PostgreSQL descartável com todas as migrations reais, incluindo concorrência, cota e fencing da fila. O banco local do usuário não foi alterado.
- Builds API/Next, Prettier, Prisma validate e verificação de repositories passaram.
- Imagem Docker construída; parser testado dentro da imagem sem rede. ALB/ECS passaram por Terraform/provider reais localmente e na imagem, sem avisos e sem `plan/apply`.
- Não houve deploy, publicação de PR, chamada paga ao GLM ou teste visual no navegador. Homologação com o modelo real e revisão de segurança operacional continuam necessárias.

## Verificação da substituição por TypeScript/Node

- 184 testes passaram nas suítes de Terraform, arquitetura sem cotação, agente/limites, inspeção e reconexão GitHub. Incluem 56 testes do módulo dinâmico, com 24 casos adicionais de sintaxe, política, cancelamento e limite de 60 recursos. Não foi medida cobertura percentual.
- `pnpm install --frozen-lockfile`, build da API, Prettier, `git diff --check` e verificação de repositories passaram.
- Imagem `infrai-api:node-hcl-check` construída. Os 56 testes dinâmicos passaram nela com rede desabilitada; verificada a ausência de `python3`.
- O teste `dynamic-terraform-validation.mjs` passou localmente e na imagem com Terraform 1.14.5/provider AWS 6.0.0, validando ALB/ECS com zero avisos, sem `plan` ou `apply`.
- Containers de teste efêmeros foram removidos automaticamente. Nenhum banco, segredo, frontend, deploy, PR ou chamada real ao GLM foi alterado/executado nesta substituição. Testes de persistência da entrega inicial não foram repetidos.
- Para publicar esta substituição, atualizar código/lockfile e fazer redeploy da API. A troca do parser não exige migration adicional.
