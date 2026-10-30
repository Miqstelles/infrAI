# Conectar AWS por IAM Identity Center (SSO)

O painel oferece **Conectar com AWS SSO** como opção para organizações com SSO configurado. O usuário não digita ID de conta, senha AWS, access key ou ARN de policy no infrAI. Ele informa a URL do portal da organização e a região do Identity Center, autoriza no site da AWS e escolhe uma conta e um perfil entre os que já lhe foram atribuídos.

Esse fluxo exige um IAM Identity Center existente com acesso a contas AWS. Ele não configura um portal novo nem transforma login root/IAM comum em SSO. A conexão manual com role/OIDC permanece disponível em **Conexão manual com role (avançado)**.

## Uso

1. Abra um projeto → **Deploys → Conectar com AWS SSO**.
2. Informe a URL do portal, por exemplo `https://sua-organizacao.awsapps.com/start`, e a região onde o Identity Center foi configurado. Essa região pode ser diferente da região dos recursos do projeto.
3. Clique **Preparar login na AWS** e depois **Continuar na AWS**. O login, MFA e consentimento acontecem no domínio da AWS. Se a AWS pedir o código de confirmação, o painel mostra o `userCode` da autorização.
4. Depois de autorizar, volte ao infrAI. O painel consulta as contas atribuídas ao usuário e lista seus perfis de acesso. Não há entrada manual do ID da conta.
5. Escolha conta, perfil e região dos recursos.
6. Revise e confirme a criação do bucket privado/versionado de estado. O bucket e seus objetos geram cobrança de armazenamento na conta selecionada.
7. Clique **Conectar conta e preparar estado**. O perfil precisa permitir as configurações S3 descritas abaixo. Se uma permissão impedir a preparação, a conexão fica registrada e **Verificar acesso** retoma a preparação do mesmo bucket, sem gerar outro nome.
8. Crie o ambiente e use o fluxo já existente de Plan → revisão → Apply/Destroy.

## Permissões

O infrAI utiliza as permissões do perfil escolhido no Identity Center. Não concede permissões novas, não troca o perfil por administrador e não cria IAM roles, ECS ou rede para o modo SSO.

A preparação do estado usa `HeadBucket`/`CreateBucket`, bloqueio público, criptografia AES256, versionamento, policy e lifecycle. O perfil deve permitir essas ações para o bucket reservado `infrai-state-<accountId>-<connectionId>`, além de leitura/escrita dos objetos de estado/planos e das permissões que o próprio pacote Terraform exige.

A policy do bucket recusa transporte sem TLS, exclusão do bucket e exclusão do objeto de estado. O lock `.tflock` continua podendo ser removido normalmente pelo Terraform. Artefatos em `runs/` e suas versões antigas expiram após sete dias; o estado não recebe essa expiração.

SCPs, permission boundaries e restrições da organização continuam prevalecendo. Um perfil de leitura não passa a poder implantar recursos por ter sido conectado. Para operações longas, configure uma duração de sessão compatível: as credenciais usadas pelo subprocesso duram conforme o perfil AWS e não podem ser estendidas pelo infrAI durante uma execução já iniciada.

## Sessões, renovação e reconexão

- O backend registra um cliente público com o escopo `sso:account:access` e usa o Device Authorization Grant. Não depende de uma conta AWS do infrAI nem de um callback web aprovado no AWS Sign-In.
- `deviceCode`, `clientSecret`, access token e refresh token são cifrados com AES-256-GCM, vinculados ao proprietário, projeto e sessão. A chave é a `DEPLOYMENT_ENCRYPTION_KEY` já compartilhada entre API e worker.
- O navegador recebe apenas a URL/código de autorização, os estados do login e os nomes/IDs de contas e perfis. Tokens e ciphertext não entram no estado público do painel, no Redis ou no armazenamento do navegador.
- O polling respeita o intervalo da AWS. Uma claim com lease impede duas trocas simultâneas; `SlowDownException` aumenta o intervalo. Autorizações pendentes/abandonadas são limpas após expirar.
- Sessões conectadas renovam o access token com refresh token quando a AWS permite. A renovação usa revisão e lease no banco, incluindo proteção contra uma resposta antiga sobrescrever uma reconexão mais recente.
- Se a sessão/registro expirar ou for revogado, a conexão pede **Reconectar SSO**. Nenhum novo apply é disparado para contornar esse estado.
- A reconexão exige a mesma conta, perfil e região; mantém o ID da conexão, bucket, ambientes e histórico. Os segredos da sessão anterior são descartados. Para outro destino, crie outra conexão.

## Instalação e compatibilidade

A migration `20261030140000_aws_sso` cria `aws_sso_sessions`, com RLS e sem grants para `anon`/`authenticated`, e acrescenta os campos SSO à conexão. Conexões existentes permanecem no modo OIDC. O novo fluxo não exige novas variáveis: API e worker precisam manter o mesmo banco e a mesma chave de cifragem. As chaves de assinatura OIDC continuam necessárias apenas para conexões manuais OIDC existentes/novas.

Publique API, frontend e worker de implantação na mesma release após aplicar a migration no banco correto. O worker continua usando `node dist/deployment-worker-main.js`.

## Verificação

Os testes locais simulam as respostas AWS e cobrem registro, polling, expiração, recusa, descoberta de contas/perfis, renovação, confirmação do destino e preparação do estado. Os testes com PostgreSQL descartável verificam propriedade, claims concorrentes, vínculo idempotente, ausência de segredos no estado público e preservação da conexão durante reconexão. `pnpm demo` oferece uma autorização SSO explicitamente simulada, sem abrir a AWS nem criar recursos reais.

Um login real ainda precisa ser validado com o portal/região da organização e um perfil sandbox autorizado.

Referências: [RegisterClient](https://docs.aws.amazon.com/singlesignon/latest/OIDCAPIReference/API_RegisterClient.html), [StartDeviceAuthorization](https://docs.aws.amazon.com/singlesignon/latest/OIDCAPIReference/API_StartDeviceAuthorization.html), [CreateToken](https://docs.aws.amazon.com/singlesignon/latest/OIDCAPIReference/API_CreateToken.html), [GetRoleCredentials](https://docs.aws.amazon.com/singlesignon/latest/PortalAPIReference/API_GetRoleCredentials.html).
