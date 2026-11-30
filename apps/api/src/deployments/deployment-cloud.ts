import {
  Injectable,
  ServiceUnavailableException,
  ConflictException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Optional } from "@nestjs/common";
import { SiteSourceService } from "./site-source.service.js";
import { sha256 } from "./deployment.contracts.js";
import {
  STSClient,
  AssumeRoleWithWebIdentityCommand,
  GetCallerIdentityCommand,
} from "@aws-sdk/client-sts";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  GetBucketVersioningCommand,
  GetPublicAccessBlockCommand,
  GetBucketEncryptionCommand,
  GetBucketLocationCommand,
  HeadBucketCommand,
  CreateBucketCommand,
  PutPublicAccessBlockCommand,
  PutBucketEncryptionCommand,
  PutBucketVersioningCommand,
  PutBucketPolicyCommand,
  PutBucketLifecycleConfigurationCommand,
  type BucketLocationConstraint,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  resultSchema,
  planLogKey,
  legacyPlanLogKey,
  planLogSchema,
  type DeploymentSnapshot,
} from "./deployment.contracts.js";
import { SsoService, reauthenticate } from "./sso.service.js";
import { DeploymentIdentity } from "./deployment-identity.js";
import { InvalidLambdaArtifact } from "./lambda-artifacts.js";

const terraformStateKey = (environmentId: string) =>
  `environments/${environmentId}/terraform.tfstate`;
const terraformStateResources = z.object({
  resources: z.array(
    z.object({
      mode: z.string(),
      type: z.string(),
      instances: z.array(
        z.object({
          deposed: z.string().optional(),
          attributes: z
            .object({ domain_name: z.unknown().optional() })
            .nullish(),
        }),
      ),
    }),
  ),
});

export type CloudConnection = {
  id: string;
  projectId: string;
  accountId: string;
  region: string;
  roleArn: string | null;
  authMode?: string;
  ssoSessionId?: string | null;
  ssoRoleName?: string | null;
  ssoSession?: { status: string } | null;
  oidcIssuer: string | null;
  bucket: string;
};
export type CloudRun = {
  id: string;
  environmentId: string;
  operation: string;
  phase: string;
  contentHash: string;
  planHash: string | null;
  autoDeployBy?: string | null;
  siteBuildHash?: string | null;
  approvedBy?: string | null;
  approvedAt?: Date | null;
};

@Injectable()
export class DeploymentCloud {
  constructor(
    private readonly config: ConfigService,
    private readonly identity: DeploymentIdentity,
    private readonly sso?: SsoService,
    @Optional() private readonly source?: SiteSourceService,
  ) {}
  settings() {
    const key = Buffer.from(
      this.config.get<string>("DEPLOYMENT_ENCRYPTION_KEY") ?? "",
      "base64",
    );
    if (this.config.get("DEPLOYMENTS_ENABLED") !== "true" || key.length !== 32)
      throw new ServiceUnavailableException(
        "O deploy AWS ainda não foi habilitado neste servidor. Configure a chave de cifragem e o worker de implantação.",
      );
    return {
      key,
      issuer: (this.config.get<string>("DEPLOYMENT_OIDC_ISSUER") ?? "").replace(
        /\/+$/,
        "",
      ),
    };
  }
  available() {
    try {
      this.settings();
      return true;
    } catch {
      return false;
    }
  }
  oidcIssuer() {
    return this.identity.settings().issuer;
  }
  assertConnection(connection: CloudConnection) {
    if (connection.authMode === "SSO") {
      if (
        !connection.ssoSessionId ||
        !connection.ssoRoleName ||
        (connection.ssoSession && connection.ssoSession.status !== "CONNECTED")
      )
        throw reauthenticate();
      return;
    }
    if (
      connection.oidcIssuer !== this.oidcIssuer() ||
      connection.roleArn !==
        `arn:aws:iam::${connection.accountId}:role/infrai-${connection.id}`
    )
      throw new ConflictException(
        "Atualize a autorização OIDC desta conexão AWS e verifique o acesso novamente.",
      );
  }
  private async exchange(connection: CloudConnection, token: string) {
    // Web identity federation is unsigned: no operator AWS account, access key,
    // profile, or ambient AWS credentials are needed by this STS operation.
    const response = await new STSClient({
      region: connection.region,
      maxAttempts: 2,
    }).send(
      new AssumeRoleWithWebIdentityCommand({
        RoleArn: connection.roleArn!,
        RoleSessionName: `infrai-${randomUUID()}`,
        WebIdentityToken: token,
        DurationSeconds: 3600,
      }),
    );
    const credentials = response.Credentials;
    if (
      !credentials?.AccessKeyId ||
      !credentials.SecretAccessKey ||
      !credentials.SessionToken
    )
      throw new Error("AWS_DELEGATION_FAILED");
    return {
      accessKeyId: credentials.AccessKeyId,
      secretAccessKey: credentials.SecretAccessKey,
      sessionToken: credentials.SessionToken,
    };
  }
  async assume(connection: CloudConnection) {
    this.assertConnection(connection);
    if (connection.authMode === "SSO") {
      if (!this.sso)
        throw new ServiceUnavailableException("AWS SSO indisponível.");
      return this.sso.credentials(connection);
    }
    return this.exchange(connection, await this.identity.token(connection));
  }
  async verify(connection: CloudConnection) {
    this.assertConnection(connection);
    if (connection.authMode !== "SSO") {
      let acceptsAnotherConnection = false;
      try {
        const token = await this.identity.token({
          ...connection,
          id: randomUUID(),
          projectId: randomUUID(),
        });
        await this.exchange(connection, token);
        acceptsAnotherConnection = true;
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !["AccessDenied", "AccessDeniedException"].includes(error.name)
        )
          throw error;
      }
      if (acceptsAnotherConnection)
        throw new ConflictException(
          "A role aceita outra conexão do infrAI. A confiança OIDC precisa restringir audience e subject conforme o template.",
        );
    }
    const credentials = await this.assume(connection);
    const caller = await new STSClient({
      region: connection.region,
      credentials,
    }).send(new GetCallerIdentityCommand({}));
    if (caller.Account !== connection.accountId)
      throw new ConflictException("A role pertence a outra conta AWS.");
    const s3 = this.s3(connection, credentials);
    const input = {
      Bucket: connection.bucket,
      ExpectedBucketOwner: connection.accountId,
    };
    const [versioning, access, encryption, location] = await Promise.all([
      s3.send(new GetBucketVersioningCommand(input)),
      s3.send(new GetPublicAccessBlockCommand(input)),
      s3.send(new GetBucketEncryptionCommand(input)),
      s3.send(new GetBucketLocationCommand(input)),
    ]);
    const block = access.PublicAccessBlockConfiguration;
    if (
      versioning.Status !== "Enabled" ||
      !block?.BlockPublicAcls ||
      !block.BlockPublicPolicy ||
      !block.IgnorePublicAcls ||
      !block.RestrictPublicBuckets ||
      !encryption.ServerSideEncryptionConfiguration?.Rules?.length ||
      (location.LocationConstraint ?? "us-east-1") !== connection.region
    )
      throw new ConflictException(
        "O bucket de estado precisa estar na região selecionada, privado, criptografado e com versionamento habilitado.",
      );
  }
  async ensureSsoState(connection: CloudConnection) {
    if (connection.authMode !== "SSO")
      throw new ConflictException("Conexão SSO necessária.");
    const credentials = await this.assume(connection);
    await this.prepareState(connection, credentials);
  }
  async prepareState(
    connection: CloudConnection,
    credentials: Awaited<ReturnType<DeploymentCloud["assume"]>>,
  ) {
    const caller = await new STSClient({
      region: connection.region,
      credentials,
    }).send(new GetCallerIdentityCommand({}));
    if (caller.Account !== connection.accountId)
      throw new ConflictException(
        "A identidade AWS não corresponde à conta selecionada.",
      );
    const s3 = this.s3(connection, credentials);
    const base = {
      Bucket: connection.bucket,
      ExpectedBucketOwner: connection.accountId,
    };
    try {
      await s3.send(new HeadBucketCommand(base));
    } catch (error) {
      const failure = error as {
        name?: string;
        $metadata?: { httpStatusCode?: number };
      };
      if (
        failure.$metadata?.httpStatusCode !== 404 &&
        !["NotFound", "NoSuchBucket"].includes(failure.name ?? "")
      )
        throw error;
      await s3.send(
        new CreateBucketCommand({
          Bucket: connection.bucket,
          ...(connection.region === "us-east-1"
            ? {}
            : {
                CreateBucketConfiguration: {
                  LocationConstraint:
                    connection.region as BucketLocationConstraint,
                },
              }),
        }),
      );
    }
    await s3.send(
      new PutPublicAccessBlockCommand({
        ...base,
        PublicAccessBlockConfiguration: {
          BlockPublicAcls: true,
          BlockPublicPolicy: true,
          IgnorePublicAcls: true,
          RestrictPublicBuckets: true,
        },
      }),
    );
    await s3.send(
      new PutBucketEncryptionCommand({
        ...base,
        ServerSideEncryptionConfiguration: {
          Rules: [
            { ApplyServerSideEncryptionByDefault: { SSEAlgorithm: "AES256" } },
          ],
        },
      }),
    );
    await s3.send(
      new PutBucketVersioningCommand({
        ...base,
        VersioningConfiguration: { Status: "Enabled" },
      }),
    );
    await s3.send(
      new PutBucketPolicyCommand({
        ...base,
        Policy: JSON.stringify({
          Version: "2012-10-17",
          Statement: [
            {
              Effect: "Deny",
              Principal: "*",
              Action: "s3:*",
              Resource: [
                `arn:aws:s3:::${connection.bucket}`,
                `arn:aws:s3:::${connection.bucket}/*`,
              ],
              Condition: { Bool: { "aws:SecureTransport": "false" } },
            },
            {
              Effect: "Deny",
              Principal: "*",
              Action: "s3:DeleteBucket",
              Resource: `arn:aws:s3:::${connection.bucket}`,
            },
            {
              Effect: "Deny",
              Principal: "*",
              Action: ["s3:DeleteObject", "s3:DeleteObjectVersion"],
              Resource: `arn:aws:s3:::${connection.bucket}/environments/*/terraform.tfstate`,
            },
          ],
        }),
      }),
    );
    await s3.send(
      new PutBucketLifecycleConfigurationCommand({
        ...base,
        LifecycleConfiguration: {
          Rules: [
            {
              ID: "ExpireRunArtifacts",
              Status: "Enabled",
              Filter: { Prefix: "runs/" },
              Expiration: { Days: 7 },
              NoncurrentVersionExpiration: { NoncurrentDays: 7 },
            },
          ],
        },
      }),
    );
  }
  private s3(
    connection: CloudConnection,
    credentials: Awaited<ReturnType<DeploymentCloud["assume"]>>,
  ) {
    return new S3Client({ region: connection.region, credentials });
  }
  async prepare(
    connection: CloudConnection,
    run: CloudRun,
    snapshot: DeploymentSnapshot,
    projectOwnerId?: string,
  ) {
    const credentials = await this.assume(connection);
    const s3 = this.s3(connection, credentials);
    const prefix = `runs/${run.id}/${run.phase}`;
    let siteBuild;
    const buildSource =
      snapshot.container?.source ?? snapshot.lambda?.source ?? snapshot.site;
    if (buildSource && run.operation === "DEPLOY" && run.phase === "plan") {
      const ownerId = run.autoDeployBy ?? projectOwnerId;
      if (!this.source || !ownerId) throw new Error("SOURCE_UNAVAILABLE");
      const archive = await this.source
        .archive(
          ownerId,
          connection.projectId,
          buildSource,
          snapshot.lambda?.nodeHandlers,
          !!snapshot.container,
        )
        .catch((error: unknown) => {
          if (snapshot.lambda && !(error instanceof InvalidLambdaArtifact))
            throw new InvalidLambdaArtifact(
              "O infrAI não conseguiu preparar o código autorizado da Lambda para o build.",
            );
          throw error;
        });
      const sourceKey = `runs/${run.id}/site/source.zip`;
      await s3.send(
        new PutObjectCommand({
          Bucket: connection.bucket,
          ExpectedBucketOwner: connection.accountId,
          Key: sourceKey,
          Body: archive.bytes,
          ContentType: "application/zip",
          ServerSideEncryption: "AES256",
        }),
      );
      siteBuild = {
        ...archive.configuration,
        sourceKey,
        sourceHash: sha256(archive.bytes),
      };
    }
    const manifest = {
      runId: run.id,
      phase: run.phase,
      operation: run.operation,
      contentHash: run.contentHash,
      planHash: run.planHash,
      bucket: connection.bucket,
      accountId: connection.accountId,
      region: connection.region,
      stateKey: terraformStateKey(run.environmentId),
      prefix,
      ...snapshot,
      // The AWS signer may annotate the shared identity with internal $source.
      // Copy the wire fields instead of serializing the SDK's mutable object.
      credentials: {
        accessKeyId: credentials.accessKeyId,
        secretAccessKey: credentials.secretAccessKey,
        sessionToken: credentials.sessionToken,
      },
      ...(siteBuild ? { siteBuild } : {}),
      ...(run.siteBuildHash ? { siteBuildHash: run.siteBuildHash } : {}),
      destroyApproved:
        run.operation === "DESTROY" &&
        run.phase === "apply" &&
        !!run.approvedBy &&
        !!run.approvedAt,
    };
    await s3.send(
      new PutObjectCommand({
        Bucket: connection.bucket,
        ExpectedBucketOwner: connection.accountId,
        Key: `${prefix}/input.json`,
        Body: JSON.stringify(manifest),
        ServerSideEncryption: "AES256",
        ContentType: "application/json",
      }),
    );
    return getSignedUrl(
      s3,
      new GetObjectCommand({
        Bucket: connection.bucket,
        ExpectedBucketOwner: connection.accountId,
        Key: `${prefix}/input.json`,
      }),
      { expiresIn: 900 },
    );
  }
  async readPlanLog(connection: CloudConnection, run: CloudRun) {
    const s3 = this.s3(connection, await this.assume(connection));
    try {
      for (const Key of [planLogKey(run.id), legacyPlanLogKey(run.id)]) {
        try {
          const object = await s3.send(
            new GetObjectCommand({
              Bucket: connection.bucket,
              ExpectedBucketOwner: connection.accountId,
              Key,
            }),
          );
          if ((object.ContentLength ?? 0) > 1_100_000)
            throw new Error("PLAN_LOG_TOO_LARGE");
          const log = planLogSchema.parse(
            JSON.parse(await object.Body!.transformToString()),
          );
          if (
            log.runId !== run.id ||
            log.contentHash !== run.contentHash ||
            (run.planHash && log.planHash !== run.planHash)
          )
            throw new Error("PLAN_LOG_MISMATCH");
          return log.text;
        } catch (error) {
          if (
            !(error instanceof Error) ||
            !["NoSuchKey", "NotFound"].includes(error.name)
          )
            throw error;
        }
      }
      return null;
    } finally {
      s3.destroy();
    }
  }
  async readCloudFrontUrls(connection: CloudConnection, environmentId: string) {
    const s3 = this.s3(connection, await this.assume(connection));
    try {
      const object = await s3.send(
        new GetObjectCommand({
          Bucket: connection.bucket,
          ExpectedBucketOwner: connection.accountId,
          Key: terraformStateKey(environmentId),
        }),
        { abortSignal: AbortSignal.timeout(10000) },
      );
      if ((object.ContentLength ?? 0) > 16_000_000)
        throw new Error("TERRAFORM_STATE_TOO_LARGE");
      const { resources } = terraformStateResources.parse(
        JSON.parse(await object.Body!.transformToString()),
      );
      const domains = new Set<string>();
      for (const resource of resources) {
        if (
          resource.mode !== "managed" ||
          resource.type !== "aws_cloudfront_distribution"
        )
          continue;
        for (const instance of resource.instances) {
          const domain = instance.attributes?.domain_name;
          if (
            !instance.deposed &&
            typeof domain === "string" &&
            /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudfront\.net$/.test(
              domain,
            )
          )
            domains.add(`https://${domain}/`);
        }
      }
      return [...domains].sort();
    } catch (error) {
      if (error instanceof Error && error.name === "NoSuchKey") return [];
      throw error;
    } finally {
      s3.destroy();
    }
  }
  async inspect(connection: CloudConnection, run: CloudRun) {
    const s3 = this.s3(connection, await this.assume(connection));
    const base = {
      Bucket: connection.bucket,
      ExpectedBucketOwner: connection.accountId,
    };
    try {
      const object = await s3.send(
        new GetObjectCommand({
          ...base,
          Key: `runs/${run.id}/${run.phase}/result.json`,
        }),
      );
      if ((object.ContentLength ?? 0) > 1_000_000)
        throw new Error("REPORT_TOO_LARGE");
      return {
        report: resultSchema.parse(
          JSON.parse(await object.Body!.transformToString()),
        ),
        progress: null,
      };
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !["NoSuchKey", "NotFound"].includes(error.name)
      )
        throw error;
    }
    try {
      const object = await s3.send(
        new GetObjectCommand({
          ...base,
          Key: `runs/${run.id}/${run.phase}/progress.json`,
        }),
      );
      if ((object.ContentLength ?? 0) > 100_000)
        throw new Error("PROGRESS_TOO_LARGE");
      return {
        report: null,
        progress: z
          .object({ logs: z.array(z.string().max(500)).max(100) })
          .parse(JSON.parse(await object.Body!.transformToString())).logs,
      };
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !["NoSuchKey", "NotFound"].includes(error.name)
      )
        throw error;
      return { report: null, progress: null };
    }
  }
}
