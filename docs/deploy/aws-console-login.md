# Conectar pelo console AWS com código temporário

Este é o caminho principal para quem entra no console AWS com e-mail/senha, usuário IAM ou federação. O IAM Identity Center permanece uma opção para organizações com portal SSO. O infrAI não precisa de uma conta AWS própria.

## Experiência

1. No projeto, abra **Deploys → Conectar sua conta AWS → Preparar login na AWS**.
2. Clique **Entrar na AWS**. O navegador abre o fluxo remoto oficial de AWS Sign-In, equivalente ao protocolo de `aws login --remote`. A senha e o MFA são informados somente no domínio AWS.
3. Use o botão **Copiar** da página de confirmação AWS e cole o código temporário completo no campo do infrAI. O código contém `state` e um authorization code de uso único, codificados em base64; espaços e quebras de linha de cópia são aceitos. Como alternativa, cole o endereço completo da página `https://us-east-1.signin.aws.amazon.com/v1/sessions/confirmation`, incluindo os parâmetros de código e sessão. Não cole senha, access key nem secret key.
4. O backend valida `state` e PKCE e troca o código com uma prova DPoP ES256 vinculada à sessão. AWS devolve credenciais temporárias. `GetCallerIdentity` descobre a conta e a identidade; o usuário confere esses dados sem digitar ID da conta.
5. Confira a conta AWS e a região dos recursos, inicialmente São Paulo (`sa-east-1`). O fluxo padrão usa a policy gerenciada `AdministratorAccess` e pede autorização explícita para conceder acesso administrativo a toda a conta. Abra **Configuração avançada** para escolher outra região ou usar uma policy própria.
6. Ao autorizar, a identidade autenticada precisa poder configurar o provedor OIDC, criar a role e preparar o bucket privado de estado. Quando for o primeiro deploy e o pacote estiver validado com todas as variáveis disponíveis, **Autorizar acesso administrativo e fazer deploy** também inicia a execução. Pacotes com variáveis obrigatórias aguardam o preenchimento no painel de deploy.
7. Depois de verificar o acesso OIDC, o backend descarta as credenciais do login do console. Acompanhe os logs pelo painel. Os próximos deploys usam a role OIDC, e exclusões ou substituições continuam exigindo revisão explícita.

O fluxo é transparente sobre usar a autorização remota das ferramentas AWS. Não se apresenta como um aplicativo OAuth web registrado com callback próprio. Login IAM pode exigir a policy `SignInLocalDevelopmentAccess`, conforme a configuração AWS; login bem-sucedido, sozinho, também não concede permissões IAM/S3 para preparar a delegação.

## Preparação e limites

A listagem de policies acontece quando o usuário escolhe usar uma policy própria. A autorização configura um provedor OIDC (ou reutiliza o da instalação), cria a role nomeada `infrai-<connectionId>`, anexa a policy autorizada e acrescenta as proteções do estado. A role restringe audience e subject ao projeto e à conexão. O bucket usa criptografia, versionamento, bloqueio público e policy de proteção.

Uma role existente com o mesmo nome e sem a tag de propriedade da conexão é recusada, sem sobrescrita. Erros de preparação preservam os identificadores; **Retomar autorização** permite obter outro código para concluir o mesmo destino. Conta, região e policy não mudam silenciosamente durante a retomada.

As credenciais do console ficam cifradas com AES-256-GCM, vinculadas ao owner/projeto/autorização. O login pendente expira em dez minutos e a concessão em até quinze minutos. PKCE, chave privada DPoP, ID token e refresh token são descartados na troca bem-sucedida; a sessão do console nunca é entregue ao worker ou ao Terraform. Depois da configuração, a concessão cifrada é removida. O acesso durável é a delegação OIDC revogável pelo dono da conta.

## Instalação

A migration `20261030180000_aws_console_login` acrescenta `aws_console_authorizations`, com RLS e sem acesso direto de `anon`/`authenticated`, e registra o método de onboarding da conexão. As configurações já existentes `DEPLOYMENTS_ENABLED`, `DEPLOYMENT_ENCRYPTION_KEY`, `DEPLOYMENT_OIDC_ISSUER` e `DEPLOYMENT_OIDC_PRIVATE_KEY_BASE64` continuam sendo usadas, compartilhadas entre API e worker conforme o guia existente.

Aplique migrations antes de publicar a release. O incidente de GET deployments em 30/10 foi causado por `20261030140000_aws_sso` não aplicada, produzindo Prisma `P2022`. A migration foi aplicada e a leitura de produção foi revalidada. O serviço passa a responder manutenção (`503`, `DEPLOYMENT_SCHEMA_NOT_READY`) em vez de um erro interno opaco quando detecta schema de deploy incompleto.

Em 30/10/2026, a migration complementar `20261030180000_aws_console_login` também foi aplicada em produção. A releitura confirmou a consulta de conexões, ambientes e artefatos, RLS habilitado e ausência de acesso direto à nova tabela pelos papéis `anon` e `authenticated`. O código da nova interface e dos endpoints precisa acompanhar a publicação da release; aplicar a migration, isoladamente, não publica essa funcionalidade.

## Verificação

Os testes usam o SDK real para serializar a troca, verificar a prova DPoP e confirmar a ausência de SigV4 com credenciais operadoras. AWS Sign-In, IAM e STS são simulados nos testes do fluxo. Testes com PostgreSQL descartável cobrem claims concorrentes, owner/projeto, retomada idempotente e limpeza dos segredos após concluir. A demonstração local usa códigos fictícios e não abre a AWS nem cria recursos.

Um ciclo real de autorização e criação da delegação ainda precisa ser testado pela interface com a conta sandbox do usuário. As validações locais não comprovam que a identidade da conta tem as policies IAM/S3 exigidas.

Se a leitura do código falhar, `INVALID_CONSOLE_CODE_FORMAT` orienta copiar o conteúdo completo. `CONSOLE_STATE_MISMATCH` indica código de outro login: cancele a tentativa e abra uma nova página AWS a partir do infrAI. A normalização de cópia e a alternativa por URL sempre mantêm a validação de `state` antes de qualquer chamada AWS. O diagnóstico registra a categoria, a etapa, o projeto e os tamanhos numéricos, sem código, URL de autorização ou valores de sessão.

O parser trata o authorization code como opaco, assim como o parser remoto oficial do AWS CLI, e não impõe um corte adicional de 512 caracteres no valor decodificado. O envelope HTTP continua limitado a 4096 caracteres. Em 30/10, os logs confirmaram rejeição local `INVALID_CONSOLE_CODE_FORMAT` antes da chamada AWS; a remoção do corte foi validada com códigos sintéticos longos, mas os logs anteriores não registravam tamanho ou submotivo para atribuir a tentativa real a esse corte.

Fontes: [AWS: login remoto do console](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sign-in.html), [AuthorizeOAuth2Access](https://docs.aws.amazon.com/signin/latest/APIReference/API_dataplane-signin_AuthorizeOAuth2Access.html), [CreateOAuth2Token](https://docs.aws.amazon.com/signin/latest/APIReference/API_dataplane-signin_CreateOAuth2Token.html), [implementação oficial do AWS CLI](https://github.com/aws/aws-cli/blob/v2/awscli/customizations/login/utils.py).
