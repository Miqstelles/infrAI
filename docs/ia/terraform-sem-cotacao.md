# Terraform sem cotação

**Atualização:** o consultor agora propõe `resources` com tipos, nomes, quantidades e dependências para [geração dinâmica assíncrona de HCL](terraform-dinamico.md). O limite de quatro serviços abaixo descreve apenas propostas antigas sem `resources`, mantidas por compatibilidade. Novas propostas podem incluir ALB, ECS, rede, IAM e outros recursos do provider AWS fixado.

A geração AWS não depende mais da disponibilidade de preços. Há dois caminhos:

- `propor_plano`: continua calculando e revalidando preços do catálogo na confirmação.
- `propor_arquitetura_sem_custo`: devolve uma proposta com `quote: null` e `pricingStatus: UNESTIMATED`. Não cria preços, serviços de catálogo ou recursos externos.

Ambos exigem o botão de confirmação no consultor. Depois, o usuário gera os arquivos, revisa o conteúdo e aprova separadamente a abertura de PR. Nenhum apply é executado.

## Arquitetura sem preço

O contrato aceita somente AWS: `amazon-ec2` (1–10 instâncias), `amazon-rds-postgresql`, `amazon-s3` e `amazon-cloudwatch` (um recurso de cada). Não aceita duplicatas. As quantidades são contagens de recursos, não unidades de cobrança como GB/mês. Integrações existentes ou serviços fora desses templates precisam ser descritos nas premissas e não são migrados automaticamente.

Na confirmação, a API revalida o contrato, verifica dono/projeto/draft, e grava atomicamente perfil, recomendação e alternativa. A alternativa guarda `estimatedMonthlyCost = NULL` e o documento `architectureSpec` com os recursos aprovados. Não há `InfrastructureItem` com preço fictício: esses registros continuam exclusivos das alternativas cotadas.

A geração lê a especificação persistida da recomendação confirmada, nunca uma arquitetura arbitrária enviada ao endpoint de geração. Mantém inspeção vigente, verificação de repositório, validação Terraform, templates controlados e aprovação de PR por hash.

O consultor, dashboard, detalhe da recomendação e README gerado mostram **Custo não estimado**. Não há indicador de adequação ao orçamento para alternativas sem cotação.

## Atualização

1. Aplicar `20260926140000_unpriced_architecture` com `pnpm db:migrate:deploy`, usando a conexão do ambiente correto. A migration preserva preços e recomendações existentes; não executa seed.
2. Publicar API e frontend compatíveis juntos. Executar `pnpm db:generate` no build.
3. Na conversa anterior, pedir uma nova proposta: o histórico não é convertido automaticamente. O atalho “Preparar pedido de arquitetura sem cotação” preenche a mensagem para revisão e envio.
4. Revisar e clicar em “Aprovar arquitetura sem estimativa de custo”; depois “Gerar infra”. O formato é HCL nativo: `main.tf`, `variables.tf` e arquivos por serviço aprovado (`ec2.tf`, `rds.tf`, `s3.tf`, `cloudwatch.tf`). A seção de geração mostra separadamente se o código está disponível e se a proposta da conversa foi confirmada, com atalho para a revisão. Gerar infra não provisiona recursos na nuvem.

O catálogo continua sendo uma consulta ao banco dentro do turno do chat, não um job em background. A ausência de preços não é resolvida esperando nem usando o seed de demonstração em produção.
