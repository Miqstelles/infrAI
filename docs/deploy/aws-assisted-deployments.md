# Deploy na AWS pelo infrAI

Conecte a conta AWS, clique em **Fazer deploy** e acompanhe o resultado no painel. O infrAI usa o pacote Terraform validado mais recente por padrão e cria o ambiente `principal` quando ainda não houver um ambiente na conta selecionada. Com mais de um destino possível, escolha a conta ou o ambiente. Variáveis obrigatórias sem valor salvo precisam ser preenchidas. O clique autoriza aplicar o plano salvo com criações e atualizações. Exclusões, substituições e remoções do estado exigem revisão explícita.

Em **Opções avançadas**, escolha **Site estático** para incluir o build e a publicação no mesmo deploy. Quando a publicação for concluída, o painel mostra **Abrir site**. O plano manual continua disponível na configuração do ambiente.

Quando o Terraform define uma Lambda Node.js com `s3_bucket` e `s3_key` ligados às variáveis do pacote, o infrAI fixa o código da codebase ou o commit do repositório conectado. O CodeBuild compila os handlers e gera o ZIP antes do plano. O infrAI cria o bucket S3 privado na região da conexão, envia o pacote com criptografia e fornece as variáveis ao Terraform. Na aplicação, o executor confere o SHA-256 registrado no plano. O scaffold Hono usa o adaptador Lambda durante o build e continua com seu ponto de entrada HTTP no repositório.

Antes de planejar, o infrAI inclui a permissão `lambda:InvokeFunction` em integrações proxy do API Gateway com referência direta à Lambda, quando a integração precisa dessa permissão. O `source_arn` limita a invocação à API integrada. O recurso entra no plano, no snapshot e no fluxo de remoção do ambiente.

Para pacotes ECS com uma tarefa, uma variável de imagem e um ECR declarado, o infrAI fixa o código da aplicação e prepara apenas o repositório ECR aprovado antes do build. O CodeBuild usa o Dockerfile da raiz ou gera um para um projeto Node.js com `package-lock.json` e scripts `build` e `start`. O build publica a imagem Linux x86-64 no ECR com uma role temporária limitada àquele repositório. O plano completo fixa a imagem pelo digest, que é conferido antes da aplicação. O destroy da infraestrutura inclui as imagens do repositório gerenciado quando o Terraform não definiu `force_delete` explicitamente.

No plano de execução, o infrAI adapta as descrições de grupos e regras de segurança ao conjunto de caracteres aceito pela AWS. Para um serviço ECS gerenciado com referências diretas, o plano também pode incluir a policy de execução restrita ao repositório ECR e aos grupos de logs referenciados. Para sub-redes públicas declaradas por `count`, o plano associa as sub-redes à tabela pública da mesma VPC quando a topologia indica uma única rota pelo Internet Gateway. O serviço aguarda as dependências adicionadas e, por padrão, a estabilização das tarefas.

## Publicação de frontend estático

`POST /v1/projects/:projectId/deployments/deploy` registra o proprietário que autorizou o deploy em `auto_deploy_by` e salva um snapshot cifrado. Para a opção de site estático, também fixa o commit do frontend. O worker prepara o código da conexão GitHub autorizada ou da codebase gerada. O código completo usado no build é diferente da inspeção seletiva/sanitizada utilizada pela IA. Nenhum build ocorre na API ou no worker com credenciais do infrAI.

O build roda em um projeto temporário CodeBuild, sem modo privilegiado e com uma role limitada à leitura do arquivo de origem e escrita do ZIP compilado e dos logs privados daquela execução. O build não recebe a delegação AWS do Terraform, tokens GitHub, banco, Redis ou chaves OIDC. O projeto e a role temporários são removidos ao encerrar a tentativa. CodeBuild e armazenamento geram cobrança conforme o uso na conta conectada.

O runner compila antes de aplicar infraestrutura. O SHA-256 do resultado fica salvo em `site_build_hash`; o apply confere esse hash antes de publicar. Após salvar o plano, uma transação muda para `APPLYING` e cria uma nova mensagem de outbox apenas quando o clique autorizou publicação e nenhuma ação é `delete` ou `forget`. Substituições e destruição continuam exigindo revisão e confirmação explícita. O fluxo manual de plano/aprovação permanece disponível.

Após o apply, o runner identifica no estado o bucket S3 ligado à origem CloudFront. Recusa destinos ambíguos e o próprio bucket de estado. Publica assets antes dos HTMLs, preserva objetos antigos, invalida o cache, aguarda a distribuição e a invalidação e verifica a URL com HTTP antes de salvar `site_url` e concluir. Uma falha após o apply mantém `needsReview`; não significa que a infraestrutura foi revertida.

## Compatibilidade e limites da publicação

- HTML estático, Vite e projetos com um comando de build e saída estática. Next.js precisa de exportação estática (`output: 'export'`). Aplicações que precisam de servidor não são convertidas automaticamente em sites estáticos.
- Comando, pasta do frontend e pasta de saída podem ser ajustados em Opções de build. Valores usados no ambiente são reutilizados em atualizações; o usuário pode sobrescrevê-los.
- Monorepos usam o gerenciador declarado em `packageManager`, instalam dependências na raiz do workspace e compilam o único frontend detectado. Codebases pnpm geradas sem lockfile criam o lockfile durante o build, em vez de usar npm para dependências `catalog:`.
- Na codebase gerada sem backend, o arquivo enviado ao build configura React Router como SPA (`ssr: false`), com saída em `build/client`. Os templates `.env.schema`/`.env.example` entram somente no build; arquivos `.env` reais e templates na saída pública continuam excluídos. Repositórios importados com SSR precisam declarar seu modo estático explicitamente.
- Um bucket S3 e uma distribuição CloudFront no pacote. O domínio padrão `*.cloudfront.net` é a URL verificada. Domínios próprios continuam pertencendo à configuração da infraestrutura.
- Origem GitHub: commit fixado, ZIP de até 20 MB, até 2.000 arquivos e 60 MB descompactados; limite de 10 MB por arquivo. Codebases geradas mantêm o limite de 4 MB. Links simbólicos não são copiados para a saída; arquivos de ambiente, chaves e caminhos inseguros são excluídos.
- O CodeBuild usa Node.js 22, imagem `aws/codebuild/standard:7.0`, até 20 minutos de build e cinco de fila. Dependências privadas que exigem credenciais adicionais ainda precisam de uma integração específica.
- Nenhuma limpeza de objetos antigos do site é executada. Uma publicação interrompida pode deixar assets novos ou HTMLs parcialmente atualizados. A recuperação exige inspeção, não um retry cego de apply.
- Encerramento abrupto do subprocesso pode impedir a limpeza dos recursos temporários de build. Eles usam o nome `infrai-build-<runId>` e a tag `infrai-run`; o build tem timeout próprio. Revise esses recursos quando uma execução ficar em recuperação.

## Configuração e atualização dos serviços

A migration `20261114020000_static_site_deployments` adiciona somente `auto_deploy_by`, `site_url` e `site_build_hash`. Antes de atualizar API/worker, aplique-a com `pnpm db:migrate:deploy` após o preflight habitual. Não é aplicada automaticamente em produção pelo código.

O deployment worker passa a precisar de `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY_BASE64` e `GITHUB_API_VERSION` para obter o arquivo do repositório autorizado. São configurações do processo confiável, nunca do subprocesso de build.

A policy de execução escolhida ao conectar a AWS precisa permitir as operações do Terraform, publicação S3, `cloudfront:CreateInvalidation`, `cloudfront:GetInvalidation`, `cloudfront:GetDistribution` e gerenciamento do build:

- CodeBuild: `CreateProject`, `DeleteProject`, `StartBuild`, `BatchGetBuilds`, `StopBuild`, limitados aos projetos `infrai-build-*` da conta/região.
- IAM: `CreateRole`, `TagRole`, `PutRolePolicy`, `DeleteRolePolicy`, `DeleteRole` nas roles `infrai-build-*`, e `PassRole` limitado a essas roles com `iam:PassedToService=codebuild.amazonaws.com`.
- S3: leitura e escrita em `runs/<runId>/site/` no bucket privado de estado, além das permissões do backend. A role do build recebe somente os dois objetos específicos daquela execução.

Uma policy sem IAM, como PowerUserAccess, não é suficiente para criar a role isolada. O infrAI não troca silenciosamente a policy escolhida por AdministratorAccess.

## Logs e travamentos

O Railway recebe eventos de recebimento, início, etapa e conclusão com `runId`/IDs da fila. O painel acompanha progresso salvo no S3 e erros categorizados. Quando o `terraform apply` falha, a tela de deploy exibe os diagnósticos filtrados na execução, com os valores sensíveis do plano ocultados. A saída bruta do Terraform e do build pode conter segredos e fica fora do painel e do Railway. Os logs completos do build ficam cifrados no bucket privado da própria conta, em `runs/<runId>/site/logs/`, com um link para o console S3 no histórico; seguem a expiração de sete dias dos artefatos. O backend S3 usa `allowed_account_ids`; o argumento incompatível `expected_bucket_owner` foi removido do comando Terraform (as chamadas SDK S3 continuam verificando `ExpectedBucketOwner`).

O pool PostgreSQL tem limites de conexão/consulta e TCP keepalive, evitando espera indefinida por conexão. Isso limita o travamento observado antes da claim, sem afirmar que a causa histórica da conexão presa foi provada.

O manifesto serializa somente `accessKeyId`, `secretAccessKey` e `sessionToken`, sem metadados mutáveis do SDK. Falhas ao buscar ou validar a entrada são comunicadas pelo runner ao worker por IPC com códigos permitidos (`RUNNER_INPUT_INVALID`, `RUNNER_MANIFEST_UNAVAILABLE`, `PLAN_MISMATCH`), sem incluir valores ou URLs assinadas. Como esses erros ocorrem antes da execução, o worker grava a falha específica no histórico. Falhas posteriores continuam usando relatório S3 e recuperação, sem liberar retry cego de apply.

O destino S3 dos logs do CodeBuild é enviado como `bucket/prefix`, sem barra final. A criação do projeto aguarda por até um minuto somente quando a AWS informa que ainda não consegue assumir a role IAM recém-criada; erros de configuração não são repetidos. Falhas do CodeBuild registram etapa e código categorizado no Railway, e o painel mostra a última mensagem específica da operação.

## Fluxo manual de infraestrutura

### Destruição de um site publicado

O plano `DESTROY` usa o snapshot implantado e não executa build nem aplica a regra de recursos que devem permanecer após uma publicação. Para sites com um único bucket versionado no estado, o planejamento lista as versões e os marcadores de exclusão sem remover objetos. O inventário fica cifrado em `runs/<runId>/plan/site-destruction.json`; sua soma SHA-256 entra como uma variável interna no plano Terraform salvo, vinculando os arquivos revisados ao hash aprovado. O histórico mostra as contagens e o link para revisão privada no console S3.

A limpeza só é habilitada no manifesto de execução de uma fase `apply` de `DESTROY` que já tenha `approvedBy` e `approvedAt`. A API continua exigindo o nome exato do ambiente e reconhecimento do impacto nos dados. Depois de conferir o hash do plano salvo, o runner verifica o inventário, o proprietário esperado, a versão do estado e se o conjunto de versões do bucket permanece igual. Mudanças exigem novo plano; não há limpeza antes da confirmação.

São removidos somente os `VersionId` imutáveis revisados, em lotes de até 1.000, antes de aplicar o plano salvo. Versões sem ID imutável, retenção, MFA Delete ou erros de permissão bloqueiam o fluxo sem bypass. O limite é de 10.000 versões/marcadores por plano. O bucket de estado é recusado como destino em todas as etapas. O Terraform mantém `force_destroy=false`, de modo que conteúdo novo não aprovado impede a remoção do bucket em vez de ser apagado implicitamente. Uma interrupção após a limpeza pode deixar uma destruição parcial e exige revisão do estado.

A policy da conexão precisa de `s3:ListBucketVersions`, `s3:GetBucketVersioning` e `s3:DeleteObjectVersion` no bucket do site. As regras de proteção do bucket privado de estado permanecem intactas. Referências: [ListObjectVersions](https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectVersions.html), [DeleteObjects](https://docs.aws.amazon.com/AmazonS3/latest/API/API_DeleteObjects.html).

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

O painel de Deploys mostra o Terraform plan direto na execução. A saída filtrada ou os diagnósticos do planejamento ficam no prefixo privado `plans/`, separado da expiração do arquivo executável em `runs/`. Execuções antigas também podem mostrar um resumo a partir do histórico quando a saída textual estiver indisponível.

O template protege a própria role, o bucket e o objeto de estado contra exclusão durante o Terraform. O provedor OIDC é retido ao excluir a stack, pois outras conexões da conta podem compartilhá-lo. A remoção desse provedor deve ser feita pelo dono da conta após verificar os vínculos restantes.

## Isolamento e limites

O worker é um serviço separado da API e dos workers de geração, com um subprocesso por fase, ambiente reduzido e arquivos temporários removidos ao fim. Isso não é uma VM por usuário. Apenas pacotes gerados e validados pelo infrAI são aceitos: arquivos arbitrários do repositório, módulos externos, provisioners, data sources e funções de leitura de arquivo não são permitidos. O provider AWS e o Terraform são fixados e instalados por mirror, com lockfile somente leitura.

Os builds do frontend, da Lambda e do ECS rodam no CodeBuild isolado. A implantação usa o plano salvo e a aprovação exigida pela operação. O fluxo manual de Terraform aceita um endereço de imagem já publicada.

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

As tabelas têm RLS e negam acesso direto a `anon` e `authenticated`. A API verifica propriedade do projeto em cada operação. API, worker de implantação e worker de geração precisam ser compatíveis com a fila antes da ativação.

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
