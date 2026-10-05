# Diagnóstico da latência e falha de geração — 2026-10-03

## Evidência do incidente

Fonte: `logs.1791077472051.csv`, exportado pelo usuário. O arquivo contém 1.280 eventos entre 2026-10-04 01:26:07 e 01:31:00 UTC, correspondentes a 22:26–22:31 de 2026-10-03 em São Paulo. Ele começa durante uma geração já em andamento; não contém o início da indexação, da proposta nem as primeiras sete tentativas de Terraform.

O job Terraform `15d52b3b-ba2b-4d96-9454-9bfbb4f68edd` encerra com `TimeoutError` após **601.085 ms**. O gerador consumiu **600.059 ms** e o workspace **599.972 ms**, compatíveis com o deadline de dez minutos aplicado pelo worker.

| Tentativa |      Tempo da chamada GLM | Tokens de entrada | Resultado observado                                     |
| --------- | ------------------------: | ----------------: | ------------------------------------------------------- |
| 8         |                 66.982 ms |            21.631 | `DEPENDENCIES_NOT_APPROVED`; política rejeita em 148 ms |
| 9         |                 48.212 ms |            21.688 | `DEPENDENCIES_NOT_APPROVED`; política rejeita em 162 ms |
| 10        |                 45.936 ms |            21.706 | `VALIDATION_FAILED` após a resposta do modelo           |
| 11        | 71.163 ms até interrupção |     Não informado | `TimeoutError` no deadline do job                       |

Não há job de indexação nem turno do consultor nesse recorte. As consultas vazias de `SourceWorker` são polling, com mediana de aproximadamente 340 ms. Isso não mede a duração de uma indexação.

## Causas e correções

O `depends_on` do HCL precisa coincidir com o inventário aprovado. A política antiga interrompia no primeiro recurso divergente e o gerador pedia novamente o conjunto completo de arquivos à IA. Várias divergências podiam exigir várias chamadas de dezenas de segundos. O log comprova a repetição da categoria de falha; como não contém o HCL rejeitado, não permite identificar os recursos exatos ou afirmar que todos os dez minutos vieram desse erro.

O preparo agora materializa o `depends_on` de todos os recursos a partir da lista já aprovada, usando a árvore sintática. Antes de editar, verifica as demais barreiras, incluindo funções proibidas, segredos, recursos, quantidades e atributos duplicados; depois reaplica a política completa. Não adiciona recursos à proposta. As correções ficam nos metadados da validação e em eventos com índice do arquivo e linha. `terraform fmt` e `terraform validate` continuam obrigatórios. A semântica das referências explícitas está descrita na [documentação do Terraform](https://developer.hashicorp.com/terraform/language/meta-arguments/depends_on).

O retorno anterior de `terraform validate` enviava apenas resumos, sem localização ou informação suficiente sobre o campo incompatível. O reparo passa a receber diagnósticos limitados, com índice do arquivo, linha, categorias reconhecidas e nomes de campos confirmados no schema oficial; detalhes brutos, valores, snippets e caminhos são omitidos. O schema enviado ao modelo usa uma legenda compacta para os metadados e preserva os tipos e blocos aninhados, reduzindo o contexto repetido. Os [diagnósticos JSON do Terraform](https://developer.hashicorp.com/terraform/cli/commands/validate#json-output-format) distinguem resumo, detalhes, posição e trecho de código.

O deadline mantém os dez minutos, mas agora resulta em `GENERATION_EXPIRED`, já reconhecido pela interface, em vez de uma interrupção genérica. Desligamento do worker e falhas do provedor continuam identificados separadamente. A telemetria GLM inclui tamanho textual de entrada e saída, sem conteúdo; lotes de indexação registram tamanho, progresso e duração.

Na indexação havia um gargalo separado, confirmado no código: uma consulta de conexão, um download e uma transação por arquivo, em série. Agora há até quatro downloads simultâneos e gravação de até vinte arquivos por transação. A transação renova/verifica o lease, insere sem duplicar e incrementa o progresso pelo número efetivamente inserido. Cancelamento, mudança de conexão, retomada e perda de lease continuam protegidos. Este CSV não permite quantificar o ganho real dessa alteração em produção.

## Validação e aplicação

Validação local concluída com Node 22.23.3:

- **482 testes unitários/regressões passaram**: 230 de geração/política HCL, 227 de proposta, provider, permissões, GitHub, entrega e worker, mais 25 de indexação.
- **28 testes com PostgreSQL real descartável passaram**: 15 de indexação e 13 de persistência/worker Terraform. Incluem deduplicação, concorrência, atomicidade, cancelamento e perda de lease.
- O smoke com **Terraform 1.14.5 e provider AWS 6.0.0 reais passou, sem avisos**. Corrigiu localmente quatro chamadas de encoding e três dependências. Erros deliberados de funções proibidas e de atributo inválido passaram pelo reparo; o diagnóstico real apontou a linha correta no HCL formatado enviado ao modelo. A simulação com várias dependências incorretas também concluiu com uma única chamada ao modelo.
- Build/typecheck da API, Prettier de todos os arquivos alterados, `check:repositories` e `git diff --check` passaram.

O CSV não inclui o HCL que falhou e as chamadas ao GLM são simuladas nos testes; isso limita a reprodução exata do incidente e a medição da latência do modelo. Não houve deploy, alteração de produção, chamada paga ao GLM ou provisionamento AWS.

O PostgreSQL de testes foi criado em `infrai-agent-test`, porta local 55439, sem volume persistente. Após a retomada da sessão, o daemon Docker ficou inacessível e a remoção do container não pôde ser confirmada; quando disponível, `docker stop infrai-agent-test` encerra esse container criado com `--rm`. O Supabase local do usuário não foi alterado.

As alterações precisam de publicação da API e de uma nova geração para serem usadas. Um job já encerrado não é reprocessado pelo botão de atualização de estado. Não há mudança de schema do banco ou variável obrigatória nova.

## Medição real e segundo reparo — 2026-10-04

O teste no Zen usou `Miqstelles/sistema-rkemprestimo`, projeto `dec3e3f7-bc61-49c1-bf19-0d740dc694ad`. Os logs foram recuperados pela CLI autenticada do Railway; o deploy ativo era `9a699789-d1db-46a2-b8f1-1ef0eb0fb44a`, commit `88cbdad7a226`, confirmando que as correções anteriores estavam em produção.

| Etapa     |        Tempo de execução nos logs | Resultado                                                                |
| --------- | --------------------------------: | ------------------------------------------------------------------------ |
| Indexação |  19.105 ms, mais 1.748 ms em fila | 168/168 arquivos, primeira tentativa                                     |
| Proposta  |                        102.326 ms | Concluída: nove chamadas GLM somaram 93.167 ms; 16 ferramentas, 8.638 ms |
| Terraform | 600.911 ms, mais 5.010 ms em fila | `GENERATION_EXPIRED`, sem ZIP                                            |

O job Terraform `2f46a558-f736-46a5-b385-79959b64cd7e` começou às 19:46:32.283 UTC e falhou às 19:56:33.194 UTC. Foram 13 chamadas ao modelo, 12 respostas completas e 12 rejeições: duas `RESOURCE_NOT_APPROVED_OR_DUPLICATE` e dez `VALIDATION_FAILED`. As respostas completas consumiram 567.375 ms, 270.261 tokens de entrada e 52.181 de saída. Os reparos locais corrigiram dependências e encoding, mas os demais erros semânticos continuaram; a regeneração integral também voltou a introduzir divergência de inventário na quinta tentativa. O log anterior não guardou os diagnósticos específicos, portanto os nomes dos campos que falharam nesse job não podem ser recuperados retroativamente.

O segundo reparo envia somente os arquivos apontados pelos diagnósticos, com schemas pertinentes, símbolos preservados e mapeamento dos índices originais. O backend mescla o patch e verifica o conjunto completo. Não reenvia os trechos do repositório nem substitui arquivos que já passaram pela política. A comparação de ciclos usa hashes da árvore HCL em subprocesso limitado, ignorando comentários, formatação, ordem de atributos e dependências materializadas. Não há quota arbitrária de chamadas: correções distintas continuam permitidas.

Os diagnósticos passam a transportar identificadores atômicos extraídos de templates conhecidos do Terraform, incluindo variáveis, locais, recursos e atributos que não aparecem no schema. Valores, snippets, caminhos e mensagens arbitrárias continuam omitidos. `terraform.validation_rejected` registra categoria, posição e campo; `terraform.repair_prepared` registra tamanho e escopo do reparo. As correções automáticas anteriores permanecem nos metadados após reparos parciais. A interface só afirma validação sem erros depois de `valid=true`.

Validação local do segundo reparo: **292 testes passaram**, build/typecheck da API, typecheck do frontend, Prettier e verificação de repositories passaram. O smoke Terraform/provider reais concluiu sem avisos com uma geração e um reparo restrito ao arquivo IAM. A API está sendo publicada no deploy `e44929d2-2bcf-4352-823b-f60c1106b778`; a confirmação do rollout e o novo teste real ainda estão pendentes.

## Causa específica e resultado final — 2026-10-05

O deploy `e44929d2-2bcf-4352-823b-f60c1106b778` foi publicado com sucesso. Seu job de verificação `c7316d80-ea26-488c-8efd-7ec28ccaba84` encerrou em 343.880 ms e cinco chamadas, detectando repetição sem progresso, mas ainda sem artefato. A captura local posterior, usando o mesmo snapshot e uma chamada real ao modelo, revelou o diagnóstico omitido: `Cycle` entre ECR, SSM, role IAM de execução, definição de tarefa ECS e CloudWatch, sem arquivo/linha.

O grafo aprovado mandava criar ECR, SSM, a role e o grupo de logs depois da tarefa ECS. A tarefa referenciava esses recursos, e a política IAM também referenciava seus ARNs. Essas referências implícitas, somadas às dependências explícitas invertidas, fechavam o ciclo. O grafo explícito sozinho era acíclico, portanto a validação estrutural anterior não detectava o conflito.

O classificador agora reconhece ciclos globais e envia participantes e arquivos seguros ao reparo. A proposta ganhou orientação concreta sobre pré-requisitos ECS e diferença entre `count` de um serviço e suas réplicas (`desired_count`). Uma guard conservadora rejeita roles de execução ECS dependentes de tarefas/serviços ECS. Propostas sem cotação validam propriedade e contrato sem abrir a transação de leitura de preços; isso também elimina o `P2028` observado no teste local com conexão fria.

Foi criada e confirmada uma revisão manual do projeto de teste, identificada como `manual-dependency-review`, sem tokens de modelo, preservando os mesmos 17 recursos, quantidades, integrações e dimensionamento. As referências HCL passam a inferir a criação, sem a cadeia explícita invertida. A proposta confirmada anterior e seus jobs foram preservados.

**Resultado real confirmado:** API publicada com sucesso no deploy `d52b15cf-f953-4a85-bc3f-1033839260d2`. Job `3ef9a1cd-7290-4570-8eed-b264f69704d5` iniciou às 03:37:54.898 UTC e concluiu às 03:39:42.152: **107.254 ms (1min47s), uma chamada ao GLM, 16 arquivos, zero avisos**. Releitura pelo serviço retornou `CONCLUIDA`, `COMPLETED`, `valid=true`, `errorCode=null` e hash `04b73f5c85c6d6874bc65991d03b698293bb69bc0de6f6b93a6a7859229bf232`.

Validação final do código: **429 testes passaram**, build/typecheck da API, typecheck do frontend, smoke Terraform/provider reais, Prettier e verificação de repositories passaram. As alterações de código permanecem no checkout para versionamento. A mudança de texto da interface foi validada localmente; esta execução publicou a API, não o frontend Vercel. Não houve PR, `plan`, `apply` ou provisionamento AWS.
