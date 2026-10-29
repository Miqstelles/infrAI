# Ativação do deploy AWS: passo a passo

A migration `20261028120000_aws_deployments` já foi aplicada e verificada no banco de produção em 28/10/2026. Isso prepara o banco; API/frontend e executor ainda precisam ser publicados/configurados.

Há duas configurações: a **conta operadora do infrAI** hospeda o executor; a **conta do usuário** recebe os recursos do projeto e o estado Terraform. Os nomes abaixo são exemplos de instalação. Substitua IDs/ARNs pelos seus valores.

## 1. Preparar a conta operadora

Entre na AWS com um perfil administrativo da conta escolhida para o infrAI. Não execute os comandos de instalação usando a role de um cliente. Os comandos deste guia criam recursos e publicam imagens; os recursos podem gerar cobrança conforme o uso.

Nos exemplos, usamos `sa-east-1` e Linux ARM64. Mantenha região e arquitetura consistentes nos passos seguintes.

```sh
export INFRAI_AWS_REGION=sa-east-1
export INFRAI_AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export INFRAI_ECR_REGISTRY="$INFRAI_AWS_ACCOUNT_ID.dkr.ecr.$INFRAI_AWS_REGION.amazonaws.com"
```

## 2. Criar ECR e publicar a imagem do executor

Na raiz do repositório, com Docker e AWS CLI autenticados:

```sh
aws ecr create-repository --repository-name infrai-deployment-runner --region "$INFRAI_AWS_REGION"
aws ecr get-login-password --region "$INFRAI_AWS_REGION" |
  docker login --username AWS --password-stdin "$INFRAI_ECR_REGISTRY"
docker buildx build --platform linux/arm64 --target deployment-runner \
  -t "$INFRAI_ECR_REGISTRY/infrai-deployment-runner:v1" --push .
aws ecr describe-images --repository-name infrai-deployment-runner \
  --image-ids imageTag=v1 --query 'imageDetails[0].imageDigest' \
  --output text --region "$INFRAI_AWS_REGION"
```

Anote o digest retornado. A task precisa usar `.../infrai-deployment-runner@sha256:...`, não apenas `:v1`. Se optar por `linux/amd64`, configure a task como `X86_64`.

## 3. Criar cluster, logs e rede

```sh
aws ecs create-cluster --cluster-name infrai-executors --region "$INFRAI_AWS_REGION"
aws logs create-log-group --log-group-name /infrai/deployment-runner --region "$INFRAI_AWS_REGION"
aws logs put-retention-policy --log-group-name /infrai/deployment-runner \
  --retention-in-days 14 --region "$INFRAI_AWS_REGION"
```

Escolha subnets de uma VPC nessa região e um security group dedicado, sem regras de entrada. A saída precisa alcançar HTTPS das APIs AWS/S3/ECR e permitir a resolução DNS da VPC. Para subnets públicas, confirme a rota para Internet Gateway e use `DEPLOYMENT_ASSIGN_PUBLIC_IP=true`. Para subnets privadas, use `false` e configure NAT/endpoints necessários. O simples fato de existir uma subnet não garante conectividade.

Não crie um serviço ECS permanente para o runner: a API inicia tasks avulsas por operação.

## 4. Criar a execution role e registrar a task definition

Em **IAM → Roles → Create role**, selecione serviço AWS **Elastic Container Service → Elastic Container Service Task**. Exemplo de nome: `infraiRunnerExecutionRole`. A confiança é para `ecs-tasks.amazonaws.com`. Anexe a policy AWS `AmazonECSTaskExecutionRolePolicy`, usada pelo agente ECS para baixar a imagem e escrever os logs.

Crie uma task definition `infrai-deployment-runner` com este JSON, substituindo `CONTA_OPERADORA` e `DIGEST`:

```json
{
  "family": "infrai-deployment-runner",
  "requiresCompatibilities": ["FARGATE"],
  "networkMode": "awsvpc",
  "cpu": "1024",
  "memory": "2048",
  "runtimePlatform": {
    "cpuArchitecture": "ARM64",
    "operatingSystemFamily": "LINUX"
  },
  "executionRoleArn": "arn:aws:iam::CONTA_OPERADORA:role/infraiRunnerExecutionRole",
  "containerDefinitions": [
    {
      "name": "runner",
      "image": "CONTA_OPERADORA.dkr.ecr.sa-east-1.amazonaws.com/infrai-deployment-runner@DIGEST",
      "essential": true,
      "user": "node",
      "command": ["node", "/runner/dist/deployment-runner-main.js"],
      "logConfiguration": {
        "logDriver": "awslogs",
        "options": {
          "awslogs-group": "/infrai/deployment-runner",
          "awslogs-region": "sa-east-1",
          "awslogs-stream-prefix": "runner"
        }
      }
    }
  ]
}
```

Se salvar como `task-definition.json`, registre com `aws ecs register-task-definition --cli-input-json file://task-definition.json --region "$INFRAI_AWS_REGION"`.

**Não configure Task role.** Também não adicione variáveis, secrets, mounts, modo privilegiado ou outros containers à task. A execution role é distinta da Task role: ela não entrega credenciais da plataforma ao processo do runner. Anote o ARN completo retornado, incluindo a revisão, por exemplo `arn:aws:ecs:sa-east-1:CONTA_OPERADORA:task-definition/infrai-deployment-runner:1`.

## 5. Criar a identidade da API do infrAI

Como a API atual roda no Railway, apenas preencher um ARN de role não a autentica na AWS. O caminho compatível com o código atual é uma identidade técnica do operador que assume automaticamente a role de controle. Para uma instalação com federação já disponível, pode-se usar a cadeia de credenciais suportada pelo SDK em vez deste bootstrap.

1. Em **IAM → Users**, crie `infrai-api-bootstrap`, sem acesso ao console.
2. Crie a role `infrai-control-plane` com uma trust policy que permita `sts:AssumeRole` exclusivamente ao ARN desse usuário técnico.
3. Dê ao usuário técnico uma única permissão: `sts:AssumeRole` no ARN de `infrai-control-plane`.
4. A role de controle recebe as permissões abaixo. Configure a revisão real da task em `REVISAO`:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DescribeRunnerDefinition",
      "Effect": "Allow",
      "Action": "ecs:DescribeTaskDefinition",
      "Resource": "*"
    },
    {
      "Sid": "RunPinnedRunner",
      "Effect": "Allow",
      "Action": "ecs:RunTask",
      "Resource": "arn:aws:ecs:sa-east-1:CONTA_OPERADORA:task-definition/infrai-deployment-runner:REVISAO",
      "Condition": {
        "ArnEquals": {
          "ecs:cluster": "arn:aws:ecs:sa-east-1:CONTA_OPERADORA:cluster/infrai-executors"
        }
      }
    },
    {
      "Sid": "ObserveAndStopRunnerTasks",
      "Effect": "Allow",
      "Action": ["ecs:DescribeTasks", "ecs:StopTask"],
      "Resource": "arn:aws:ecs:sa-east-1:CONTA_OPERADORA:task/infrai-executors/*"
    },
    {
      "Sid": "DiscoverRunnerTasks",
      "Effect": "Allow",
      "Action": "ecs:ListTasks",
      "Resource": "*",
      "Condition": {
        "ArnEquals": {
          "ecs:cluster": "arn:aws:ecs:sa-east-1:CONTA_OPERADORA:cluster/infrai-executors"
        }
      }
    },
    {
      "Sid": "PassOnlyExecutionRole",
      "Effect": "Allow",
      "Action": "iam:PassRole",
      "Resource": "arn:aws:iam::CONTA_OPERADORA:role/infraiRunnerExecutionRole",
      "Condition": {
        "StringEquals": { "iam:PassedToService": "ecs-tasks.amazonaws.com" }
      }
    },
    {
      "Sid": "AssumeCustomerDeploymentRoles",
      "Effect": "Allow",
      "Action": "sts:AssumeRole",
      "Resource": "arn:aws:iam::*:role/infrai-*"
    }
  ]
}
```

O wildcard de conta no último statement permite conectar contas de usuários cujas roles tenham o prefixo gerado pelo infrAI; cada role de destino também precisa confiar na role do infrAI com o `ExternalId` correto. Para um piloto fechado, substitua `*` pelo ID da conta sandbox. `DescribeTaskDefinition` usa `Resource: "*"` porque essa ação não aceita restrição por ARN da task definition.

5. Crie a access key do usuário técnico. Armazene os valores somente nas variáveis privadas da API no Railway. Esse par pertence ao operador do infrAI; os usuários finais continuam conectando suas contas por delegação, sem entregar chaves permanentes. A role de controle pode assumir a role temporária de cada conexão.

## 6. Configurar a API no Railway

No projeto atual, ambiente **production**, serviço **@infrai/api**, adicione:

```dotenv
# Deixe false durante a preparação.
DEPLOYMENTS_ENABLED=false
DEPLOYMENT_PRINCIPAL_ARN=arn:aws:iam::CONTA_OPERADORA:role/infrai-control-plane
DEPLOYMENT_RUNNER_REGION=sa-east-1
DEPLOYMENT_ECS_CLUSTER=infrai-executors
DEPLOYMENT_TASK_DEFINITION=arn:aws:ecs:sa-east-1:CONTA_OPERADORA:task-definition/infrai-deployment-runner:REVISAO
DEPLOYMENT_SUBNETS=subnet-exemplo1,subnet-exemplo2
DEPLOYMENT_SECURITY_GROUPS=sg-exemplo
DEPLOYMENT_ASSIGN_PUBLIC_IP=true
DEPLOYMENT_ENCRYPTION_KEY=CHAVE_BASE64_GERADA_UMA_UNICA_VEZ

AWS_REGION=sa-east-1
AWS_ACCESS_KEY_ID=ACCESS_KEY_DO_USUARIO_TECNICO
AWS_SECRET_ACCESS_KEY=SECRET_KEY_DO_USUARIO_TECNICO
AWS_PROFILE=infrai-control-plane
AWS_CONFIG_FILE=/tmp/infrai-aws-config
```

Gere a chave de cifragem com `openssl rand -base64 32`. Guarde backup protegido: perder a chave impede abrir os snapshots usados em novas operações/destruição. Não a regenere a cada deploy.

Para o caminho de autenticação do passo 5, configure o **Start Command somente da API** como:

```sh
sh -c 'umask 077; printf "[profile infrai-control-plane]\nrole_arn = %s\ncredential_source = Environment\n" "$DEPLOYMENT_PRINCIPAL_ARN" > "$AWS_CONFIG_FILE"; exec node dist/main.js'
```

O comando cria um arquivo de configuração sem chaves, apenas com o ARN da role. O SDK usa o perfil e as credenciais do usuário técnico como origem para assumir a role de controle, renovando a sessão temporária. Não substitua o comando do worker, que continua iniciando `dist/worker-main.js`. Não configure `AWS_SESSION_TOKEN` com um token manual que vencerá e interromperá o serviço.

O SDK JavaScript instalado prioriza `AWS_PROFILE` quando ele e o par de variáveis de origem estão definidos; pode emitir um aviso sobre múltiplas fontes. Aqui isso é intencional: o perfil usa `credential_source = Environment`. Antes de abrir para usuários, confirme que a identidade efetiva é uma sessão de `infrai-control-plane`.

## 7. Publicar o código e habilitar

A migration já está em produção, mas os arquivos desta implementação ainda precisam entrar na release. Publique o código revisado da API e do frontend pelos canais habituais do projeto. A imagem do runner é publicada separadamente no ECR pelo passo 2.

Depois que a configuração estiver completa, altere `DEPLOYMENTS_ENABLED=true` no serviço da API e aguarde o deploy terminar com sucesso. Confira `/v1/health` e abra um projeto → **Deploys**. A tela deve mostrar conexões/ambientes, sem o aviso de configuração pendente.

## 8. Conectar uma conta sandbox pelo painel

Na conta AWS de teste, prepare uma policy de execução compatível com o pacote. Para o primeiro ciclo, prefira um pacote simples de S3 cujo nome de bucket comece com `infrai-sandbox-`; uma policy que permita `s3:*` apenas nesses buckets e objetos evita começar com uma arquitetura que exige EC2/RDS/IAM. O template da conexão acrescenta separadamente as permissões do bucket de estado.

No infrAI:

1. Abra **Deploys → Conectar uma conta AWS**.
2. Informe o ID da conta sandbox, a região e o ARN da policy de execução.
3. Baixe o template de conexão.
4. Na AWS sandbox, abra **CloudFormation → Create stack → Upload template file**. Revise os recursos/permissões e reconheça a criação de IAM roles nomeadas.
5. Aguarde `CREATE_COMPLETE`.
6. Volte ao infrAI e clique **Verificar acesso**.

Esse processo será repetido por cada usuário em sua própria conta. O usuário não configura ECS, ECR ou as variáveis internas do Railway.

## 9. Validar o ciclo completo

1. Crie um ambiente com um nome de teste escolhido por você.
2. Selecione um pacote Terraform validado e preencha as variáveis requeridas.
3. Clique **Planejar implantação** e aguarde o plano.
4. Confira conta, ambiente e recursos; digite o nome do ambiente para aprovar.
5. Aguarde a execução concluir e confirme o recurso na AWS sandbox.
6. Clique **Planejar destruição**; confira os recursos listados.
7. Reconheça o impacto nos dados, digite o nome do ambiente e execute.
8. Confirme na AWS que os recursos gerenciados foram removidos. O bucket de estado e o histórico permanecem.

Esta versão gerencia infraestrutura. O build e a publicação automática do código da aplicação são outra etapa do CI/CD.

Referências: [ECR: publicar imagens](https://docs.aws.amazon.com/AmazonECR/latest/userguide/docker-push-ecr-image.html), [Fargate: parâmetros da task](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task_definition_parameters.html), [IAM para ECS](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/security_iam_id-based-policy-examples.html), [assumir role com perfil e credential_source](https://docs.aws.amazon.com/sdkref/latest/guide/feature-assume-role-credentials.html).
