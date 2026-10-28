# Estimativa de custos com Infracost

O backend executa a CLI clássica Infracost **0.10.47**, compatível com a chave da Pricing API v1, após gerar e validar o Terraform. O cálculo usa os arquivos efetivamente entregues, sem executar `terraform plan` ou `apply`. A IA não inventa preços e o catálogo legado não participa do cálculo.

## Configuração

Crie uma conta em <https://dashboard.infracost.io/> e obtenha a **API key da Pricing API v1** nas configurações da conta/organização. Configure na API e no worker:

```dotenv
INFRACOST_ENABLED=true
INFRACOST_API_KEY=SUA_API_KEY_V1
INFRACOST_AWS_REGION=sa-east-1
```

Não use `INFRACOST_CLI_AUTHENTICATION_TOKEN` para essa chave. A autenticação da CLI v2/MCP é diferente. Não é necessário configurar o slug da organização nem fornecer credenciais de nuvem. Nunca exponha a chave em `NEXT_PUBLIC_*`, arquivos Terraform ou logs. Reinicie os processos após alterar o ambiente.

O Docker inclui a CLI **v0.10.47**, com versão fixada e checksum verificado. Cada análise usa uma pasta temporária separada, removida ao terminar. O comando executado é:

```sh
infracost breakdown --path . --format json --no-color
```

Para desenvolvimento no Mac, use o binário v0.10.47 da [release oficial](https://github.com/infracost/infracost/releases/tag/v0.10.47). O pacote Homebrew atual pode instalar a CLI v2, que usa outra autenticação. Defina `INFRACOST_BINARY` apenas no `.env` local com o caminho do binário v0.10.47. No Docker/API/worker publicados, o binário já fica em `/usr/local/bin/infracost` e essa variável pode ser omitida.

O parser aceita também relatórios anteriores no formato v2, preservando entregas existentes. Novas consultas usam a API key v1. A CLI não publica relatórios no Infracost Cloud nessa integração.

## Comportamento

- A estimativa fica salva no relatório da geração e vinculada ao hash dos arquivos. Abrir a tela não repete a consulta de preços.
- O usuário pode atualizar a estimativa e escolher a região de referência para `aws_region`. Isso não modifica os arquivos. Região, moeda USD, data, subtotal e cobertura ficam visíveis.
- Custos de consumo não informado e recursos não suportados são indicados, sem tratá-los como gratuitos. O total parcial é apresentado como **subtotal**.
- Os demais parâmetros vêm dos arquivos gerados. Dimensionamento indefinido, dados conhecidos apenas no plan, consumo real, impostos e descontos podem limitar a estimativa.
- Ausência de API key, CLI indisponível, resposta incompatível ou timeout de 45 segundos não interrompem a entrega do Terraform. Arquivos liberados com erros não podem solicitar nova estimativa até serem corrigidos.
- Os valores são metadados da entrega; não alteram o hash, a aprovação ou a política de publicação dos arquivos.

Rotas autenticadas para atualizar uma entrega existente:

```text
POST /v1/projects/:projectId/terraform/:id/cost-estimate
POST /v1/projects/:projectId/codebase/:id/cost-estimate
```

Corpo: `{ "contentHash": "HASH_REVISADO", "awsRegion": "sa-east-1" }`. O backend verifica usuário, projeto, estado da entrega e hash antes de salvar a estimativa.

Referências: [CLI clássica](https://github.com/infracost/infracost/tree/v0.10.47), [chave de API](https://www.infracost.io/docs/troubleshooting/), [preços e limites](https://www.infracost.io/pricing).
