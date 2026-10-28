import { JobsService } from "../jobs/jobs.service.js";
import {
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CodebaseRepository } from "./codebase.repository.js";
import { ScaffoldGenerator } from "./scaffold-generator.js";
import { ProjectsRepository } from "../projects/projects.repository.js";
import { GitHubConfig } from "../github/github.config.js";
import { GitHubOAuthStateService } from "../github/github-oauth-state.service.js";
import {
  scaffoldFilesSchema,
  scaffoldHash,
  scaffoldStackSchema,
  type prepareCodebaseSchema,
} from "./codebase.contracts.js";
import type { z } from "zod";
import { TerraformRepository } from "../terraform/terraform.repository.js";
import { AgentConfig } from "../agent/agent.config.js";
import {
  approvedArchitectureSchema,
  dynamicArchitectureSchema,
} from "../terraform/architecture.contracts.js";
import {
  BUNDLE_VERSION,
  checkedBundle,
  terraformPlanSchema,
  planHash,
  generationInputSchema,
  mergeBundle,
} from "./terraform-bundle.js";
import {
  acceptRepair,
  acceptedErrorsSchema,
  repairReview,
} from "../terraform/generation-review.js";
import { CodebaseStackResolver } from "./codebase-stack-resolver.js";
import { isDeepStrictEqual } from "node:util";
import { InfracostService } from "../terraform/infracost.service.js";
import { costEstimateSchema } from "../terraform/cost-estimate.contracts.js";
import { digest } from "../terraform/aws-template.js";
import { terraformFiles } from "./terraform-bundle.js";

@Injectable()
export class CodebaseService {
  constructor(
    private readonly repository: CodebaseRepository,
    private readonly projects: ProjectsRepository,
    private readonly generator: ScaffoldGenerator,
    private readonly oauth: GitHubOAuthStateService,
    private readonly config: GitHubConfig,
    private readonly terraform: TerraformRepository,
    private readonly agentConfig: AgentConfig,
    private readonly environment: ConfigService,
    private readonly stackResolver: CodebaseStackResolver,
    private readonly jobs: JobsService,
    @Optional() private readonly costs?: InfracostService,
  ) {}
  async prepare(
    ownerId: string,
    projectId: string,
    input: z.infer<typeof prepareCodebaseSchema>,
  ) {
    const project = await this.projects.get(ownerId, projectId);
    if (project.origin !== "GREENFIELD")
      throw new ConflictException("Esta entrega é para ideias sem código.");
    if (!(await this.repository.installation(ownerId, input.installationId)))
      throw new NotFoundException(
        "Conecte uma instalação GitHub ativa da sua conta.",
      );
    const alternative = await this.terraform.alternative(
      ownerId,
      projectId,
      input.recommendationId,
      input.alternativeId,
    );
    const spec = alternative.architectureSpec as {
      provider?: unknown;
      resources?: unknown;
      connections?: unknown;
      codebaseStack?: unknown;
    } | null;
    let plan: z.infer<typeof terraformPlanSchema>;
    if (spec?.resources) {
      this.agentConfig.requireKey();
      const parsed = dynamicArchitectureSchema.safeParse({
        provider: spec.provider,
        resources: spec.resources,
        ...(spec.connections !== undefined
          ? { connections: spec.connections }
          : {}),
      });
      if (!parsed.success)
        throw new ConflictException(
          "A arquitetura aprovada precisa ser revisada antes de gerar Terraform.",
        );
      plan = { kind: "dynamic", architecture: parsed.data };
    } else {
      const unpriced = alternative.estimatedMonthlyCost === null;
      const legacy = alternative.architectureSpec as {
        provider?: unknown;
        services?: unknown;
        connections?: unknown;
      } | null;
      const architecture = unpriced
        ? {
            provider: legacy?.provider,
            services: legacy?.services,
            ...(legacy?.connections !== undefined
              ? { connections: legacy.connections }
              : {}),
          }
        : {
            provider: "aws",
            services: alternative.items.map((item) => ({
              slug: item.cloudService.slug,
              quantity: Number(item.quantity),
              justification: item.justification,
            })),
          };
      if (
        alternative.items.some(
          (item) => item.cloudService.provider.slug !== "aws",
        )
      )
        throw new ConflictException(
          "A entrega Terraform suporta arquiteturas AWS. Revise a proposta no consultor.",
        );
      const parsed = approvedArchitectureSchema.safeParse(architecture);
      if (!parsed.success)
        throw new ConflictException(
          "A arquitetura não possui recursos Terraform suportados. Peça uma proposta revisada no consultor.",
        );
      plan = { kind: "template", architecture: parsed.data, unpriced };
    }
    const current = await this.repository.get(ownerId, projectId);
    const previous = current?.generationInput as {
      recommendationId?: string;
      alternativeId?: string;
    } | null;
    const sameTarget =
      !!current &&
      current.installationId === input.installationId &&
      current.repositoryName === input.repositoryName &&
      current.private === input.private;
    const sameApproval =
      previous?.recommendationId === input.recommendationId &&
      previous.alternativeId === input.alternativeId;
    const sameStack =
      !input.stack || isDeepStrictEqual(input.stack, current?.stack);
    if (current?.status === "GENERATING") {
      if (sameTarget && sameApproval && sameStack)
        return this.latest(ownerId, projectId);
      throw new ConflictException(
        "A geração está em andamento. Aguarde antes de alterar o pacote.",
      );
    }
    const backfill = !!current?.repositoryId && !!current.commitSha;
    if (
      current?.status === "PUBLISHING" ||
      (current?.repositoryId && !backfill)
    )
      throw new ConflictException(
        "A publicação já começou. Retome a entrega existente.",
      );
    if (
      backfill &&
      current?.status === "PUBLISHED" &&
      current.terraformValidation
    )
      throw new ConflictException(
        "A entrega já contém Terraform. Revise o repositório ou o pull request publicado.",
      );
    if (
      backfill &&
      (current!.installationId !== input.installationId ||
        current!.repositoryName !== input.repositoryName ||
        current!.private !== input.private)
    )
      throw new ConflictException(
        "O destino já foi publicado. Mantenha a conta, o nome e a visibilidade para adicionar Terraform por PR.",
      );
    const reuseScaffold = backfill || (sameTarget && sameApproval && sameStack);
    const stack =
      backfill || (reuseScaffold && !input.stack)
        ? scaffoldStackSchema.parse(current!.stack)
        : (input.stack ??
          (await this.stackResolver.resolve({
            approvedStack: spec?.codebaseStack,
            project: { name: project.name, description: project.description },
            profile:
              spec?.codebaseStack !== undefined
                ? undefined
                : await this.repository.guidedProfile(
                    ownerId,
                    projectId,
                    input.recommendationId,
                  ),
            architecture: alternative.architectureSpec,
            summary: alternative.description.slice(0, 2000),
            assumptions: alternative.recommendation.assumptions ?? [],
          })));
    const generated =
      reuseScaffold && Array.isArray(current?.files) && current.files.length > 0
        ? (() => {
            const files = scaffoldFilesSchema
              .parse(current!.files)
              .filter((file) => !file.path.startsWith("infra/terraform/"));
            return { files, contentHash: scaffoldHash(files) };
          })()
        : { files: [], contentHash: scaffoldHash([]) };
    const deliveryMode = backfill
      ? ("TERRAFORM_PR" as const)
      : ("INITIAL" as const);
    const { recommendationId, alternativeId, ...target } = input;
    const queued = await this.repository.save(ownerId, projectId, {
      ...target,
      stack,
      ...generated,
      deliveryMode,
      generationInput: {
        version: BUNDLE_VERSION,
        ownerId,
        projectId,
        recommendationId,
        alternativeId,
        plan,
        planHash: planHash(recommendationId, alternativeId, plan),
        scaffoldHash: generated.files.length ? generated.contentHash : null,
        summary: alternative.description.slice(0, 2000),
        assumptions: alternative.recommendation.assumptions ?? [],
        deliveryMode,
      },
    });
    await this.jobs?.dispatchAfterCommit(queued?.queueJobId ?? null);
    return this.latest(ownerId, projectId);
  }
  async latest(ownerId: string, projectId: string) {
    await this.projects.findOwned(ownerId, projectId).then((p) => {
      if (!p) throw new NotFoundException("Projeto não encontrado.");
    });
    const artifact = await this.repository.get(ownerId, projectId);
    if (!artifact) return null;
    const files =
      Array.isArray(artifact.files) &&
      artifact.files.length === 0 &&
      ["GENERATING", "FAILED"].includes(artifact.status)
        ? []
        : scaffoldFilesSchema.parse(artifact.files);
    if (scaffoldHash(files) !== artifact.contentHash)
      throw new ConflictException("A codebase precisa ser gerada novamente.");
    return {
      id: artifact.id,
      repositoryName: artifact.repositoryName,
      private: artifact.private,
      stack: artifact.stack,
      installationId: artifact.installationId,
      accountLogin: artifact.installation.accountLogin,
      contentHash: artifact.contentHash,
      files,
      status: artifact.status,
      errorCode: artifact.errorCode,
      repositoryUrl: artifact.repositoryUrl,
      commitSha: artifact.commitSha,
      canRetry:
        artifact.status !== "PUBLISHING" ||
        !artifact.lockedUntil ||
        artifact.lockedUntil <= new Date(),
      stage: artifact.stage,
      costEstimate: (() => {
        const estimate = costEstimateSchema.safeParse(
          (artifact.terraformValidation as { costEstimate?: unknown } | null)
            ?.costEstimate,
        );
        return estimate.success &&
          estimate.data.terraformHash === digest(terraformFiles(files))
          ? estimate.data
          : null;
      })(),
      repair: ["GENERATING", "FAILED"].includes(artifact.status)
        ? repairReview(
            artifact.terraformValidation,
            artifact.status === "FAILED",
          )
        : null,
      acceptedWithErrors: acceptedErrorsSchema.safeParse(
        artifact.terraformValidation,
      ).success,
      diagnostics:
        acceptedErrorsSchema.safeParse(artifact.terraformValidation).data
          ?.diagnostics ?? [],
      terraformIncluded: (() => {
        try {
          checkedBundle(files, artifact.terraformValidation);
          return true;
        } catch {
          return false;
        }
      })(),
      terraformFileCount: files.filter(
        (file) =>
          file.path.startsWith("infra/terraform/") && file.path.endsWith(".tf"),
      ).length,
      recommendationId:
        (artifact.generationInput as { recommendationId?: string } | null)
          ?.recommendationId ?? null,
      pullRequestUrl: artifact.pullRequestUrl,
      deliveryMode:
        (artifact.generationInput as { deliveryMode?: string } | null)
          ?.deliveryMode ?? "INITIAL",
    };
  }
  async continueWithErrors(
    ownerId: string,
    projectId: string,
    id: string,
    contentHash: string,
  ) {
    const artifact = await this.repository.get(ownerId, projectId, id);
    if (!artifact) throw new NotFoundException("Codebase não encontrada.");
    if (
      artifact.status === "READY" &&
      acceptedErrorsSchema.safeParse(artifact.terraformValidation).success &&
      (artifact.terraformValidation as { reviewContentHash?: string })
        .reviewContentHash === contentHash
    )
      return this.latest(ownerId, projectId);
    if (artifact.installation.status !== "ACTIVE")
      throw new ConflictException("Reconecte o GitHub.");
    const input = generationInputSchema.parse(artifact.generationInput);
    if (input.ownerId !== ownerId || input.projectId !== projectId)
      throw new ConflictException("A geração não pertence a este projeto.");
    if (
      planHash(input.recommendationId, input.alternativeId, input.plan) !==
      input.planHash
    )
      throw new ConflictException(
        "A arquitetura mudou. Gere os arquivos novamente.",
      );
    await this.terraform.alternative(
      ownerId,
      projectId,
      input.recommendationId,
      input.alternativeId,
    );
    const scaffold = scaffoldFilesSchema.parse(artifact.files);
    if (scaffoldHash(scaffold) !== input.scaffoldHash)
      throw new ConflictException("A base mudou. Gere novamente.");
    const accepted = acceptRepair(
      artifact.terraformValidation,
      artifact.status === "FAILED",
      contentHash,
      ownerId,
    );
    const combined = mergeBundle(scaffold, accepted.files);
    const validation = {
      ...accepted.validation,
      version: BUNDLE_VERSION,
      reviewContentHash: contentHash,
      recommendationId: input.recommendationId,
      alternativeId: input.alternativeId,
      planHash: input.planHash,
      scaffoldHash: input.scaffoldHash!,
      terraformHash: scaffoldHash(accepted.files),
      deliveryMode: input.deliveryMode,
    };
    checkedBundle(combined, validation);
    await this.repository.finishGeneration(
      id,
      artifact.leaseId ?? "",
      combined,
      validation,
      { ownerId, projectId, contentHash },
    );
    return this.latest(ownerId, projectId);
  }
  async estimateCost(
    ownerId: string,
    projectId: string,
    id: string,
    contentHash: string,
    awsRegion?: string,
  ) {
    const artifact = await this.repository.get(ownerId, projectId, id);
    if (
      !artifact ||
      !["READY", "PUBLISHED"].includes(artifact.status) ||
      artifact.contentHash !== contentHash
    )
      throw new ConflictException(
        "A entrega mudou. Revise os arquivos novamente.",
      );
    const files = scaffoldFilesSchema.parse(artifact.files);
    const report = checkedBundle(files, artifact.terraformValidation);
    if (!report.valid)
      throw new ConflictException(
        "Corrija os erros do Terraform antes de estimar custos.",
      );
    if (!this.costs)
      throw new ConflictException("Estimativa de custo indisponível.");
    const estimate = await this.costs.estimate(
      terraformFiles(files),
      undefined,
      awsRegion,
    );
    await this.repository.updateCostEstimate(
      ownerId,
      projectId,
      id,
      contentHash,
      estimate,
    );
    return this.latest(ownerId, projectId);
  }
  async startPublication(
    ownerId: string,
    projectId: string,
    artifactId: string,
    contentHash: string,
  ) {
    const artifact = await this.repository.get(ownerId, projectId, artifactId);
    if (!artifact) throw new NotFoundException("Codebase não encontrada.");
    if (artifact.contentHash !== contentHash)
      throw new ConflictException(
        "A codebase mudou. Revise os novos arquivos antes de publicar.",
      );
    if (artifact.installation.status !== "ACTIVE")
      throw new ConflictException("Reconecte o GitHub antes de publicar.");
    if (artifact.status === "PUBLISHED")
      throw new ConflictException("Esta codebase já foi publicada.");
    if (artifact.status !== "READY")
      throw new ConflictException(
        "Aguarde a geração e validação do pacote completo antes de publicar.",
      );
    checkedBundle(
      scaffoldFilesSchema.parse(artifact.files),
      artifact.terraformValidation,
    );
    const state = await this.oauth.create(ownerId, {
      purpose: "codebase",
      projectId,
      artifactId,
      contentHash,
    });
    const url = new URL(
      "/v1/integrations/github/install/start",
      this.config.apiPublicUrl,
    );
    url.searchParams.set("state", state);
    url.searchParams.set("mode", "reconnect");
    return { startUrl: url.toString() };
  }
}
