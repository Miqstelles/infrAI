# Ativar deploy AWS sem uma conta AWS do infrAI

A API e o worker rodam no Railway. O usuário autoriza a própria conta AWS; nela ficam os recursos do projeto e o bucket de estado. Não é necessário criar conta AWS do infrAI, ECS, ECR, Fargate, VPC ou usuário IAM técnico para executar Terraform.

## 1. Preparar as migrations e a release

As migrations `20261028120000_aws_deployments` e `20261028230000_deployment_oidc_worker` já foram aplicadas e verificadas no banco de produção desta instalação. Em outros ambientes, aplique as migrations com `pnpm db:migrate:deploy`, apontando `DIRECT_URL` ao banco correto, após conferir o status. Não use reset, seed ou `migrate dev` em produção.

Publique o código revisado da API, frontend e worker de geração. Mantenha o recurso desabilitado até concluir os passos seguintes.

## 2. Definir o emissor público e gerar a chave OIDC

Use uma URL HTTPS estável da API, terminando em `/v1/deployments/oidc`. Exemplo com o domínio atual:

```dotenv
DEPLOYMENT_OIDC_ISSUER=https://infraiapi-production.up.railway.app/v1/deployments/oidc
```

A AWS precisa acessar essa URL publicamente, sem login. Mudar o emissor posteriormente exige atualizar a confiança das conexões existentes.

Gere um par RSA para assinatura, fora do repositório:

```sh
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out /tmp/infrai-oidc-private.pem
openssl base64 -A -in /tmp/infrai-oidc-private.pem
```

Armazene a saída base64 como variável privada `DEPLOYMENT_OIDC_PRIVATE_KEY_BASE64`. Guarde backup protegido da chave, não a publique nem a coloque no Git. API e worker precisam usar a mesma chave. A implantação atual publica uma chave ativa; trocar a assinatura exige uma janela de rotação planejada considerando tokens/caches existentes.

## 3. Definir a chave de cifragem dos snapshots

Se a instalação já tem `DEPLOYMENT_ENCRYPTION_KEY`, mantenha seu valor. Para uma instalação nova:

```sh
openssl rand -base64 32
```

Guarde essa saída como `DEPLOYMENT_ENCRYPTION_KEY` e mantenha backup protegido. Ela cifra variáveis e arquivos usados em novas implantações e destruição. Não a gere novamente a cada deploy.

## 4. Configurar a API no Railway

No serviço **@infrai/api**, configure:

```dotenv
DEPLOYMENTS_ENABLED=false
DEPLOYMENT_OIDC_ISSUER=https://SUA_API/v1/deployments/oidc
DEPLOYMENT_OIDC_PRIVATE_KEY_BASE64=CHAVE_RSA_BASE64
DEPLOYMENT_ENCRYPTION_KEY=CHAVE_BASE64_DE_32_BYTES
```

O Start Command da API permanece `node dist/main.js`. Não é necessário configurar `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_PROFILE` ou role operadora para esse fluxo.

Depois do deploy da API, abra estas URLs:

```text
https://SUA_API/v1/deployments/oidc/.well-known/openid-configuration
https://SUA_API/v1/deployments/oidc/jwks.json
```

A primeira retorna issuer/JWKS e metadados. A segunda retorna somente a chave pública RSA. Elas devem responder HTTP 200 mesmo enquanto o deploy de projetos está desabilitado, desde que a identidade OIDC esteja configurada. Não há endpoint público para emitir tokens.

## 5. Configurar o worker dedicado no Railway

No mesmo projeto/ambiente, crie um serviço para implantação usando o mesmo repositório e Dockerfile da API, com Start Command:

```sh
node dist/deployment-worker-main.js
```

Use as mesmas referências de `DATABASE_URL`, `REDIS_URL` e `QUEUE_PREFIX` dos demais serviços. Copie somente as configurações necessárias:

```dotenv
NODE_ENV=production
DEPLOYMENTS_ENABLED=true
DEPLOYMENT_OIDC_ISSUER=https://SUA_API/v1/deployments/oidc
DEPLOYMENT_OIDC_PRIVATE_KEY_BASE64=MESMA_CHAVE_DA_API
DEPLOYMENT_ENCRYPTION_KEY=MESMA_CHAVE_DA_API
DATABASE_URL=REFERENCIA_DO_BANCO_EXISTENTE
REDIS_URL=REFERENCIA_DO_REDIS_EXISTENTE
QUEUE_PREFIX=MESMO_PREFIXO_EXISTENTE
```

Esse serviço não precisa das chaves de GitHub ou LLM. Não configure health check HTTP para ele: é um consumidor de fila, sem servidor web. Aguarde o log `deployment.worker_ready`. A concorrência é uma fase por serviço; mais capacidade pode usar réplicas.

O worker usa o Terraform e o mirror AWS já empacotados no Dockerfile. Não precisa publicar uma imagem no ECR ou em outro registry para o usuário baixar.

## 6. Ativar o painel

Após conferir a saúde do worker, altere `DEPLOYMENTS_ENABLED=true` na API e aguarde o deploy concluir. O worker de geração também deve estar na nova release, para reconhecer a fila adicional na outbox.

Abra um projeto e clique em **Deploys**. A tela deve permitir preparar uma conexão AWS e criar ambientes. O banco preparado, sozinho, não publica o painel.

## 7. O usuário autoriza sua própria AWS

Para quem entra pelo console AWS comum, o fluxo principal é **Conectar sua conta AWS**, com um [código temporário de autorização](aws-console-login.md). O ID é descoberto, e a delegação é preparada após confirmação. Aplique antes a migration `20261030180000_aws_console_login`.

Para organizações com IAM Identity Center, use **Conectar com AWS SSO**, conforme o [guia de SSO](aws-sso.md). O login descobre contas e perfis e não exige ID digitado, senha no infrAI ou template CloudFormation. Esse modo usa a mesma chave de cifragem e precisa da migration `20261030140000_aws_sso`.

O procedimento manual abaixo continua disponível em **Conexão manual com role (avançado)**.

1. Na conta AWS sandbox, prepare uma policy com as permissões dos recursos que o pacote pretende gerenciar. Para o primeiro teste, use um pacote pequeno de S3 com nomes de bucket específicos.
2. No painel do infrAI, abra **Conectar uma conta AWS** e informe ID da conta, região e ARN dessa policy.
3. Baixe o template.
4. Abra **CloudFormation → Create stack → Upload template file** na própria conta/região.
5. Revise os recursos: provedor OIDC, role e bucket de estado, sem computação/rede adicional. Reconheça a criação de IAM roles nomeadas.
6. Se outra conexão já criou o mesmo provedor OIDC nessa conta, selecione `OidcProviderAlreadyExists=true`. Na primeira conexão, deixe `false`. O template mantém esse provedor ao excluir a stack para preservar outras conexões.
7. Aguarde `CREATE_COMPLETE` e clique **Verificar acesso** no infrAI.

A role usa credenciais temporárias emitidas pela AWS para o token OIDC do infrAI. A confiança é exclusiva do projeto/conexão, não de todos os usuários da plataforma. O usuário não entrega access keys permanentes e pode revogar a relação na AWS.

## 8. Testar implantação e destruição

1. Crie um ambiente com um nome escolhido por você.
2. Escolha um pacote Terraform validado e preencha suas variáveis.
3. Clique **Planejar implantação** e aguarde o resultado.
4. Revise conta, ambiente e recursos. Digite o nome do ambiente e aprove.
5. Aguarde concluir e confira os recursos na AWS.
6. Clique **Planejar destruição**, revise as exclusões e confirme o impacto nos dados.
7. Digite o nome do ambiente, execute e confira a remoção na AWS.

O bucket de estado e o histórico permanecem. Um resultado incerto não dispara outro apply automaticamente; o ambiente fica bloqueado até a confirmação do relatório/encerramento. A configuração pode impedir exclusões por proteção de banco/bucket; o infrAI não remove essas proteções automaticamente.

## Referências

- [AWS: OIDC e discovery/JWKS](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers_create_oidc.html)
- [AWS: credenciais temporárias sem credenciais AWS prévias](https://docs.aws.amazon.com/STS/latest/APIReference/API_AssumeRoleWithWebIdentity.html)
- [StackGen: configuração por ambiente, Plan/Deploy e logs](https://docs.stackgen.com/docs/concepts/iac/plan-and-deploy-saas)
