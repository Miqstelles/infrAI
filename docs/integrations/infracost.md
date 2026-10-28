# Estimativa de custos com Infracost

O backend executa a CLI oficial Infracost **2.18.2** após gerar e validar o Terraform. O cálculo usa os arquivos efetivamente entregues, sem executar `terraform plan` ou `apply`. A IA não inventa preços e o catálogo legado não participa do cálculo.

## Configuração

Crie uma conta em <https://dashboard.infracost.io/> e um token para automação. A documentação recomenda tokens de conta de serviço para sistemas: **Org Settings → API tokens → Service accounts**. Configure na API e no worker:

```dotenv
INFRACOST_ENABLED=true
INFRACOST_CLI_AUTHENTICATION_TOKEN=TOKEN_DO_BACKEND
INFRACOST_CLI_ORG=ORGANIZACAO
INFRACOST_AWS_REGION=us-east-1
```

`INFRACOST_CLI_ORG` é opcional se o token já identificar a organização. Não exponha o token em `NEXT_PUBLIC_*`, arquivos Terraform ou logs. Reinicie os processos após alterar o ambiente.

O Docker inclui a CLI, com versão fixada e checksum verificado. Os plugins oficiais são baixados pela CLI e reaproveitados em `INFRACOST_CACHE_DIR`; cada análise usa uma pasta temporária separada, removida ao terminar. A primeira consulta pode demorar enquanto os plugins são baixados.

No Mac, instale com `brew install infracost` e confira `infracost version`. A integração espera o formato JSON da versão 2.18.2. Se necessário, defina `INFRACOST_BINARY` com o caminho de uma instalação compatível. Não é necessário fornecer credenciais de nuvem.

Para descobrir a organização localmente:

```sh
infracost auth login
infracost org list
infracost org current
```

## Comportamento

- A estimativa fica salva no relatório da geração e vinculada ao hash dos arquivos. Abrir a tela não repete a consulta de preços.
- O usuário pode atualizar a estimativa e escolher a região de referência para `aws_region`. Isso não modifica os arquivos. Região, moeda USD, data, subtotal e cobertura ficam visíveis.
- Custos de consumo não informado e recursos não suportados são indicados, sem tratá-los como gratuitos. O total parcial é apresentado como **subtotal**.
- Os demais parâmetros vêm dos arquivos gerados. Dimensionamento indefinido, dados conhecidos apenas no plan, consumo real, impostos e descontos podem limitar a estimativa.
- Ausência de token, CLI indisponível, resposta incompatível ou timeout de 45 segundos não interrompem a entrega do Terraform. Arquivos liberados com erros não podem solicitar nova estimativa até serem corrigidos.
- Os valores são metadados da entrega; não alteram o hash, a aprovação ou a política de publicação dos arquivos.

Rotas autenticadas para atualizar uma entrega existente:

```text
POST /v1/projects/:projectId/terraform/:id/cost-estimate
POST /v1/projects/:projectId/codebase/:id/cost-estimate
```

Corpo: `{ "contentHash": "HASH_REVISADO", "awsRegion": "sa-east-1" }`. O backend verifica usuário, projeto, estado da entrega e hash antes de salvar a estimativa.

Referências: [CLI](https://www.infracost.io/docs/features/cli_commands/), [autenticação](https://www.infracost.io/docs/features/environment_variables/), [preços e limites](https://www.infracost.io/pricing).
