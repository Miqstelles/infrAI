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

Os resultados locais serão registrados após a execução das regressões e do smoke com Terraform/provider reais. O CSV não inclui o HCL que falhou e as chamadas ao GLM são simuladas nos testes; isso limita a reprodução exata do incidente e a medição da latência do modelo.

As alterações precisam de publicação da API e de uma nova geração para serem usadas. Um job já encerrado não é reprocessado pelo botão de atualização de estado. Não há mudança de schema do banco ou variável obrigatória nova.
