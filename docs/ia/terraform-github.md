# Código → arquitetura → Terraform AWS → pull request

**Atualização:** propostas com lista explícita `resources` usam o [gerador dinâmico assíncrono por IA](terraform-dinamico.md), inclusive ALB/ECS e outros tipos do provider AWS. As descrições de templates fixos abaixo se aplicam apenas à compatibilidade com propostas antigas sem essa lista.

## Uso

No consultor de um projeto de base existente, a seção **Terraform e GitHub** oferece três etapas:

1. Autorizar e clicar **Ler código do GitHub**. A API enfileira uma [inspeção assíncrona](inspecao-assincrona.md), fixa um commit SHA e indexa os arquivos elegíveis. Ao concluir, prepara uma mensagem para pedir análise AWS ao consultor; o usuário envia após conferir cobertura e arquivos.
2. Conversar com o GLM, revisar e **confirmar perfil e arquitetura**. Depois clicar **Gerar infra**. Com preços, o modelo escolhe serviços do catálogo; sem cotação, pode propor os recursos AWS permitidos com **custo não estimado**. O Terraform é gerado por templates controlados, não por execução de código do modelo. Veja [Terraform sem cotação](terraform-sem-cotacao.md).
3. Conferir todos os arquivos, marcar a aprovação e clicar **Aprovar arquivos e abrir PR**. É criado um PR em rascunho na branch `infrai/terraform-<generationId>`. Não há commit na branch principal, merge, apply ou deploy automático.

Suporte inicial escolhido: AWS EC2 (1–10 instâncias), RDS PostgreSQL (uma instância), S3 e CloudWatch Logs. A geração rejeita outros serviços/provedores e repositórios com Terraform existente. Não há conversão implícita de GCP/Azure para AWS.

O template `aws@2.0.0` gera HCL nativo em `infra/terraform/`: `main.tf` (provider), `variables.tf` e somente os arquivos dos serviços selecionados (`ec2.tf`, `rds.tf`, `s3.tf`, `cloudwatch.tf`). Inclui README, `.gitignore` e `.terraform.lock.hcl`. ECS ainda não tem template. Artefatos antigos em JSON continuam legíveis; após publicar a API, clique em **Gerar infra** novamente para obter a nova versão. Não há migration de banco para essa alteração.

## Limites importantes

- Até 1.000 arquivos elegíveis, 256 KB por arquivo e 20 MB por inspeção, sem o corte antigo de 900 bytes. Árvores truncadas ou acima de 20 mil entradas são rejeitadas. Cobertura e lacunas são exibidas; indexação não equivale a auditoria integral da codebase.
- Dependências de `package.json` são reduzidas aos nomes; scripts e URLs de registry não são enviados. `.env`, arquivos ocultos, credenciais, binários, symlinks, dependências vendorizadas e fixtures são excluídos. A filtragem é defensiva, não uma garantia de remoção de todo segredo; o usuário deve revisar os trechos.
- O resumo fica disponível em `consultar_projeto`; o GLM busca e lê arquivos por `buscar_codigo` e `ler_arquivo` enquanto a inspeção estiver válida. Não recebe installation tokens nem acesso direto ao GitHub.
- Snapshot e artefato expiram logicamente em sete dias. Os registros não são automaticamente apagados: a rotina de expurgo continua pendente.
- O Terraform exige variáveis explícitas de região, tamanho, rede e nomes. Não cria rede nem faz build/deploy da aplicação; não migra um banco existente. Serviços auxiliares podem acrescentar custos à estimativa do catálogo.
- `terraform fmt`, `terraform init -backend=false` e `terraform validate -json` são executados em diretório temporário isolado, somente com templates controlados. Todos os `.tf` são validados como um módulo, e o conteúdo formatado é salvo antes de calcular o hash de revisão. Nenhum arquivo do repositório é executado. A API não passa suas credenciais para esse processo; os arquivos temporários são removidos ao final. Uma validação por instância da API de cada vez.
- Validação sintática e de schema não equivale a `terraform plan` na conta real, nem certifica segurança, custos ou ausência de conflitos com infraestrutura existente. Não executamos apply.
- Workflows **já existentes** no repositório podem ser acionados pela criação de uma branch/PR; isso é avisado na confirmação. Nenhum workflow novo é criado pelo infrAI.

## GitHub App e deploy

Nas **Repository permissions**, configurar **Contents: Read and write** e **Pull requests: Read and write**; Metadata continua leitura. Aprovar a atualização das permissões nas instalações existentes. Não é necessário mudar callback ou webhook URL. A cada operação, a API emite token limitado a um único repositório, com leitura na inspeção e escrita apenas na publicação.

Publicar a API usando o Dockerfile atualizado (inclui Terraform 1.14.5) e atualizar o frontend. A API precisa de saída HTTPS para GitHub, registry.terraform.io e distribuição oficial do provider AWS. Localmente, disponibilizar `terraform` no PATH. Não há nova chave AWS ou variável obrigatória. Aplicar as migrations pendentes antes do deploy, incluindo a inspeção assíncrona e `20260926140000_unpriced_architecture` para arquiteturas sem cotação.

As permissões podem precisar de aprovação do administrador de uma organização; políticas do GitHub também podem impedir PRs em rascunho ou escritas pelo App. Erros não resultam em merge ou force push.

## Persistência e recuperação

Reutiliza `source_snapshots`, `infrastructure_plans`, `artifact_generations`, `generated_artifacts` e `repository_deliveries`. `SourceRepository` é o domínio da inspeção; `TerraformRepository` coordena artefatos e estado de entrega. Todo acesso HTTP verifica o proprietário do projeto e a instalação ativa. Uma arquitetura precisa estar confirmada por uma sessão do próprio usuário.

O pacote de arquivos é armazenado como JSON em `artifact_generations.validation_report.files`; `generated_artifacts.storage_key` usa `db://artifact-generations/<id>/validationReport/files`. Não é um ZIP nem um objeto já enviado ao Supabase Storage. O hash SHA-256 do conjunto revisado é obrigatório no endpoint de publicação.

Uma transação serializa gerações da mesma arquitetura/snapshot. A publicação usa claim atômico de entrega e retoma após três minutos se um processo morrer. O prazo da operação GitHub é de 90 segundos. A branch é determinística; antes de reutilizá-la, conferimos árvore e pai. Uma nova tentativa encontra o PR anterior, inclusive se ele já estiver fechado, sem reabri-lo ou duplicá-lo. Se a base mudar, gerar outro artefato; se alguém modificar a branch de entrega, a API não faz force push.

Há uma janela inevitável entre a última leitura da base e a criação do PR no GitHub; por isso o PR registra o SHA inspecionado e permanece em rascunho para revisão humana.

## Endpoints autenticados

- `POST /v1/projects/:projectId/terraform/inspect`: `{ consentToAnalyzeCode: true }`.
- `GET /v1/projects/:projectId/terraform/inspection`: inspeção vigente.
- `POST /v1/projects/:projectId/terraform/prepare`: `{ recommendationId }`.
- `GET /v1/projects/:projectId/terraform/latest`: último artefato e estado da entrega.
- `POST /v1/projects/:projectId/terraform/:id/publish`: `{ confirm: true, contentHash }`.

## Verificação

- `pnpm --filter @infrai/api test:terraform`: simula GitHub, cobre seleção/filtragem de arquivos, templates, aprovação, mudança de base, colisões e retomada de PR.
- `pnpm --filter @infrai/api test:terraform:db`: exige o banco PostgreSQL descartável documentado em [Integração GLM](integracao-glm.md), com URL exata em `AGENT_TEST_DATABASE_URL`; não acessa GitHub ou GLM reais.
- Não testar publicação usando repositórios de clientes sem autorização específica. Validação automatizada usa mocks para escritas externas.

Referências: [Git trees](https://docs.github.com/en/rest/git/trees), [Pull requests](https://docs.github.com/en/rest/pulls/pulls), [Arquivos Terraform](https://developer.hashicorp.com/terraform/language/files).
