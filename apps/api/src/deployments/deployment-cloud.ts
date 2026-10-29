import {
  Injectable,
  ServiceUnavailableException,
  ConflictException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  STSClient,
  AssumeRoleCommand,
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
} from "@aws-sdk/client-s3";
import {
  ECSClient,
  RunTaskCommand,
  DescribeTasksCommand,
  DescribeTaskDefinitionCommand,
  ListTasksCommand,
  StopTaskCommand,
} from "@aws-sdk/client-ecs";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  resultSchema,
  sha256,
  type DeploymentSnapshot,
} from "./deployment.contracts.js";

export type CloudConnection = {
  accountId: string;
  region: string;
  roleArn: string;
  externalId: string;
  bucket: string;
};
export type CloudRun = {
  id: string;
  environmentId: string;
  operation: string;
  phase: string;
  contentHash: string;
  planHash: string | null;
  taskArn: string | null;
  phaseStartedAt: Date;
};
export class ExecutionUncertainError extends Error {}

@Injectable()
export class DeploymentCloud {
  constructor(private readonly config: ConfigService) {}
  settings() {
    const get = (name: string) => this.config.get<string>(name) ?? "";
    const principalArn = get("DEPLOYMENT_PRINCIPAL_ARN");
    const region = get("DEPLOYMENT_RUNNER_REGION");
    const cluster = get("DEPLOYMENT_ECS_CLUSTER");
    const taskDefinition = get("DEPLOYMENT_TASK_DEFINITION");
    const subnets = get("DEPLOYMENT_SUBNETS").split(",").filter(Boolean);
    const securityGroups = get("DEPLOYMENT_SECURITY_GROUPS")
      .split(",")
      .filter(Boolean);
    const key = Buffer.from(get("DEPLOYMENT_ENCRYPTION_KEY"), "base64");
    if (
      get("DEPLOYMENTS_ENABLED") !== "true" ||
      !/^arn:aws:iam::\d{12}:role\/.+$/.test(principalArn) ||
      !region ||
      !cluster ||
      !/^arn:aws:ecs:[\w-]+:\d{12}:task-definition\/[\w-]+:\d+$/.test(
        taskDefinition,
      ) ||
      !subnets.length ||
      !securityGroups.length ||
      key.length !== 32
    )
      throw new ServiceUnavailableException(
        "O deploy AWS ainda não foi habilitado neste servidor. A configuração do executor precisa ser concluída.",
      );
    return {
      principalArn,
      region,
      cluster,
      taskDefinition,
      subnets,
      securityGroups,
      key,
      assignPublicIp: get("DEPLOYMENT_ASSIGN_PUBLIC_IP") === "true",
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
  async assume(
    connection: CloudConnection,
    externalId: string | null = connection.externalId,
  ) {
    const client = new STSClient({ region: connection.region, maxAttempts: 2 });
    const result = await client.send(
      new AssumeRoleCommand({
        RoleArn: connection.roleArn,
        RoleSessionName: `infrai-${randomUUID()}`,
        ...(externalId === null ? {} : { ExternalId: externalId }),
        DurationSeconds: 3600,
      }),
    );
    const credentials = result.Credentials;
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
  async verify(connection: CloudConnection) {
    this.settings();
    // A third-party role must actually enforce this connection's ExternalId.
    let acceptsMissingExternalId = false;
    try {
      await this.assume(connection, null);
      acceptsMissingExternalId = true;
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !["AccessDenied", "AccessDeniedException"].includes(error.name)
      )
        throw error;
    }
    if (acceptsMissingExternalId)
      throw new ConflictException(
        "A role aceita acesso sem ExternalId. Recrie a relação de confiança com o template fornecido.",
      );
    const credentials = await this.assume(connection);
    const identity = await new STSClient({
      region: connection.region,
      credentials,
    }).send(new GetCallerIdentityCommand({}));
    if (identity.Account !== connection.accountId)
      throw new ConflictException("A role pertence a outra conta AWS.");
    const client = this.s3(connection, credentials);
    const input = {
      Bucket: connection.bucket,
      ExpectedBucketOwner: connection.accountId,
    };
    const [versioning, access, encryption, location] = await Promise.all([
      client.send(new GetBucketVersioningCommand(input)),
      client.send(new GetPublicAccessBlockCommand(input)),
      client.send(new GetBucketEncryptionCommand(input)),
      client.send(new GetBucketLocationCommand(input)),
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
  private s3(
    connection: CloudConnection,
    credentials: Awaited<ReturnType<DeploymentCloud["assume"]>>,
  ) {
    return new S3Client({ region: connection.region, credentials });
  }
  private ecs() {
    const settings = this.settings();
    return new ECSClient({ region: settings.region, maxAttempts: 1 });
  }
  private startedBy(run: CloudRun) {
    return sha256(`${run.id}:${run.phase}`).slice(0, 36);
  }
  async launch(
    connection: CloudConnection,
    run: CloudRun,
    snapshot: DeploymentSnapshot,
  ) {
    const settings = this.settings();
    const ecs = this.ecs();
    const definition = (
      await ecs.send(
        new DescribeTaskDefinitionCommand({
          taskDefinition: settings.taskDefinition,
        }),
      )
    ).taskDefinition;
    const container = definition?.containerDefinitions?.[0];
    if (
      definition?.taskRoleArn ||
      definition?.containerDefinitions?.length !== 1 ||
      container?.name !== "runner" ||
      !container.image?.includes("@sha256:") ||
      container.privileged ||
      container.environment?.length ||
      container.secrets?.length ||
      container.mountPoints?.length ||
      !definition.requiresCompatibilities?.includes("FARGATE")
    )
      throw new Error("UNSAFE_RUNNER_DEFINITION");
    const credentials = await this.assume(connection);
    const s3 = this.s3(connection, credentials);
    const prefix = `runs/${run.id}/${run.phase}`;
    const manifest = {
      runId: run.id,
      phase: run.phase,
      operation: run.operation,
      contentHash: run.contentHash,
      planHash: run.planHash,
      bucket: connection.bucket,
      accountId: connection.accountId,
      region: connection.region,
      stateKey: `environments/${run.environmentId}/terraform.tfstate`,
      prefix,
      ...snapshot,
      credentials,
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
    const url = await getSignedUrl(
      s3,
      new GetObjectCommand({
        Bucket: connection.bucket,
        ExpectedBucketOwner: connection.accountId,
        Key: `${prefix}/input.json`,
      }),
      { expiresIn: 900 },
    );
    // The task receives only a short-lived URL for this run. No platform task role,
    // API/database secrets or permanent customer credentials reach the container.
    const result = await ecs
      .send(
        new RunTaskCommand({
          cluster: settings.cluster,
          taskDefinition: settings.taskDefinition,
          launchType: "FARGATE",
          count: 1,
          clientToken: this.startedBy(run),
          startedBy: this.startedBy(run),
          enableExecuteCommand: false,
          networkConfiguration: {
            awsvpcConfiguration: {
              subnets: settings.subnets,
              securityGroups: settings.securityGroups,
              assignPublicIp: settings.assignPublicIp ? "ENABLED" : "DISABLED",
            },
          },
          overrides: {
            containerOverrides: [
              {
                name: "runner",
                command: ["node", "/runner/dist/deployment-runner-main.js"],
                environment: [{ name: "INFRAI_INPUT_URL", value: url }],
              },
            ],
          },
        }),
      )
      .catch((error: unknown) => {
        const response = error as {
          name?: string;
          $metadata?: { httpStatusCode?: number };
        };
        const status = response.$metadata?.httpStatusCode;
        if (
          status &&
          status >= 400 &&
          status < 500 &&
          response.name !== "ConflictException"
        )
          throw new Error("EXECUTOR_START_FAILED");
        throw new ExecutionUncertainError("TASK_DISPATCH_UNCERTAIN");
      });
    const taskArn = result.tasks?.[0]?.taskArn;
    if (!taskArn && result.failures?.length)
      throw new Error("EXECUTOR_START_FAILED");
    if (!taskArn) throw new ExecutionUncertainError("TASK_DISPATCH_UNCERTAIN");
    return taskArn;
  }
  async recoverTask(run: CloudRun) {
    const settings = this.settings();
    const ecs = this.ecs();
    // Never relaunch an operation whose RunTask response may have been lost.
    const matches = await ecs.send(
      new ListTasksCommand({
        cluster: settings.cluster,
        startedBy: this.startedBy(run),
      }),
    );
    if (matches.taskArns?.length === 1) return matches.taskArns[0]!;
    const stopped = await ecs.send(
      new ListTasksCommand({
        cluster: settings.cluster,
        desiredStatus: "STOPPED",
        maxResults: 100,
      }),
    );
    if (!stopped.taskArns?.length) return null;
    const tasks = await ecs.send(
      new DescribeTasksCommand({
        cluster: settings.cluster,
        tasks: stopped.taskArns,
      }),
    );
    const matching = tasks.tasks?.filter(
      (task) => task.startedBy === this.startedBy(run),
    );
    return matching?.length === 1 ? (matching[0]!.taskArn ?? null) : null;
  }
  async inspect(connection: CloudConnection, run: CloudRun) {
    if (!run.taskArn) return null;
    const settings = this.settings();
    const ecs = this.ecs();
    const result = await ecs.send(
      new DescribeTasksCommand({
        cluster: settings.cluster,
        tasks: [run.taskArn],
      }),
    );
    const task = result.tasks?.find((task) => task.taskArn === run.taskArn);
    if (!task || task.lastStatus !== "STOPPED") {
      if (task && Date.now() - run.phaseStartedAt.getTime() > 50 * 60000)
        await ecs.send(
          new StopTaskCommand({
            cluster: settings.cluster,
            task: run.taskArn,
            reason: "infrAI execution deadline",
          }),
        );
      if (task) {
        const credentials = await this.assume(connection);
        try {
          const progress = await this.s3(connection, credentials).send(
            new GetObjectCommand({
              Bucket: connection.bucket,
              ExpectedBucketOwner: connection.accountId,
              Key: `runs/${run.id}/${run.phase}/progress.json`,
            }),
          );
          if ((progress.ContentLength ?? 0) > 100_000) return null;
          return {
            progress: z
              .object({ logs: z.array(z.string().max(500)).max(100) })
              .parse(JSON.parse(await progress.Body!.transformToString())).logs,
          };
        } catch {
          return null;
        }
      }
      return null;
    }
    const credentials = await this.assume(connection);
    try {
      const object = await this.s3(connection, credentials).send(
        new GetObjectCommand({
          Bucket: connection.bucket,
          ExpectedBucketOwner: connection.accountId,
          Key: `runs/${run.id}/${run.phase}/result.json`,
        }),
      );
      if ((object.ContentLength ?? 0) > 1_000_000)
        throw new Error("REPORT_TOO_LARGE");
      const report = resultSchema.parse(
        JSON.parse(await object.Body!.transformToString()),
      );
      return { report };
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === "NoSuchKey" || error.name === "NotFound")
      )
        return { report: null };
      throw error;
    }
  }
}
