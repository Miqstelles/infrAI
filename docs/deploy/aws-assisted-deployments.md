# Implantação assistida na AWS

O painel **Deploys** permite planejar, aprovar, aplicar e destruir a infraestrutura na conta AWS conectada pelo usuário. A API e um worker dedicado continuam no Railway. O infrAI não precisa de conta AWS, IAM user, access key, ECS, ECR ou Fargate próprios.

Siga o [passo a passo de configuração](aws-setup-step-by-step.md). Para login comum no console, use [a autorização por código temporário](aws-console-login.md), que descobre a conta e prepara a delegação OIDC sem entrada manual de ID ou senha no infrAI. Para organizações com IAM Identity Center, há a opção de [conectar por AWS SSO](aws-sso.md), escolhendo conta/perfil após login no site da AWS. A conexão manual com role/OIDC continua disponível.

## Fluxo

1. O usuário informa conta AWS, região e ARN de uma policy de execução compatível com o pacote Terraform.
2. O infrAI gera um template CloudFormation para essa conexão. O template configura um provedor OIDC, uma IAM role e um bucket privado de estado. Não cria computação, rede ou executor na AWS do usuário.
3. A role confia no emissor público do infrAI e restringe `aud` e `sub` ao projeto e à conexão exatos. A API testa também que outra conexão é recusada. Um provedor OIDC já criado na mesma conta pode ser reutilizado pelo parâmetro `OidcProviderAlreadyExists=true`.
4. O usuário cria um ambiente nomeado, escolhe um pacote validado e informa as variáveis. A região é fixada pela conexão. Arquivos e variáveis são cifrados com AES-256-GCM, vinculados ao ambiente.
5. A API salva a execução e a mensagem de outbox na mesma transação. Redis recebe somente IDs. O worker separado recebe o trabalho, faz uma claim atômica e obtém credenciais temporárias pela API AWS `AssumeRoleWithWebIdentity`, sem credenciais AWS prévias do infrAI.
6. Cada fase roda em um subprocesso Node/Terraform com diretório temporário e ambiente explícito. O subprocesso não recebe as variáveis de banco, Redis, GitHub, LLM ou a chave de assinatura OIDC do worker. O serviço de implantação processa uma fase por vez; capacidade adicional usa réplicas separadas.
7. `plan -out=tfplan` gera um plano salvo com SHA-256. O painel exibe endereços e ações, sem valores sensíveis. A aprovação vale por 15 minutos e exige o nome exato do ambiente. Exclusões e substituições exigem reconhecimento do impacto nos dados.
8. A aprovação cria outra mensagem de outbox com novo ID. O worker aplica somente o plano salvo e confere seu hash. Gerar Terraform ou aprovar um PR não autoriza `apply`.
9. A destruição reutiliza o snapshot do ambiente, gera `plan -destroy -out=tfplan` e exige nova aprovação. Apenas os recursos gerenciados pelo estado são alcançados. Estado, conexão e histórico são preservados.

A interface segue o padrão de configuração por ambiente, Plan, revisão, Apply/Destroy e logs documentado pelo StackGen. A hospedagem do worker no Railway é uma decisão do infrAI; a documentação do StackGen não foi usada como evidência de seu backend interno.

## Identidade e estado

A API publica, sem autenticação, somente:

- `/v1/deployments/oidc/.well-known/openid-configuration`;
- `/v1/deployments/oidc/jwks.json`.

Não existe endpoint público de emissão de tokens. A chave privada RSA permanece em segredo na API e no worker. Tokens são RS256, duram dois minutos e usam um subject sem dados pessoais, específico do projeto/conexão. AWS valida assinatura, issuer, audience e subject antes de devolver a sessão temporária. O emissor HTTPS precisa ser estável e acessível pela AWS.

O bucket da conexão usa criptografia, versionamento, bloqueio público e recusa transporte sem TLS. Cada ambiente usa `environments/<environmentId>/terraform.tfstate` com `use_lockfile=true`. Planos e manifests são dados sensíveis: ficam no bucket privado em `runs/<runId>/<phase>/`, não no Git ou nos logs. O manifesto usado pelo subprocesso contém somente o snapshot daquela execução e credenciais STS temporárias; a URL de leitura dura 15 minutos e não entra no Redis. Os artefatos de execução e versões antigas expiram após sete dias; o estado não recebe essa expiração.

O template protege a própria role, o bucket e o objeto de estado contra exclusão durante o Terraform. O provedor OIDC é retido ao excluir a stack, pois outras conexões da conta podem compartilhá-lo. A remoção desse provedor deve ser feita pelo dono da conta após verificar os vínculos restantes.

## Isolamento e limites

O worker é um serviço separado da API e dos workers de geração, com um subprocesso por fase, ambiente reduzido e arquivos temporários removidos ao fim. Isso não é uma VM por usuário. Apenas pacotes gerados e validados pelo infrAI são aceitos: arquivos arbitrários do repositório, módulos externos, provisioners, data sources e funções de leitura de arquivo não são permitidos. O provider AWS e o Terraform são fixados e instalados por mirror, com lockfile somente leitura.

O código da aplicação não é executado pelo runner. Build, publicação de imagem, promoção automática por commit, migração de dados e health check da aplicação continuam fora desta entrega. O pacote precisa receber uma imagem já publicada quando sua arquitetura a exigir.

## Concorrência, recuperação e encerramento

- Uma execução ativa por ambiente, com índice único parcial e transações protegidas por projeto.
- Redis pode reenviar mensagens. A claim persiste o início antes de qualquer processo Terraform, e a mesma fase nunca é executada novamente por uma redelivery, mesmo após expirar o heartbeat.
- Cada aprovação cria novo `queueJobId`, invalidando entregas antigas do plano. Falha de fila nunca converte uma execução iniciada em uma autorização para repeti-la.
- Heartbeat a cada dez segundos; o worker interrompe o grupo do subprocesso se não conseguir renovar sua posse por mais de trinta segundos. A API detecta heartbeat antigo e mantém `RECOVERY_REQUIRED` até confirmar o relatório ou o encerramento.
- Um relatório S3 válido pode concluir a execução após reinício da API. Sem relatório e sem confirmação de encerramento, o ambiente permanece bloqueado para evitar dois applies.
- SIGTERM/SIGINT e o limite de cinquenta minutos encerram o grupo de processos do job, inclusive processos filhos. Interrupção pode deixar alterações parciais ou lock remoto. Não há `force-unlock`, retry cego ou rollback automático.
- As mensagens do painel são logs de etapa; stdout/stderr bruto do provider pode conter segredos e não é enviado ao painel.
- O plano salvo recusa estado Terraform incompatível; drift feito diretamente na AWS e ainda não refletido no estado requer novo planejamento.
- Projetos com recursos, revisão pendente ou operação ativa não podem ser arquivados. Excluir projeto não destrói infraestrutura.

## Banco e compatibilidade

A migration inicial `20261028120000_aws_deployments` já foi aplicada em produção. A complementar `20261028230000_deployment_oidc_worker`, também aplicada em produção nesta alteração, acrescenta issuer, IDs de fila/execução, heartbeat e encerramento, além da fila `deployment` na outbox. Não remove histórico nem altera o estado AWS. Conexões antigas precisam autorizar o novo template OIDC e verificar novamente; execuções legadas não são retomadas automaticamente.

As tabelas têm RLS e negam acesso direto a `anon` e `authenticated`. A API verifica propriedade do projeto em cada operação. API, worker de implantação e worker de geração precisam ser atualizados para reconhecer a nova fila antes da ativação.

## Verificação

```sh
pnpm db:validate
pnpm check:repositories
pnpm --filter @infrai/api test:deployments
# PostgreSQL e Redis descartáveis, com URLs explícitas e protegidas nos testes:
pnpm --filter @infrai/api test:deployments:db
pnpm typecheck
pnpm build
```

A suíte inclui descoberta/JWKS, assinatura RS256, isolamento do subject, confirmação destrutiva, hash/snapshot, ambiente do subprocesso, encerramento do processo e claims concorrentes. A integração com PostgreSQL/Redis cobre o ciclo plan/apply/destroy e redeliveries com a fronteira AWS simulada. Um ciclo em conta AWS real precisa de autorização/configuração de uma sandbox do usuário.

Fontes: [StackGen Plan & Deploy](https://docs.stackgen.com/docs/concepts/iac/plan-and-deploy-saas), [AWS OIDC](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers_create_oidc.html), [AssumeRoleWithWebIdentity](https://docs.aws.amazon.com/STS/latest/APIReference/API_AssumeRoleWithWebIdentity.html), [backend S3](https://developer.hashicorp.com/terraform/language/backend/s3).
