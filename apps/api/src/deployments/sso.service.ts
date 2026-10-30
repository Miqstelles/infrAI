import {
  Injectable,
  ConflictException,
  ServiceUnavailableException,
  OnModuleInit,
  OnModuleDestroy,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  SSOOIDCClient,
  RegisterClientCommand,
  StartDeviceAuthorizationCommand,
  CreateTokenCommand,
} from "@aws-sdk/client-sso-oidc";
import {
  SSOClient,
  ListAccountsCommand,
  ListAccountRolesCommand,
  GetRoleCredentialsCommand,
} from "@aws-sdk/client-sso";
import { STSClient, GetCallerIdentityCommand } from "@aws-sdk/client-sts";
import { randomUUID } from "node:crypto";
import { SsoRepository } from "./sso.repository.js";
import { ProjectsRepository } from "../projects/projects.repository.js";
import { DeploymentsRepository } from "./deployments.repository.js";
import {
  openSso,
  sealSso,
  ssoContext,
  type SsoData,
  type ssoStartInput,
  type ssoConnectInput,
} from "./sso.contracts.js";
import type { z } from "zod";

const errorName = (error: unknown) =>
  error instanceof Error ? error.name : "";
const expiredErrors = [
  "InvalidGrantException",
  "InvalidClientException",
  "ExpiredTokenException",
  "UnauthorizedException",
  "UnauthorizedClientException",
  "AccessDeniedException",
];
export const reauthenticate = () =>
  new ConflictException({
    code: "SSO_REAUTH_REQUIRED",
    message:
      "Sua autorização AWS SSO expirou ou foi revogada. Conecte novamente o mesmo perfil para continuar.",
  });
function safeVerificationUrl(value: string) {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !/(?:\.amazonaws\.com|\.awsapps\.com|\.signin\.aws)$/.test(url.hostname)
  )
    throw new Error("INVALID_AWS_VERIFICATION_URL");
  return value;
}

@Injectable()
export class SsoService implements OnModuleInit, OnModuleDestroy {
  private reaper?: ReturnType<typeof setInterval>;
  onModuleInit() {
    if (this.config.get("DEPLOYMENTS_ENABLED") === "true") {
      this.reaper = setInterval(() => {
        void this.repository.expireAbandoned().catch(() => {});
      }, 30000);
      this.reaper.unref();
    }
  }
  onModuleDestroy() {
    if (this.reaper) clearInterval(this.reaper);
  }
  constructor(
    private readonly config: ConfigService,
    private readonly repository: SsoRepository,
    private readonly projects: ProjectsRepository,
    private readonly deployments: DeploymentsRepository,
  ) {}
  private key() {
    const key = Buffer.from(
      this.config.get<string>("DEPLOYMENT_ENCRYPTION_KEY") ?? "",
      "base64",
    );
    if (key.length !== 32 || this.config.get("DEPLOYMENTS_ENABLED") !== "true")
      throw new ServiceUnavailableException(
        "O deploy AWS ainda não foi habilitado.",
      );
    return key;
  }
  private oidc(region: string) {
    return new SSOOIDCClient({
      region,
      maxAttempts: 2,
      requestHandler: { connectionTimeout: 5000, requestTimeout: 15000 },
    });
  }
  private sso(region: string) {
    return new SSOClient({
      region,
      maxAttempts: 2,
      requestHandler: { connectionTimeout: 5000, requestTimeout: 15000 },
    });
  }
  private open(row: {
    id: string;
    ownerId: string;
    projectId: string;
    encryptedData: string | null;
  }) {
    if (!row.encryptedData) throw reauthenticate();
    return openSso(
      row.encryptedData,
      this.key(),
      ssoContext(row.id, row.ownerId, row.projectId),
    );
  }
  private seal(
    row: { id: string; ownerId: string; projectId: string },
    data: SsoData,
  ) {
    return sealSso(
      data,
      this.key(),
      ssoContext(row.id, row.ownerId, row.projectId),
    );
  }
  async start(
    ownerId: string,
    projectId: string,
    input: z.infer<typeof ssoStartInput>,
  ) {
    this.key();
    await this.projects.assertOwned(ownerId, projectId);
    if (input.reconnectId) {
      const connection = await this.deployments.connection(
        ownerId,
        projectId,
        input.reconnectId,
      );
      if (connection.authMode !== "SSO")
        throw new ConflictException("Esta conexão não usa AWS SSO.");
    }
    try {
      const client = this.oidc(input.region);
      const registration = await client.send(
        new RegisterClientCommand({
          clientName: "infrAI",
          clientType: "public",
          scopes: ["sso:account:access"],
          grantTypes: [
            "urn:ietf:params:oauth:grant-type:device_code",
            "refresh_token",
          ],
        }),
      );
      if (
        !registration.clientId ||
        !registration.clientSecret ||
        !registration.clientSecretExpiresAt
      )
        throw new Error("INVALID_REGISTRATION");
      const auth = await client.send(
        new StartDeviceAuthorizationCommand({
          clientId: registration.clientId,
          clientSecret: registration.clientSecret,
          startUrl: input.startUrl,
        }),
      );
      if (
        !auth.deviceCode ||
        !auth.userCode ||
        !auth.verificationUri ||
        !auth.expiresIn
      )
        throw new Error("INVALID_AUTHORIZATION");
      const verificationUrl = safeVerificationUrl(
        auth.verificationUriComplete ?? auth.verificationUri,
      );
      const id = randomUUID(),
        intervalSeconds = Math.max(5, auth.interval ?? 5);
      const data: SsoData = {
        clientId: registration.clientId,
        clientSecret: registration.clientSecret,
        registrationExpiresAt: registration.clientSecretExpiresAt * 1000,
        deviceCode: auth.deviceCode,
      };
      const expiresAt = new Date(
        Date.now() + Math.min(auth.expiresIn, 1800) * 1000,
      );
      await this.repository.create(ownerId, projectId, {
        id,
        reconnectId: input.reconnectId ?? null,
        startUrl: input.startUrl,
        region: input.region,
        encryptedData: this.seal({ id, ownerId, projectId }, data),
        intervalSeconds,
        expiresAt,
      });
      return {
        id,
        verificationUrl,
        userCode: auth.userCode,
        intervalSeconds,
        expiresAt,
      };
    } catch (error) {
      if (
        error instanceof ConflictException ||
        error instanceof ServiceUnavailableException
      )
        throw error;
      throw new ServiceUnavailableException(
        "Não foi possível iniciar o AWS SSO. Confira a URL do portal e a região do Identity Center.",
      );
    }
  }
  async poll(ownerId: string, projectId: string, id: string) {
    let row = await this.repository.owned(ownerId, projectId, id);
    if (
      row.expiresAt <= new Date() &&
      ["PENDING", "GRANTED"].includes(row.status)
    ) {
      await this.repository.expire(id);
      return { status: "EXPIRED", intervalSeconds: row.intervalSeconds };
    }
    if (row.status !== "PENDING")
      return { status: row.status, intervalSeconds: row.intervalSeconds };
    const leaseId = await this.repository.claim(
      id,
      row.revision,
      "PENDING",
      row.intervalSeconds,
    );
    if (!leaseId)
      return { status: "PENDING", intervalSeconds: row.intervalSeconds };
    try {
      const data = this.open(row);
      const token = await this.oidc(row.region).send(
        new CreateTokenCommand({
          clientId: data.clientId,
          clientSecret: data.clientSecret,
          deviceCode: data.deviceCode!,
          grantType: "urn:ietf:params:oauth:grant-type:device_code",
        }),
      );
      if (!token.accessToken || !token.expiresIn)
        throw new Error("INVALID_TOKEN");
      const next: SsoData = {
        clientId: data.clientId,
        clientSecret: data.clientSecret,
        registrationExpiresAt: data.registrationExpiresAt,
        accessToken: token.accessToken,
        accessExpiresAt: Date.now() + token.expiresIn * 1000,
        ...(token.refreshToken ? { refreshToken: token.refreshToken } : {}),
      };
      await this.repository.update(id, leaseId, {
        status: "GRANTED",
        encryptedData: this.seal(row, next),
        expiresAt: new Date(
          Math.min(Date.now() + 1800000, data.registrationExpiresAt),
        ),
      });
      return { status: "GRANTED", intervalSeconds: row.intervalSeconds };
    } catch (error) {
      const name = errorName(error);
      if (
        ["AuthorizationPendingException", "SlowDownException"].includes(name)
      ) {
        const intervalSeconds =
          row.intervalSeconds + (name === "SlowDownException" ? 5 : 0);
        await this.repository.update(id, leaseId, {
          intervalSeconds,
          nextPollAt: new Date(Date.now() + intervalSeconds * 1000),
        });
        return { status: "PENDING", intervalSeconds };
      }
      if (expiredErrors.includes(name)) {
        await this.repository.update(id, leaseId, {
          status: name === "AccessDeniedException" ? "DENIED" : "EXPIRED",
          encryptedData: null,
        });
        return {
          status: name === "AccessDeniedException" ? "DENIED" : "EXPIRED",
          intervalSeconds: row.intervalSeconds,
        };
      }
      throw new ServiceUnavailableException(
        "A AWS não respondeu à autorização. Tente verificar o login novamente.",
      );
    } finally {
      await this.repository.release(id, leaseId);
    }
  }
  private async access(row: Awaited<ReturnType<SsoRepository["internal"]>>) {
    for (let attempt = 0; attempt < 40; attempt++) {
      if (!["GRANTED", "CONNECTED"].includes(row.status))
        throw reauthenticate();
      const data = this.open(row);
      if (data.accessToken && (data.accessExpiresAt ?? 0) > Date.now() + 60000)
        return data.accessToken;
      if (
        row.status !== "CONNECTED" ||
        !data.refreshToken ||
        data.registrationExpiresAt <= Date.now()
      ) {
        await this.repository.expire(row.id);
        throw reauthenticate();
      }
      const leaseId = await this.repository.claim(
        row.id,
        row.revision,
        "CONNECTED",
      );
      if (!leaseId) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        row = await this.repository.internal(row.id);
        continue;
      }
      try {
        const token = await this.oidc(row.region).send(
          new CreateTokenCommand({
            clientId: data.clientId,
            clientSecret: data.clientSecret,
            refreshToken: data.refreshToken,
            grantType: "refresh_token",
          }),
        );
        if (!token.accessToken || !token.expiresIn)
          throw new Error("INVALID_TOKEN");
        const next = {
          ...data,
          accessToken: token.accessToken,
          refreshToken: token.refreshToken ?? data.refreshToken,
          accessExpiresAt: Date.now() + token.expiresIn * 1000,
        };
        await this.repository.update(row.id, leaseId, {
          encryptedData: this.seal(row, next),
        });
        return token.accessToken;
      } catch (error) {
        if (expiredErrors.includes(errorName(error))) {
          await this.repository.update(row.id, leaseId, {
            status: "EXPIRED",
            encryptedData: null,
          });
          throw reauthenticate();
        }
        throw new ServiceUnavailableException(
          "Não foi possível renovar o AWS SSO. Tente novamente em instantes.",
        );
      } finally {
        await this.repository.release(row.id, leaseId);
      }
    }
    throw new ServiceUnavailableException(
      "A sessão SSO está sendo renovada. Tente novamente em instantes.",
    );
  }
  private async ownedAccess(ownerId: string, projectId: string, id: string) {
    const row = await this.repository.owned(ownerId, projectId, id);
    if (row.status === "GRANTED" && row.expiresAt <= new Date()) {
      await this.repository.expire(id);
      throw reauthenticate();
    }
    return { row, accessToken: await this.access(row) };
  }
  async accounts(
    ownerId: string,
    projectId: string,
    id: string,
    nextToken?: string,
  ) {
    const { row, accessToken } = await this.ownedAccess(ownerId, projectId, id);
    try {
      const result = await this.sso(row.region).send(
        new ListAccountsCommand({
          accessToken,
          ...(nextToken ? { nextToken } : {}),
          maxResults: 50,
        }),
      );
      return {
        accounts: (result.accountList ?? [])
          .filter((account) => account.accountId)
          .map((account) => ({
            id: account.accountId!,
            name: account.accountName ?? account.accountId!,
          })),
        nextToken: result.nextToken ?? null,
      };
    } catch (error) {
      if (expiredErrors.includes(errorName(error))) {
        await this.repository.expire(id);
        throw reauthenticate();
      }
      throw new ServiceUnavailableException(
        "Não foi possível listar suas contas AWS SSO.",
      );
    }
  }
  async roles(
    ownerId: string,
    projectId: string,
    id: string,
    accountId: string,
    nextToken?: string,
  ) {
    const { row, accessToken } = await this.ownedAccess(ownerId, projectId, id);
    try {
      const result = await this.sso(row.region).send(
        new ListAccountRolesCommand({
          accessToken,
          accountId,
          ...(nextToken ? { nextToken } : {}),
          maxResults: 50,
        }),
      );
      return {
        roles: (result.roleList ?? [])
          .filter((role) => role.roleName)
          .map((role) => role.roleName!),
        nextToken: result.nextToken ?? null,
      };
    } catch (error) {
      if (expiredErrors.includes(errorName(error))) {
        await this.repository.expire(id);
        throw reauthenticate();
      }
      throw new ServiceUnavailableException(
        "Não foi possível listar os perfis dessa conta. Confira seu acesso no portal AWS.",
      );
    }
  }
  private async roleCredentials(
    row: Awaited<ReturnType<SsoRepository["internal"]>>,
    accountId: string,
    roleName: string,
  ) {
    const accessToken = await this.access(row);
    try {
      const result = await this.sso(row.region).send(
        new GetRoleCredentialsCommand({ accessToken, accountId, roleName }),
      );
      const c = result.roleCredentials;
      if (
        !c?.accessKeyId ||
        !c.secretAccessKey ||
        !c.sessionToken ||
        (c.expiration ?? 0) <= Date.now() + 60000
      )
        throw new Error("INVALID_CREDENTIALS");
      return {
        accessKeyId: c.accessKeyId,
        secretAccessKey: c.secretAccessKey,
        sessionToken: c.sessionToken,
      };
    } catch (error) {
      if (expiredErrors.includes(errorName(error))) {
        await this.repository.expire(row.id);
        throw reauthenticate();
      }
      throw new ServiceUnavailableException(
        "Não foi possível acessar esse perfil AWS. Confira as permissões no Identity Center.",
      );
    }
  }
  async credentials(connection: {
    projectId: string;
    accountId: string;
    ssoSessionId?: string | null;
    ssoRoleName?: string | null;
  }) {
    if (!connection.ssoSessionId || !connection.ssoRoleName)
      throw reauthenticate();
    const row = await this.repository.internal(connection.ssoSessionId);
    if (row.projectId !== connection.projectId || row.status !== "CONNECTED")
      throw reauthenticate();
    return this.roleCredentials(
      row,
      connection.accountId,
      connection.ssoRoleName,
    );
  }
  async connect(
    ownerId: string,
    projectId: string,
    id: string,
    input: z.infer<typeof ssoConnectInput>,
  ) {
    const { row } = await this.ownedAccess(ownerId, projectId, id);
    const credentials = await this.roleCredentials(
      row,
      input.accountId,
      input.roleName,
    );
    try {
      const caller = await new STSClient({
        region: input.region,
        credentials,
      }).send(new GetCallerIdentityCommand({}));
      if (caller.Account !== input.accountId)
        throw new Error("ACCOUNT_MISMATCH");
    } catch {
      throw new ConflictException(
        "A identidade AWS não corresponde à conta selecionada.",
      );
    }
    return this.repository.connect(ownerId, projectId, id, {
      ...input,
      sessionExpiresAt: new Date(this.open(row).registrationExpiresAt),
    });
  }
  async cancel(ownerId: string, projectId: string, id: string) {
    await this.repository.owned(ownerId, projectId, id);
    await this.repository.cancel(ownerId, projectId, id);
    return { cancelled: true };
  }
}
