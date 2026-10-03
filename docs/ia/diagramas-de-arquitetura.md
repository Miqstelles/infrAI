# Diagramas por recurso e instância

O diagrama utiliza o inventário Terraform da proposta. Cada declaração e cada instância de `quantity` são nós independentes: uma função com `quantity: 4` aparece como `worker[0]` a `worker[3]`. Funções com papéis diferentes, como producer e consumer, devem ter declarações e nomes diferentes.

Quantidades de uma cotação são unidades de cobrança e nunca viram instâncias automaticamente. Se a proposta antiga não contém um inventário físico, o diagrama informa essa limitação.

## Fluxo e criação

`connections` descreve ligações explícitas da arquitetura:

```json
{
  "from": "aws_lambda_function.producer",
  "to": "aws_sqs_queue.jobs",
  "kind": "event",
  "label": "Publica mensagens"
}
```

Os endpoints precisam existir em `resources`; `users` representa o cliente externo. Recursos com várias instâncias exigem o índice exato, como `aws_lambda_function.consumer[2]`. As categorias são `request`, `event`, `data`, `dns`, `security` e `observability`. Rótulos explicam a relação. Essas conexões também ficam disponíveis no contexto do gerador Terraform.

`dependsOn` continua sendo uma dependência de criação do Terraform. Uma linha tracejada de uma Lambda para uma role IAM indica que a role precisa existir; não representa uma chamada da Lambda ao IAM.

A visão **Fluxo da aplicação** mostra ligações declaradas, com direção e rótulo. **Recursos e dependências** mostra o inventário completo, incluindo IAM, rede, subnets e auxiliares. Não há linhas entre serviços apenas por pertencerem a colunas ou famílias diferentes, nem uma VPC inventada em torno de S3/SQS.

Propostas antigas sem `connections` mostram apenas as dependências disponíveis. Peça ao consultor para atualizar a proposta com os fluxos, sem alterar os recursos, e revise a nova versão antes de aprovar.

## Leitura e navegação

- Selecione um nó para ver papel, endereço Terraform, conexões e dependências.
- Role a roda do mouse ou faça pinça no trackpad para dar zoom no ponto sob o cursor. Os botões de zoom também estão disponíveis.
- Arraste o fundo para mover o diagrama; use Shift + rolagem ou as barras de rolagem para navegar e o botão de enquadramento para voltar à visão geral.
- Em propostas densas, o desenho limita as linhas para manter a leitura; todas as dependências declaradas permanecem no detalhe do nó.
- Os ícones locais são os originais do pacote oficial AWS de 31/07/2026; a origem está em `apps/web/public/aws-icons/README.md`.

Validação: `pnpm test:diagrams` e `pnpm --filter @infrai/api test:architecture`.
