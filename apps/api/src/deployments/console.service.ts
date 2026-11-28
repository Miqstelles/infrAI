import {
  Injectable,
  ConflictException,
  BadRequestException,
  ServiceUnavailableException,
  OnModuleInit,
  OnModuleDestroy,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SigninClient, CreateOAuth2TokenCommand } from "@aws-sdk/client-signin";
import {
  IAMClient,
  ListPoliciesCommand,
  GetPolicyCommand,
  GetOpenIDConnectProviderCommand,
  CreateOpenIDConnectProviderCommand,
  GetRoleCommand,
  CreateRoleCommand,
  AttachRolePolicyCommand,
  PutRolePolicyCommand,
} from "@aws-sdk/client-iam";
import { STSClient, GetCallerIdentityCommand } from "@aws-sdk/client-sts";
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { SignJWT } from "jose";
import { ConsoleRepository } from "./console.repository.js";
import { DeploymentsRepository } from "./deployments.repository.js";
import { ProjectsRepository } from "../projects/projects.repository.js";
import { DeploymentCloud } from "./deployment-cloud.js";
import {
  DEPLOYMENT_AUDIENCE,
  deploymentSubject,
} from "./deployment-identity.js";
import { awsBootstrap } from "./aws-bootstrap.js";
import { errorFields, logEvent } from "../observability/logging.js";
import {
  CONSOLE_BASE,
  CONSOLE_AUTH_REGION,
  CONSOLE_CLIENT_ID,
  ADMINISTRATOR_ACCESS_ARN,
  ConsoleCodeError,
  consoleAuthorizationUrl,
  parseConsoleCode,
  sealConsole,
  openConsole,
  consoleContext,
  type ConsoleConnectInput,
  type ConsoleData,
} from "./console.contracts.js";

type Request = {
  protocol: string;
  hostname: string;
  port?: number;
  path: string;
  method: string;
  headers: Record<string, string>;
};
/** Same cross-device protocol and DPoP proof used by the official aws login --remote. */
export function signinWithDpop(privatePem: string) {
  const key = createPrivateKey(privatePem),
    jwk = createPublicKey(key).export({ format: "jwk" });
  const client = new SigninClient({
    region: CONSOLE_AUTH_REGION,
    maxAttempts: 1,
    requestHandler: { connectionTimeout: 5000, requestTimeout: 15000 },
  });
  client.middlewareStack.add(
    (next) => async (args) => {
      const request = args.request as Request;
      const endpoint = `${request.protocol}//${request.hostname}${request.port ? `:${request.port}` : ""}${request.path.split("?")[0]}`;
      request.headers["DPoP"] = await new SignJWT({
        htm: request.method,
        htu: endpoint,
      })
        .setProtectedHeader({ alg: "ES256", typ: "dpop+jwt", jwk })
        .setIssuedAt()
        .setJti(randomUUID())
        .sign(key);
      return next(args);
    },
    { step: "build", name: "infraiConsoleDpop" },
  );
  return client;
}
const nameOf = (error: unknown) => (error instanceof Error ? error.name : "");
function resolvePolicy(value: unknown, accountId: string): unknown {
  if (Array.isArray(value))
    return value.map((item) => resolvePolicy(item, accountId));
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    if (typeof object["Fn::Sub"] === "string")
      return object["Fn::Sub"].replaceAll("${AWS::AccountId}", accountId);
    return Object.fromEntries(
      Object.entries(object).map(([key, item]) => [
        key,
        resolvePolicy(item, accountId),
      ]),
    );
  }
  return value;
}

@Injectable()
export class ConsoleService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  constructor(
    private readonly config: ConfigService,
    private readonly repository: ConsoleRepository,
    private readonly projects: ProjectsRepository,
    private readonly deployments: DeploymentsRepository,
    private readonly cloud: DeploymentCloud,
  ) {}
  onModuleInit() {
    if (this.config.get("DEPLOYMENTS_ENABLED") === "true") {
      this.timer = setInterval(() => {
        void this.repository.cleanup().catch(() => {});
      }, 30000);
      this.timer.unref();
    }
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  private key() {
    return this.cloud.settings().key;
  }
  private seal(
    row: { id: string; ownerId: string; projectId: string },
    data: ConsoleData,
  ) {
    return sealConsole(
      data,
      this.key(),
      consoleContext(row.id, row.ownerId, row.projectId),
    );
  }
  private open(row: {
    id: string;
    ownerId: string;
    projectId: string;
    encryptedData: string | null;
    expiresAt: Date;
  }) {
    if (!row.encryptedData || row.expiresAt <= new Date())
      throw new ConflictException(
        "O login AWS expirou. Inicie outro login para continuar.",
      );
    return openConsole(
      row.encryptedData,
      this.key(),
      consoleContext(row.id, row.ownerId, row.projectId),
    );
  }
  async start(ownerId: string, projectId: string, connectionId?: string) {
    this.key();
    this.cloud.oidcIssuer();
    await this.projects.assertOwned(ownerId, projectId);
    if (connectionId) {
      const c = await this.deployments.connection(
        ownerId,
        projectId,
        connectionId,
      );
      if (
        c.authMode !== "OIDC" ||
        c.onboardingMethod !== "CONSOLE" ||
        c.verifiedAt
      )
        throw new ConflictException(
          "Essa conexão não precisa de uma autorização inicial pelo console.",
        );
    }
    const id = randomUUID(),
      state = randomUUID(),
      verifier = randomBytes(48).toString("base64url");
    const privateKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
      .privateKey.export({ type: "pkcs8", format: "pem" })
      .toString();
    const expiresAt = new Date(Date.now() + 600000);
    await this.repository.create(ownerId, projectId, {
      id,
      connectionId: connectionId ?? null,
      region: CONSOLE_AUTH_REGION,
      expiresAt,
      encryptedData: this.seal(
        { id, ownerId, projectId },
        { stage: "PENDING", state, verifier, privateKey },
      ),
    });
    return {
      id,
      authorizationUrl: consoleAuthorizationUrl(verifier, state),
      expiresAt,
    };
  }
  async exchange(
    ownerId: string,
    projectId: string,
    id: string,
    value: string,
  ) {
    const row = await this.repository.owned(ownerId, projectId, id);
    const data = this.open(row);
    if (row.status !== "PENDING" || data.stage !== "PENDING")
      throw new ConflictException(
        "Esse login já foi utilizado. Atualize a página.",
      );
    let code: string;
    try {
      code = parseConsoleCode(value, data.state);
    } catch (error) {
      const causeCode =
        error instanceof ConsoleCodeError
          ? error.code
          : "INVALID_CONSOLE_CODE_FORMAT";
      logEvent("warn", "deployment.console_code_rejected", {
        projectId,
        code: causeCode,
        validationRule:
          error instanceof ConsoleCodeError ? error.reason : "UNKNOWN",
        inputChars: value.length,
        outputChars:
          error instanceof ConsoleCodeError
            ? error.decodedCodeLength
            : undefined,
      });
      throw new BadRequestException({
        code: causeCode,
        message:
          causeCode === "CONSOLE_STATE_MISMATCH"
            ? "Este código pertence a outro login AWS. Cancele este login, prepare um novo e use a página AWS aberta por ele."
            : "Não foi possível ler o código AWS. Use o botão Copiar da página de confirmação e cole o código completo, ou cole o endereço completo dessa página.",
      });
    }
    const leaseId = await this.repository.claim(id, "PENDING");
    if (!leaseId)
      throw new ConflictException(
        "Esse login está sendo verificado ou expirou.",
      );
    let stage = "token_exchange";
    try {
      const response = await signinWithDpop(data.privateKey).send(
        new CreateOAuth2TokenCommand({
          tokenInput: {
            clientId: CONSOLE_CLIENT_ID,
            grantType: "authorization_code",
            codeVerifier: data.verifier,
            code,
            redirectUri: `${CONSOLE_BASE}/v1/sessions/confirmation`,
          },
        }),
      );
      const output = response.tokenOutput,
        credentials = output?.accessToken;
      if (
        !credentials?.accessKeyId ||
        !credentials.secretAccessKey ||
        !credentials.sessionToken ||
        !output?.expiresIn
      )
        throw new Error("INVALID_CONSOLE_TOKEN");
      stage = "identity_lookup";
      const caller = await new STSClient({
        region: CONSOLE_AUTH_REGION,
        credentials: {
          accessKeyId: credentials.accessKeyId,
          secretAccessKey: credentials.secretAccessKey,
          sessionToken: credentials.sessionToken,
        },
      }).send(new GetCallerIdentityCommand({}));
      if (!caller.Account || !/^\d{12}$/.test(caller.Account) || !caller.Arn)
        throw new Error("INVALID_CONSOLE_IDENTITY");
      if (row.connectionId) {
        const c = await this.deployments.connection(
          ownerId,
          projectId,
          row.connectionId,
        );
        if (c.accountId !== caller.Account)
          throw new ConflictException(
            "Entre na mesma conta AWS da conexão que está sendo preparada.",
          );
      }
      const expiresAt = new Date(
        Date.now() + Math.min(900, output.expiresIn) * 1000,
      );
      stage = "store_grant";
      await this.repository.update(id, leaseId, {
        status: "GRANTED",
        expiresAt,
        encryptedData: this.seal(row, {
          stage: "GRANTED",
          accountId: caller.Account,
          identityArn: caller.Arn,
          credentials: {
            accessKeyId: credentials.accessKeyId,
            secretAccessKey: credentials.secretAccessKey,
            sessionToken: credentials.sessionToken,
          },
        }),
      });
      // Refresh token, ID token, PKCE and DPoP keys are deliberately discarded.
      // Background operations use the scoped OIDC role after setup, not this login.
      return { accountId: caller.Account, identityArn: caller.Arn, expiresAt };
    } catch (error) {
      const providerCode =
        error &&
        typeof error === "object" &&
        "error" in error &&
        typeof error.error === "string" &&
        [
          "AUTHCODE_EXPIRED",
          "INSUFFICIENT_PERMISSIONS",
          "INVALID_GRANT",
        ].includes(error.error)
          ? error.error
          : undefined;
      logEvent("warn", "deployment.console_exchange_failed", {
        ...errorFields(error),
        projectId,
        stage,
        causeCode: providerCode,
        inputChars: value.length,
        outputChars: code.length,
      });
      await this.repository.expire(id);
      if (error instanceof ConflictException) throw error;
      throw new ConflictException(
        "A AWS não aceitou o código ou a identidade não tem acesso ao login remoto. Inicie outro login e confira as permissões AWS Sign-In da sua identidade.",
      );
    } finally {
      await this.repository.release(id, leaseId);
    }
  }
  private async grant(ownerId: string, projectId: string, id: string) {
    const row = await this.repository.owned(ownerId, projectId, id),
      data = this.open(row);
    if (row.status !== "GRANTED" || data.stage !== "GRANTED")
      throw new ConflictException(
        "Conclua o login AWS antes de autorizar a conexão.",
      );
    return {
      row,
      data,
      iam: new IAMClient({
        region: row.region,
        credentials: data.credentials,
        maxAttempts: 2,
        requestHandler: { connectionTimeout: 5000, requestTimeout: 15000 },
      }),
    };
  }
  async policies(
    ownerId: string,
    projectId: string,
    id: string,
    scope: "Local" | "AWS",
    marker?: string,
  ) {
    const { iam } = await this.grant(ownerId, projectId, id);
    try {
      const response = await iam.send(
        new ListPoliciesCommand({
          Scope: scope,
          OnlyAttached: false,
          MaxItems: 50,
          ...(marker ? { Marker: marker } : {}),
        }),
      );
      return {
        policies: (response.Policies ?? [])
          .filter((p) => p.Arn && p.IsAttachable !== false)
          .map((p) => ({ arn: p.Arn!, name: p.PolicyName ?? p.Arn! })),
        marker: response.IsTruncated ? (response.Marker ?? null) : null,
      };
    } catch {
      throw new ConflictException(
        "A identidade autenticada precisa permitir listar policies IAM para escolher as permissões da conexão.",
      );
    }
  }
  async connect(
    ownerId: string,
    projectId: string,
    id: string,
    input: ConsoleConnectInput,
  ) {
    if (!input.confirmDelegation)
      throw new BadRequestException(
        "Confirme a criação da delegação e do estado AWS antes de continuar.",
      );
    if (
      input.executionPolicyArn === ADMINISTRATOR_ACCESS_ARN &&
      input.confirmAdministratorAccess !== true
    )
      throw new BadRequestException(
        "Confirme o acesso administrativo à conta AWS antes de continuar.",
      );
    const previous = await this.repository.owned(ownerId, projectId, id);
    if (previous.status === "CONNECTED" && previous.connectionId) {
      const c = await this.deployments.connection(
        ownerId,
        projectId,
        previous.connectionId,
      );
      if (
        !c.verifiedAt ||
        c.region !== input.region ||
        c.executionPolicyArn !== input.executionPolicyArn
      )
        throw new ConflictException(
          "A autorização já foi concluída com outra configuração.",
        );
      return { id: c.id, verified: true };
    }
    const { row, data, iam } = await this.grant(ownerId, projectId, id);
    const policyAccount = input.executionPolicyArn.split(":")[4];
    if (policyAccount !== "aws" && policyAccount !== data.accountId)
      throw new BadRequestException(
        "Escolha uma policy desta conta ou uma policy gerenciada pela AWS.",
      );
    const leaseId = await this.repository.claim(id, "GRANTED");
    if (!leaseId)
      throw new ConflictException(
        "Essa autorização já está sendo preparada. Aguarde e atualize a conexão.",
      );
    try {
      const policy = await iam.send(
        new GetPolicyCommand({ PolicyArn: input.executionPolicyArn }),
      );
      if (
        policy.Policy?.Arn !== input.executionPolicyArn ||
        policy.Policy.IsAttachable === false
      )
        throw new Error("INVALID_POLICY");
      const issuer = this.cloud.oidcIssuer();
      const connection = await this.repository.connection(
        ownerId,
        projectId,
        id,
        leaseId,
        {
          accountId: data.accountId,
          region: input.region,
          policyArn: input.executionPolicyArn,
          issuer,
        },
      );
      const provider = new URL(issuer),
        providerName = `${provider.host}${provider.pathname}`,
        providerArn = `arn:aws:iam::${data.accountId}:oidc-provider/${providerName}`;
      try {
        await iam.send(
          new GetOpenIDConnectProviderCommand({
            OpenIDConnectProviderArn: providerArn,
          }),
        );
      } catch (error) {
        if (nameOf(error) !== "NoSuchEntityException") throw error;
        await iam.send(
          new CreateOpenIDConnectProviderCommand({
            Url: issuer,
            ClientIDList: [DEPLOYMENT_AUDIENCE],
          }),
        );
      }
      const roleName = `infrai-${connection.id}`;
      const trust = {
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Principal: { Federated: providerArn },
            Action: "sts:AssumeRoleWithWebIdentity",
            Condition: {
              StringEquals: {
                [`${providerName}:aud`]: DEPLOYMENT_AUDIENCE,
                [`${providerName}:sub`]: deploymentSubject(connection),
              },
            },
          },
        ],
      };
      try {
        const existing = await iam.send(
          new GetRoleCommand({ RoleName: roleName }),
        );
        if (
          !existing.Role?.Tags?.some(
            (t) => t.Key === "infrai-connection" && t.Value === connection.id,
          )
        )
          throw new ConflictException(
            "Já existe uma role com esse nome que não pertence a esta autorização. Revise a configuração na AWS.",
          );
      } catch (error) {
        if (nameOf(error) !== "NoSuchEntityException") throw error;
        await iam.send(
          new CreateRoleCommand({
            RoleName: roleName,
            AssumeRolePolicyDocument: JSON.stringify(trust),
            MaxSessionDuration: 3600,
            Tags: [
              { Key: "infrai-connection", Value: connection.id },
              { Key: "infrai-project", Value: projectId },
            ],
          }),
        );
      }
      await iam.send(
        new AttachRolePolicyCommand({
          RoleName: roleName,
          PolicyArn: input.executionPolicyArn,
        }),
      );
      const template = awsBootstrap({
        ...connection,
        issuer,
        executionPolicyArn: input.executionPolicyArn,
      });
      await iam.send(
        new PutRolePolicyCommand({
          RoleName: roleName,
          PolicyName: "TerraformState",
          PolicyDocument: JSON.stringify(
            resolvePolicy(
              template.Resources.DeploymentRole.Properties.Policies[0]!
                .PolicyDocument,
              data.accountId,
            ),
          ),
        }),
      );
      await this.cloud.prepareState(connection, data.credentials);
      // IAM/OIDC propagation can lag the successful create response.
      let verified = false;
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          await this.cloud.verify(connection);
          verified = true;
          break;
        } catch {
          if (attempt < 4)
            await new Promise((resolve) => setTimeout(resolve, 3000));
        }
      }
      if (!verified)
        throw new ConflictException(
          "A autorização foi preparada, mas a AWS ainda não confirmou o acesso OIDC. Use Verificar acesso para retomar.",
        );
      await this.deployments.verifyConnection(connection.id, issuer);
      await this.repository.update(id, leaseId, {
        status: "CONNECTED",
        encryptedData: null,
      });
      return { id: connection.id, verified: true };
    } catch (error) {
      if (
        error instanceof ConflictException ||
        error instanceof BadRequestException
      )
        throw error;
      throw new ConflictException(
        "Não foi possível concluir a autorização. A identidade precisa permitir criar o provedor OIDC, a role e o bucket de estado. Revise as permissões e tente novamente; a conexão mantém os mesmos identificadores.",
      );
    } finally {
      await this.repository.release(id, leaseId);
    }
  }
  async cancel(ownerId: string, projectId: string, id: string) {
    await this.repository.owned(ownerId, projectId, id);
    const result = await this.repository.cancel(ownerId, projectId, id);
    if (result.count !== 1)
      throw new ConflictException(
        "A autorização já foi usada ou está sendo preparada.",
      );
    return { cancelled: true };
  }
}
