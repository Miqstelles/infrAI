# Diagramas de arquitetura

A tela abre em **Visão geral**, com os componentes principais da aplicação: entrada, CDN, balanceador, funções/serviços, filas e dados. Réplicas da mesma declaração Terraform aparecem em um único componente com a quantidade de instâncias. Funções de papéis distintos, como producer e consumer, continuam separadas. Selecionar um componente mostra suas instâncias e permite abrir cada recurso na visão completa.

**Todos os recursos** preserva o inventário completo: rede, subnets, IAM, certificados, observabilidade e auxiliares. Cada instância é um nó independente: uma função com `quantity: 4` aparece como `worker[0]` a `worker[3]`.

Quantidades de uma cotação são unidades de cobrança e nunca viram instâncias automaticamente. Se a proposta antiga não contém um inventário físico, o diagrama informa essa limitação.

## Fluxo e criação

`connections` descreve ligações explícitas da arquitetura, armazenadas neste formato:

```json
{
  "from": "aws_lambda_function.producer",
  "to": "aws_sqs_queue.jobs",
  "kind": "event",
  "label": "Publica mensagens"
}
```

A entrada das ferramentas da IA usa `target` no lugar de `to`; o servidor normaliza o campo. Novas propostas devem enviar `connections`, com todos os fluxos conhecidos. `[]` significa que o fluxo é desconhecido. Propostas antigas sem o campo continuam legíveis.

Os endpoints precisam existir em `resources`; `users` representa o cliente externo. Recursos com várias instâncias exigem o índice exato, como `aws_lambda_function.consumer[2]`. As categorias são `request`, `event`, `data`, `dns`, `security` e `observability`. Rótulos explicam a relação. Essas conexões também ficam disponíveis no contexto do gerador Terraform.

A visão geral mostra apenas o fluxo da aplicação (`request`, `event`, `data`), agrupando ligações equivalentes entre réplicas. Caminhos declarados que passam por auxiliares, como listeners e integrações, podem ser condensados entre os componentes principais; seus rótulos são preservados. DNS, TLS e observabilidade permanecem na visão completa.

`dependsOn` continua sendo uma dependência de criação do Terraform. Uma linha tracejada de uma Lambda para uma role IAM indica que a role precisa existir; não representa uma chamada da Lambda ao IAM. Não há linhas entre serviços apenas por pertencerem a colunas ou famílias diferentes, nem uma VPC inventada em torno de S3/SQS.

Sem conexões conhecidas, a visão geral continua disponível com os componentes agrupados e um aviso de fluxo ausente. Não é possível recuperar o tráfego apenas pelo inventário. Peça ao consultor para atualizar a proposta com os fluxos e revise a nova versão antes de aprovar.

## Leitura e navegação

- Selecione um nó para ver papel, instâncias/endereço Terraform, conexões e dependências.
- Role a roda do mouse ou faça pinça no trackpad para dar zoom no ponto sob o cursor. Os botões de zoom também estão disponíveis.
- Arraste o fundo para mover o diagrama; use Shift + rolagem ou as barras de rolagem para navegar e o botão de enquadramento para voltar à visão geral.
- As visões são enquadradas ao abrir ou alternar entre elas.
- Em propostas densas, o desenho limita as linhas para manter a leitura; todas as dependências declaradas permanecem no detalhe do nó.
- Os ícones locais são os originais do pacote oficial AWS de 31/07/2026; a origem está em `apps/web/public/aws-icons/README.md`.

Validação: `pnpm test:diagrams` e `pnpm --filter @infrai/api test:architecture`.
