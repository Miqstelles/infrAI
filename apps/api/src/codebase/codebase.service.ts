import {
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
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
} from "./terraform-bundle.js";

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
    if (this.environment.get("CODEBASE_WORKER_ENABLED") === "false")
      throw new ServiceUnavailableException(
        "O worker da entrega com Terraform está desabilitado na API.",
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
      const architecture = unpriced
        ? alternative.architectureSpec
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
    const backfill = !!current?.repositoryId && !!current.commitSha;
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
    const generated = backfill
      ? (() => {
          const files = scaffoldFilesSchema
            .parse(current!.files)
            .filter((file) => !file.path.startsWith("infra/terraform/"));
          return { files, contentHash: scaffoldHash(files) };
        })()
      : await this.generator.generate(input.repositoryName, input.stack);
    const deliveryMode = backfill
      ? ("TERRAFORM_PR" as const)
      : ("INITIAL" as const);
    const { recommendationId, alternativeId, ...target } = input;
    await this.repository.save(ownerId, projectId, {
      ...target,
      stack: backfill ? (current!.stack as typeof input.stack) : input.stack,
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
        scaffoldHash: generated.contentHash,
        summary: alternative.description.slice(0, 2000),
        assumptions: alternative.recommendation.assumptions ?? [],
        deliveryMode,
      },
    });
    return this.latest(ownerId, projectId);
  }
  async latest(ownerId: string, projectId: string) {
    await this.projects.findOwned(ownerId, projectId).then((p) => {
      if (!p) throw new NotFoundException("Projeto não encontrado.");
    });
    const artifact = await this.repository.get(ownerId, projectId);
    if (!artifact) return null;
    const files = scaffoldFilesSchema.parse(artifact.files);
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
