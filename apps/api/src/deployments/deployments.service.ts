import {
  ConflictException,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { DeploymentsRepository } from "./deployments.repository.js";
import { DeploymentCloud } from "./deployment-cloud.js";
import { JobsService } from "../jobs/jobs.service.js";
import { awsBootstrap } from "./aws-bootstrap.js";
import {
  connectionInput,
  environmentInput,
  planInput,
  approvalInput,
  snapshotSchema,
  snapshotHash,
  sealSnapshot,
  openSnapshot,
  changesSchema,
  requiresDataLossApproval,
  deployInput,
  type DeploymentSnapshot,
  siteSettingsSchema,
} from "./deployment.contracts.js";
import { SiteSourceService } from "./site-source.service.js";
import { hasStaticSiteBuild } from "./site-assets.js";
import {
  inspectDeploymentFiles,
  normalizeCloudFrontOutput,
} from "../terraform/hcl-policy.js";
import {
  automaticBucketVariables,
  fillBucketNames,
  InvalidAwsConfiguration,
} from "./aws-deployment-inputs.js";
import { Optional } from "@nestjs/common";
import { digest } from "../terraform/aws-template.js";
import { validArtifactFiles } from "../terraform/artifact-files.js";
import { validDynamicFiles } from "../terraform/dynamic-files.js";
import { checkedBundle, terraformFiles } from "../codebase/terraform-bundle.js";
import { ProjectsRepository } from "../projects/projects.repository.js";
import { logEvent } from "../observability/logging.js";
import { lambdaBucketName } from "./lambda-artifacts.js";
import { sha256 } from "./deployment.contracts.js";
import type { z } from "zod";

async function deploymentArtifactInputs(
  files: Array<{ path: string; content: string }>,
  sourceKind: "terraform" | "codebase",
) {
  const configuration = await inspectDeploymentFiles(terraformFiles(files));
  const automatic = new Set(
    automaticBucketVariables(configuration).map((variable) => variable.name),
  );
  if (configuration.lambdaArtifact) {
    automatic.add(configuration.lambdaArtifact.bucketVariable);
    automatic.add(configuration.lambdaArtifact.keyVariable);
  }
  if (configuration.containerArtifact)
    automatic.add(configuration.containerArtifact.imageVariable);
  const staticSite =
    sourceKind === "codebase" &&
    configuration.staticSiteTarget &&
    !configuration.lambdaArtifact &&
    !configuration.containerArtifact &&
    hasStaticSiteBuild(files);
  return {
    requiredVariables: configuration.requiredVariables.filter(
      (variable) => !automatic.has(variable.name),
    ),
    ...(configuration.lambdaArtifact
      ? { lambdaArtifact: configuration.lambdaArtifact }
      : {}),
    ...(configuration.containerArtifact
      ? { containerArtifact: true as const }
      : {}),
    ...(staticSite ? { staticSite: true as const } : {}),
  };
}

@Injectable()
export class DeploymentsService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private reconciling = false;
  private reconciliationCursor: string | undefined;
  constructor(
    private readonly repository: DeploymentsRepository,
    private readonly cloud: DeploymentCloud,
    private readonly projects: ProjectsRepository,
    private readonly jobs: JobsService,
    @Optional() private readonly source?: SiteSourceService,
  ) {}
  onModuleInit() {
    if (this.cloud.available()) {
      this.timer = setInterval(() => {
        void this.reconcile();
      }, 15000);
      this.timer.unref();
    }
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  async status(ownerId: string, projectId: string) {
    const project = await this.projects.assertOwned(ownerId, projectId);
    if (!this.cloud.available())
      return {
        enabled: false,
        project,
        connections: [],
        environments: [],
        artifacts: [],
      };
    try {
      const [state, artifacts] = await Promise.all([
        this.repository.list(ownerId, projectId),
        this.artifactOptions(ownerId, projectId),
      ]);
      return { enabled: true, ...state, artifacts };
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        ["P2021", "P2022"].includes(String(error.code))
      )
        throw new ServiceUnavailableException({
          code: "DEPLOYMENT_SCHEMA_NOT_READY",
          message:
            "O servidor precisa atualizar a estrutura de deploy. Tente novamente após a atualização.",
        });
      throw error;
    }
  }
  async planLog(ownerId: string, projectId: string, runId: string) {
    const run = await this.repository.run(ownerId, projectId, runId);
    return {
      text: await this.cloud.readPlanLog(run.environment.connection, run),
    };
  }
  async cloudFrontUrls(
    ownerId: string,
    projectId: string,
    environmentId: string,
  ) {
    const environment = await this.repository.environment(
      ownerId,
      projectId,
      environmentId,
    );
    if (!environment.hasResources && !environment.needsReview)
      return { urls: [] };
    return {
      urls: await this.cloud.readCloudFrontUrls(
        environment.connection,
        environment.id,
      ),
    };
  }
  private async artifactOptions(ownerId: string, projectId: string) {
    const candidates = await this.repository.artifacts(ownerId, projectId);
    const result: Array<{
      id: string;
      sourceKind: "terraform" | "codebase";
      createdAt: Date;
      requiredVariables: Array<{
        name: string;
        type: string;
        sensitive: boolean;
      }>;
      lambdaArtifact?: {
        bucketVariable: string;
        keyVariable: string;
        nodeHandlers: string[];
      };
      containerArtifact?: boolean;
      staticSite?: boolean;
    }> = [];
    for (const candidate of candidates.terraform) {
      const report = candidate.validationReport as {
        valid?: boolean;
        files?: Array<{ path: string; content: string }>;
        contentHash?: string;
      } | null;
      if (
        report?.valid &&
        report.files &&
        digest(report.files) === report.contentHash &&
        (validArtifactFiles(report.files, true, true) ||
          validDynamicFiles(report.files))
      )
        result.push({
          id: candidate.id,
          sourceKind: "terraform",
          createdAt: candidate.createdAt,
          ...(await deploymentArtifactInputs(report.files, "terraform")),
        });
    }
    const codebase = candidates.codebase;
    if (codebase) {
      try {
        const report = checkedBundle(
          codebase.files as Array<{ path: string; content: string }>,
          codebase.terraformValidation,
        );
        if (report.valid)
          result.push({
            id: codebase.id,
            sourceKind: "codebase",
            createdAt: codebase.createdAt,
            ...(await deploymentArtifactInputs(
              codebase.files as Array<{ path: string; content: string }>,
              "codebase",
            )),
          });
      } catch {
        /* Unvalidated bundles are not executable. */
      }
    }
    return result;
  }
  async connect(
    ownerId: string,
    projectId: string,
    input: z.infer<typeof connectionInput>,
  ) {
    const settings = {
      ...this.cloud.settings(),
      issuer: this.cloud.oidcIssuer(),
    };
    const id = randomUUID();
    const connection = await this.repository.createConnection(
      ownerId,
      projectId,
      {
        id,
        accountId: input.accountId,
        region: input.region,
        executionPolicyArn: input.executionPolicyArn,
        externalId: randomUUID(),
        oidcIssuer: settings.issuer,
        roleArn: `arn:aws:iam::${input.accountId}:role/infrai-${id}`,
        bucket: `infrai-state-${input.accountId}-${id}`,
      },
    );
    return {
      connection,
      template: awsBootstrap({
        ...connection,
        issuer: settings.issuer,
        executionPolicyArn: input.executionPolicyArn,
      }),
    };
  }
  async template(ownerId: string, projectId: string, id: string) {
    const connection = await this.repository.connection(ownerId, projectId, id);
    if (connection.authMode === "SSO" || !connection.executionPolicyArn)
      throw new ConflictException(
        "Conexões SSO não precisam de template CloudFormation.",
      );
    return awsBootstrap({
      ...connection,
      executionPolicyArn: connection.executionPolicyArn,
      issuer: connection.oidcIssuer ?? this.cloud.oidcIssuer(),
    });
  }
  async verify(ownerId: string, projectId: string, id: string) {
    const connection = await this.repository.connection(ownerId, projectId, id);
    try {
      if (connection.authMode === "SSO" && !connection.verifiedAt)
        await this.cloud.ensureSsoState(connection);
      await this.cloud.verify({
        ...connection,
        oidcIssuer:
          connection.authMode === "SSO"
            ? null
            : (connection.oidcIssuer ?? this.cloud.oidcIssuer()),
      });
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      throw new ConflictException(
        connection.authMode === "SSO"
          ? "Não foi possível preparar o estado AWS. O perfil SSO precisa permitir criar e configurar o bucket de estado. Verifique as permissões e tente novamente."
          : "Não foi possível verificar o acesso AWS. Confira a stack, a região, a policy de execução e a relação de confiança.",
      );
    }
    await this.repository.verifyConnection(
      id,
      connection.authMode === "SSO"
        ? null
        : (connection.oidcIssuer ?? this.cloud.oidcIssuer()),
    );
    return { verified: true };
  }
  createEnvironment(
    ownerId: string,
    projectId: string,
    input: z.infer<typeof environmentInput>,
  ) {
    this.cloud.settings();
    return this.repository.createEnvironment(ownerId, projectId, {
      ...input,
      id: randomUUID(),
    });
  }
  async plan(
    ownerId: string,
    projectId: string,
    environmentId: string,
    input: z.infer<typeof planInput>,
    automatic?: {
      settings?: z.infer<typeof siteSettingsSchema>;
      projectName: string;
      reviewPlan?: boolean;
    },
  ) {
    const { key } = this.cloud.settings();
    const env = await this.repository.environment(
      ownerId,
      projectId,
      environmentId,
    );
    if (!env.connection.verifiedAt)
      throw new ConflictException(
        "Verifique a conexão AWS antes de continuar.",
      );
    this.cloud.assertConnection(env.connection);
    const runId = randomUUID();
    let snapshot: DeploymentSnapshot;
    if (input.operation === "DESTROY") {
      if (!env.lastSnapshot)
        throw new ConflictException(
          "Este ambiente ainda não tem uma implantação para destruir.",
        );
      snapshot = openSnapshot(env.lastSnapshot, key, env.id);
      snapshot = snapshotSchema.parse({
        ...snapshot,
        files: (await inspectDeploymentFiles(snapshot.files, true, "DESTROY"))
          .files,
      });
    } else {
      if (!input.artifactId || !input.sourceKind)
        throw new ConflictException("Selecione um pacote Terraform validado.");
      const options = await this.artifactOptions(ownerId, projectId);
      if (
        !options.some(
          (item) =>
            item.id === input.artifactId &&
            item.sourceKind === input.sourceKind,
        )
      )
        throw new ConflictException(
          "O pacote não está validado para execução. Corrija e valide o Terraform antes de implantar.",
        );
      const candidates = await this.repository.artifacts(ownerId, projectId);
      let files: Array<{ path: string; content: string }>;
      if (input.sourceKind === "terraform") {
        const report = candidates.terraform.find(
          (item) => item.id === input.artifactId,
        )?.validationReport as
          | {
              valid?: boolean;
              files?: Array<{ path: string; content: string }>;
              contentHash?: string;
            }
          | undefined;
        if (
          !report?.valid ||
          !report.files ||
          digest(report.files) !== report.contentHash ||
          !(
            validArtifactFiles(report.files, true, true) ||
            validDynamicFiles(report.files)
          )
        )
          throw new ConflictException(
            "O pacote mudou. Atualize a lista e gere um novo plano.",
          );
        files = report.files;
      } else {
        const candidate = candidates.codebase;
        if (!candidate || candidate.id !== input.artifactId)
          throw new ConflictException(
            "A codebase mudou. Atualize a lista de pacotes.",
          );
        files = candidate.files as Array<{ path: string; content: string }>;
        if (!checkedBundle(files, candidate.terraformValidation).valid)
          throw new ConflictException("Valide a codebase antes de implantar.");
      }
      const tfFiles = (files as Array<{ path: string; content: string }>)
        .filter(
          (file) =>
            file.path.endsWith(".tf") ||
            file.path === "infra/terraform/.terraform.lock.hcl",
        )
        .filter((file) => file.path.startsWith("infra/terraform/"));
      const configuration = await inspectDeploymentFiles(
        await normalizeCloudFrontOutput(tfFiles),
        true,
      );
      const previousSnapshot = env.lastSnapshot
        ? openSnapshot(env.lastSnapshot, key, env.id)
        : undefined;
      const previous = previousSnapshot?.variables ?? {};
      const variables: Record<string, unknown> = {
        ...(automatic ? previous : {}),
        ...input.variables,
        aws_region: env.connection.region,
      };
      const lambdaCode = configuration.lambdaArtifact;
      const containerCode = configuration.containerArtifact;
      let container: DeploymentSnapshot["container"];
      if (
        automatic &&
        containerCode &&
        !Object.hasOwn(input.variables, containerCode.imageVariable)
      ) {
        if (!this.source || lambdaCode || automatic.settings)
          throw new ConflictException(
            "Selecione o deploy de infraestrutura com o código da aplicação para construir a imagem ECS.",
          );
        container = {
          source: await this.source.pin(
            ownerId,
            projectId,
            siteSettingsSchema.parse({}),
            input.sourceKind === "codebase"
              ? files
              : (candidates.codebase?.files as
                  Array<{ path: string; content: string }> | undefined),
            "container",
          ),
          ...containerCode,
        };
        // Terraform needs a syntactically valid value for the registry-only plan.
        // The full plan uses the verified ECR digest instead.
        variables[containerCode.imageVariable] =
          `${env.connection.accountId}.dkr.ecr.${env.connection.region}.amazonaws.com/infrai-preparando:${runId}`;
      }
      let lambda: DeploymentSnapshot["lambda"];
      if (lambdaCode) {
        if (!this.source || !lambdaCode.nodeHandlers.length)
          throw new ConflictException(
            "O build automático da Lambda exige um handler Node.js declarado no Terraform.",
          );
        if (automatic?.settings)
          throw new ConflictException(
            "Selecione o deploy de infraestrutura para publicar a Lambda.",
          );
        lambda = {
          source: await this.source.pin(
            ownerId,
            projectId,
            siteSettingsSchema.parse({}),
            input.sourceKind === "codebase"
              ? files
              : (candidates.codebase?.files as
                  Array<{ path: string; content: string }> | undefined),
            "lambda",
          ),
          nodeHandlers: lambdaCode.nodeHandlers,
          bucket: lambdaBucketName({
            ...env.connection,
            environmentId: env.id,
          }),
          key: `packages/${sha256(runId)}.zip`,
        };
        variables[lambdaCode.bucketVariable] = lambda.bucket;
        variables[lambdaCode.keyVariable] = lambda.key;
      }
      try {
        fillBucketNames(configuration, env, variables, previous);
      } catch (error) {
        if (error instanceof InvalidAwsConfiguration)
          throw new ConflictException(error.message);
        throw error;
      }
      if (automatic) {
        const slug = (value: string) =>
          value
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 40);
        const known: Record<string, string> = {
          project_name: slug(automatic.projectName),
          environment: slug(env.name),
          environment_name: slug(env.name),
        };
        for (const variable of configuration.requiredVariables)
          if (!Object.hasOwn(variables, variable.name) && known[variable.name])
            variables[variable.name] = known[variable.name]!;
        const missing = configuration.requiredVariables.filter(
          (v) => !Object.hasOwn(variables, v.name),
        );
        if (missing.length)
          throw new ConflictException(
            `Preencha as variáveis obrigatórias para fazer o deploy: ${missing.map((v) => v.name).join(", ")}.`,
          );
      }
      snapshot = snapshotSchema.parse({
        files: configuration.files,
        variables,
        artifactId: input.artifactId,
        sourceKind: input.sourceKind,
        ...(lambda ? { lambda } : {}),
        ...(container ? { container } : {}),
      });
      if (automatic?.settings) {
        if (!this.source)
          throw new ConflictException(
            "A publicação do frontend ainda não está habilitada.",
          );
        snapshot = snapshotSchema.parse({
          ...snapshot,
          site: await this.source.pin(
            ownerId,
            projectId,
            automatic.settings,
            input.sourceKind === "codebase" ? files : undefined,
          ),
        });
      }
    }
    const run = await this.repository.createRun(
      ownerId,
      projectId,
      environmentId,
      {
        id: runId,
        operation: input.operation,
        contentHash: snapshotHash(snapshot),
        snapshot: sealSnapshot(snapshot, key, env.id),
        ...(automatic && !automatic.reviewPlan
          ? { autoDeployBy: ownerId }
          : {}),
      },
    );
    await this.jobs.dispatchAfterCommit(run.queueJobId);
    return { id: run.id };
  }
  async deploy(
    ownerId: string,
    projectId: string,
    input: z.infer<typeof deployInput>,
  ) {
    this.cloud.settings();
    const state = await this.repository.list(ownerId, projectId);
    let environmentId = input.environmentId;
    if (!environmentId) {
      const connections = state.connections.filter(
        (c) =>
          c.verifiedAt &&
          (c.authMode === "SSO"
            ? c.ssoSession?.status === "CONNECTED"
            : !!c.oidcIssuer),
      );
      const connectionId =
        input.connectionId ??
        (connections.length === 1 ? connections[0]!.id : undefined);
      if (!connectionId || !connections.some((c) => c.id === connectionId))
        throw new ConflictException(
          "Selecione a conta AWS para fazer o deploy.",
        );
      environmentId = (
        await this.repository.defaultEnvironment(
          ownerId,
          projectId,
          connectionId,
        )
      ).id;
    } else if (input.connectionId) {
      const environment = await this.repository.environment(
        ownerId,
        projectId,
        environmentId,
      );
      if (environment.connectionId !== input.connectionId)
        throw new ConflictException(
          "O ambiente selecionado pertence a outra conta AWS.",
        );
    }
    const options = (await this.artifactOptions(ownerId, projectId)).sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );
    const artifact = input.artifactId
      ? options.find(
          (a) =>
            a.id === input.artifactId &&
            (!input.sourceKind || a.sourceKind === input.sourceKind),
        )
      : options[0];
    if (!artifact)
      throw new ConflictException(
        input.kind === "site"
          ? "Gere e valide a infraestrutura S3 e CloudFront antes de publicar."
          : "Gere e valide o pacote Terraform antes de fazer o deploy.",
      );
    let settings: z.infer<typeof siteSettingsSchema> | undefined;
    if (
      input.kind === "site" &&
      !artifact.lambdaArtifact &&
      !artifact.containerArtifact
    ) {
      const environment = await this.repository.environment(
        ownerId,
        projectId,
        environmentId,
      );
      const previousSettings = environment.lastSnapshot
        ? openSnapshot(
            environment.lastSnapshot,
            this.cloud.settings().key,
            environment.id,
          ).site?.settings
        : undefined;
      settings = input.site ?? previousSettings ?? siteSettingsSchema.parse({});
    }
    const run = await this.plan(
      ownerId,
      projectId,
      environmentId,
      {
        operation: "DEPLOY",
        artifactId: artifact.id,
        sourceKind: artifact.sourceKind,
        variables: input.variables,
      },
      {
        ...(settings ? { settings } : {}),
        ...(input.reviewPlan ? { reviewPlan: true } : {}),
        projectName: state.project.name,
      },
    );
    return { ...run, environmentId };
  }
  async approve(
    ownerId: string,
    projectId: string,
    id: string,
    input: z.infer<typeof approvalInput>,
  ) {
    const { key } = this.cloud.settings();
    const run = await this.repository.run(ownerId, projectId, id);
    if (
      run.status !== "AWAITING_APPROVAL" ||
      run.planHash !== input.planHash ||
      !run.planExpiresAt ||
      run.planExpiresAt.getTime() <= Date.now()
    )
      throw new ConflictException(
        "O plano não está disponível para aprovação. Atualize o histórico e gere outro plano se necessário.",
      );
    this.cloud.assertConnection(run.environment.connection);
    const changes = changesSchema.parse(run.changes);
    if (input.environmentName !== run.environment.name)
      throw new ConflictException(
        "Digite o nome exato do ambiente para confirmar.",
      );
    if (
      requiresDataLossApproval(run.operation, changes) &&
      !input.acknowledgeDataLoss
    )
      throw new ConflictException(
        "Confirme que você revisou as exclusões e o impacto sobre os dados.",
      );
    const snapshot = openSnapshot(run.snapshot, key, run.environmentId);
    if (snapshotHash(snapshot) !== run.contentHash)
      throw new ConflictException("O pacote mudou. Gere um novo plano.");
    const approved = await this.repository.approve(
      ownerId,
      projectId,
      id,
      input.planHash,
    );
    await this.jobs.dispatchAfterCommit(approved.queueJobId);
    return { id };
  }
  async cancel(ownerId: string, projectId: string, id: string) {
    await this.repository.cancel(ownerId, projectId, id);
    return { cancelled: true };
  }
  async refresh(ownerId: string, projectId: string, id: string) {
    this.cloud.settings();
    const run = await this.repository.run(ownerId, projectId, id);
    try {
      await this.reconcileRun(run);
    } catch {
      await this.repository.markRecovery(run.id, run.phase);
    }
    return { refreshed: true };
  }
  private async reconcileRun(
    run: Awaited<ReturnType<DeploymentsRepository["pending"]>>[number],
  ) {
    if (run.status === "AWAITING_APPROVAL") {
      await this.repository.expire(run.id);
      return;
    }
    if (!["PLANNING", "APPLYING", "RECOVERY_REQUIRED"].includes(run.status))
      return;
    if (run.executor !== "RAILWAY") {
      await this.repository.markRecovery(run.id, run.phase);
      return;
    }
    if (!run.executionStartedAt) return; // A durable queued job is not a lost execution.
    const result = await this.cloud.inspect(run.environment.connection, run);
    if (result.report) {
      const nextJob = await this.repository.finish(
        run.id,
        run.phase,
        result.report,
        this.cloud.settings().key,
      );
      if (nextJob) await this.jobs.dispatchAfterCommit(nextJob);
    } else if (run.executorStoppedAt)
      await this.repository.finish(
        run.id,
        run.phase,
        null,
        this.cloud.settings().key,
      );
    else {
      if (result.progress)
        await this.repository.progress(run.id, run.phase, result.progress);
      if (!run.heartbeatAt || Date.now() - run.heartbeatAt.getTime() > 90_000)
        await this.repository.markRecovery(run.id, run.phase);
    }
  }
  async reconcile() {
    if (this.reconciling || !this.cloud.available()) return;
    this.reconciling = true;
    try {
      const runs = await this.repository.pending(this.reconciliationCursor);
      this.reconciliationCursor =
        runs.length === 100 ? runs.at(-1)?.id : undefined;
      for (let offset = 0; offset < runs.length; offset += 8)
        await Promise.allSettled(
          runs.slice(offset, offset + 8).map(async (run) => {
            try {
              await this.reconcileRun(run);
            } catch {
              await this.repository
                .markRecovery(run.id, run.phase)
                .catch(() => {});
              logEvent("warn", "deployment.reconciliation_deferred", {
                jobId: run.id,
              });
            }
          }),
        );
    } catch {
      logEvent("warn", "deployment.reconciliation_unavailable", {});
    } finally {
      this.reconciling = false;
    }
  }
}
