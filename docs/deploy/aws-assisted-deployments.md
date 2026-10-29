# Implantação assistida na AWS

Para ativar uma instalação com API no Railway, siga o [passo a passo de AWS, identidade da API e ativação](aws-setup-step-by-step.md).

O painel **Deploys** de cada projeto gerencia conexões AWS, ambientes, planos de alterações, aprovação, execução e histórico de infraestrutura. O recurso fica desabilitado até o operador configurar o executor e aplicar a migration `20261028120000_aws_deployments`.

Esta entrega executa infraestrutura Terraform. Build/test da aplicação, publicação de imagens, promoção automática por commit, migrações de banco e health checks da aplicação ainda não fazem parte do pipeline. Para ECS, por exemplo, o pacote precisa receber uma imagem já publicada. O runner nunca instala nem executa scripts do repositório do usuário.

## Fluxo do usuário

1. Abra **Deploys** na conversa do projeto. Informe o ID da conta AWS, região e ARN de uma policy de execução criada/revisada pelo administrador dessa conta. A policy deve permitir apenas os serviços, recursos e `iam:PassRole` necessários ao pacote. O infrAI não escolhe `AdministratorAccess`.
2. Baixe e revise o template CloudFormation. Na própria conta/região, crie a stack com a capacidade de criar IAM roles nomeadas. Ela cria uma role com `ExternalId` exclusivo da conexão e um bucket privado, criptografado, versionado e com bloqueio de acesso público. Nenhuma chave permanente do usuário é recebida pelo infrAI.
3. Clique **Verificar acesso**. A API testa a delegação, a conta retornada e as proteções/região do bucket. Também exige que assumir a role sem `ExternalId` seja recusado.
4. Crie o ambiente com o nome exato desejado. Nome, conta e região não são alterados em um ambiente existente; outro destino exige outro ambiente. Cada ambiente usa `environments/<environmentId>/terraform.tfstate`.
5. Escolha um pacote validado e informe suas variáveis como JSON. A região é fixada pela conexão. O servidor cifra o snapshot dos arquivos e variáveis com AES-256-GCM, vinculado ao ambiente. Artefatos aceitos com erros não podem executar.
6. **Planejar implantação** executa `init` com backend remoto e `plan -out=tfplan`. O painel exibe endereços e ações, sem valores sensíveis. O plano salvo recebe SHA-256 e aprovação com validade de 15 minutos.
7. Para executar, digite o nome exato do ambiente. Exclusões e substituições também exigem reconhecimento do impacto nos dados. A API registra aprovador, horário e hash antes de iniciar a execução do plano salvo. Aprovar arquivos ou abrir PR não autoriza implantação.
8. **Planejar destruição** reutiliza o snapshot persistido no ambiente e usa `plan -destroy -out=tfplan`. Após revisão, aplica esse plano. A operação alcança os recursos gerenciados pelo estado, incluindo eventual exclusão de bancos/arquivos conforme as configurações e proteções dos recursos. O bucket de estado, a conexão e o histórico ficam preservados.

As políticas da AWS e proteções como `deletion_protection` podem impedir a operação; o infrAI não as desabilita automaticamente. Não existe promessa de destruição sem perda de dados nem rollback automático de infraestrutura.

## Executor do operador

Cada fase usa uma task Fargate efêmera na conta do operador do infrAI. A API apenas coordena; não executa Terraform conectado à AWS dentro do processo HTTP ou dos workers de geração.

Build da imagem, a partir da raiz:

```sh
docker build --target deployment-runner -t infrai-deployment-runner .
docker run --rm --network none \
  --mount "type=bind,source=$PWD/apps/api/test/deployment-runtime-validation.mjs,target=/runner/test/deployment-runtime-validation.mjs,readonly" \
  --entrypoint node infrai-deployment-runner /runner/test/deployment-runtime-validation.mjs
```

Publique a imagem no registry do operador e registre uma task definition ECS com **revisão explícita** e a imagem por **digest**. Use um único container chamado `runner`, usuário `node`, Linux, Fargate/`awsvpc`, pelo menos 1 vCPU/2 GiB e armazenamento efêmero. Não configure `taskRoleArn`, variáveis de ambiente, secrets, mounts nem modo privilegiado. O comando é `node /runner/dist/deployment-runner-main.js`. A execution role permite somente pull da imagem e escrita no log group; não é uma task role e suas credenciais não são expostas ao container.

O runner recebe apenas uma URL S3 assinada por 15 minutos, para buscar um manifesto exclusivo da execução. Esse manifesto contém arquivos, variáveis e credenciais STS temporárias da conta de destino, válidas por uma hora. O manifesto e os planos ficam cifrados em repouso no bucket privado do usuário. São dados sensíveis: não publicar URLs, manifests ou planos binários em logs ou Git. O objeto de entrada recebe delete marker ao final; suas versões antigas e os demais artefatos de execução expiram após sete dias. O estado não tem essa expiração.

A imagem contém Terraform 1.14.5 e o mirror do provider AWS 6.0.0. O subprocesso recebe ambiente explícito com apenas suas credenciais temporárias e as configurações necessárias ao Terraform. O provider é fixado, usa `allowed_account_ids`, o lockfile é somente leitura e a instalação usa o mirror. Nenhum serviço Nest, banco, Redis ou LLM é inicializado pelo runner.

## Configuração da API

Configure a identidade AWS do operador pela cadeia de credenciais do SDK, preferencialmente por workload identity/role. Uma hospedagem fora da AWS precisa de uma fonte de credenciais do operador compatível com essa cadeia; fornecer apenas o ARN da role não autentica a API. Não use credenciais de clientes como identidade da plataforma.

```dotenv
DEPLOYMENTS_ENABLED=true
DEPLOYMENT_PRINCIPAL_ARN=arn:aws:iam::111111111111:role/infrai-control-plane
DEPLOYMENT_RUNNER_REGION=sa-east-1
DEPLOYMENT_ECS_CLUSTER=infrai-executors
DEPLOYMENT_TASK_DEFINITION=arn:aws:ecs:sa-east-1:111111111111:task-definition/infrai-runner:1
DEPLOYMENT_SUBNETS=subnet-example1,subnet-example2
DEPLOYMENT_SECURITY_GROUPS=sg-example
DEPLOYMENT_ASSIGN_PUBLIC_IP=false
DEPLOYMENT_ENCRYPTION_KEY=<32 bytes aleatorios em base64>
```

Gere a chave com `openssl rand -base64 32`, mantenha-a no secret manager do operador e faça backup protegido. Perder ou trocar essa chave sem migrar os snapshots impede recuperar variáveis para novas operações e destruição. Ela deve ser idêntica em todas as réplicas da API. O recurso não possui rotação automática de chave.

A identidade da API precisa de:

- `sts:AssumeRole` para as roles de implantação conectadas;
- `ecs:DescribeTaskDefinition` com `Resource: "*"`, conforme o modelo IAM dessa ação, e `ecs:RunTask` na task definition fixada com condição de cluster;
- `ecs:DescribeTasks`, `ecs:ListTasks` e `ecs:StopTask` no cluster dedicado;
- `iam:PassRole` somente para a execution role ECS, condicionada a `ecs-tasks.amazonaws.com`;
- leitura/escrita do banco de controle via mecanismo já existente do infrAI.

O acesso S3 ocorre com a role assumida do cliente. As subnets precisam de saída para APIs AWS/registry da imagem. Com IP público desabilitado, configure NAT/endpoints apropriados; não há provisionamento automático dessa rede. A API precisa permanecer em execução para reconciliar progresso; o Fargate continua executando se a API reiniciar.

Antes de habilitar, aplique as migrations pelo procedimento habitual do ambiente e publique API/frontend. O backend de geração continua operando com o recurso desligado; a migration também é necessária para a proteção de exclusão de projetos.

## Integridade e recuperação

- Uma operação ativa por ambiente, protegida por transação e índice único parcial. Expiração/cancelamento de plano pendente libera o ambiente.
- A aprovação troca atomicamente o estado de `AWAITING_APPROVAL` para `APPLYING`; duas requisições não criam duas execuções.
- O backend S3 usa `use_lockfile=true`. Não há `-lock=false`, `-target`, `force-unlock`, `-auto-approve` nem regeneração implícita do plano aprovado.
- Um plano salvo aplica as mudanças planejadas e recusa um estado Terraform que se tornou incompatível. Alterações feitas diretamente na AWS e ainda não refletidas no estado exigem um novo planejamento; a validade curta não elimina drift externo.
- A coordenação reconcilia a cada 15 segundos, em lotes de até cem execuções com oito verificações simultâneas e cursor para percorrer toda a fila ativa. Os logs são mensagens de etapa; stdout/stderr bruto e atributos dos recursos não são enviados ao painel, pois podem conter segredos. Recursos alterados ficam no resumo do plano. Diagnósticos detalhados de provider ainda exigem investigação operacional segura.
- Se a resposta de `RunTask` se perder, o infrAI procura a task pelo identificador determinístico. Nunca repete `apply` automaticamente. `RECOVERY_REQUIRED` mantém o ambiente bloqueado; a API pode retomar a observação de uma task localizada.
- O ECS retém tasks encerradas por tempo limitado. Se a task não puder mais ser encontrada, o operador precisa investigar o ECS/CloudTrail, o relatório S3 e o estado remoto antes de resolver o registro de controle. Não há botão de desbloqueio forçado.
- Terraform tem prazo por comando e a coordenação solicita encerramento da task após 50 minutos. Interrupção pode deixar alterações parciais ou lock remoto: não remover o lock sem confirmar que o executor terminou.
- Um erro de `apply` marca o ambiente para revisão e mantém o snapshot usado, permitindo novo plano ou plano de destruição. Não há retry cego nem rollback de banco.
- Projetos com recursos, revisão pendente ou execução ativa não podem ser arquivados. Excluir projeto não destrói infraestrutura.
- As tabelas novas têm RLS e não permitem acesso direto por `anon`/`authenticated`; operações HTTP verificam o proprietário do projeto.

## Verificação

```sh
pnpm db:validate
pnpm check:repositories
pnpm --filter @infrai/api test:deployments
# Somente com o PostgreSQL descartável e sua URL explícita em AGENT_TEST_DATABASE_URL:
pnpm --filter @infrai/api test:deployments:db
pnpm typecheck
pnpm build
```

Os testes unitários simulam AWS/CLI e cobrem snapshots cifrados, autorização de execução, confirmação destrutiva, hash do plano, falhas antes/depois do despacho e isolamento do runner. Não equivalem a um ciclo real na AWS. `pnpm demo` permite revisar o painel com operações explicitamente simuladas e sem acesso à nuvem.

Verificação local desta entrega: migrations aplicadas em PostgreSQL 18 descartável; seis testes novos de persistência e sete de exclusão de projetos passaram; vinte testes novos do fluxo e quarenta e um de regressão passaram. Builds da API e do frontend, typecheck e verificação de repositories passaram. O navegador confirmou implantação/destruição simuladas, bloqueio por nome do ambiente e reconhecimento obrigatório das exclusões. A imagem Linux do executor foi construída; os vinte testes do fluxo também passaram dentro dela, sem rede. O teste `deployment-runtime-validation.mjs` confirmou com Terraform 1.14.5 e provider AWS 6.0.0 reais que o backend, o override de conta e a configuração do mirror são válidos, com zero erros/avisos. O ciclo em uma conta AWS real continua pendente.

Antes de disponibilizar o recurso para clientes, valide a migration em PostgreSQL descartável, a imagem Linux e um ciclo real `plan → approve → apply → plan destroy → approve → apply` em uma conta sandbox autorizada, incluindo falha parcial e revogação da role. Esses passos não devem usar contas de clientes como ambiente de teste.

Fontes: [delegação AWS e ExternalId](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_common-scenarios_third-party.html), [backend S3](https://developer.hashicorp.com/terraform/language/backend/s3), [planos salvos](https://developer.hashicorp.com/terraform/cli/commands/plan), [ECS RunTask](https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_RunTask.html).
