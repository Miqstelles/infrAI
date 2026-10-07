import { JobsService } from "../jobs/jobs.service.js";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import { GitHubRepository } from "../github/github.repository.js";
import { SourceRepository } from "../source/source.repository.js";
import { TerraformRepository } from "./terraform.repository.js";
import { awsTemplate, digest } from "./aws-template.js";
import { TerraformValidator } from "./terraform-validator.js";
import { GitHubPublisher } from "./github-publisher.js";
import { approvedArchitectureSchema } from "./architecture.contracts.js";
import { validArtifactFiles } from "./artifact-files.js";
import { dynamicArchitectureSchema } from "./architecture.contracts.js";
import { validDynamicFiles } from "./dynamic-files.js";
import { AgentConfig } from "../agent/agent.config.js";
import { errorFields, logEvent } from "../observability/logging.js";

const reportSchema = z.object({
  valid: z.literal(true),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  files: z
    .array(
      z.object({
        path: z.string(),
        content: z.string().max(100000),
      }),
    )
    .min(4)
    .max(28)
    .refine(
      (files) =>
        validArtifactFiles(files, true, true) || validDynamicFiles(files),
    ),
});
@Injectable()
export class TerraformService {
  constructor(
    private readonly repository: TerraformRepository,
    private readonly sources: SourceRepository,
    private readonly github: GitHubRepository,
    private readonly validator: TerraformValidator,
    private readonly publisher: GitHubPublisher,
    private readonly agentConfig: AgentConfig,
    private readonly jobs: JobsService,
  ) {}
  async prepare(ownerId: string, projectId: string, recommendationId: string) {
    const connection = await this.github.connectedProject(ownerId, projectId);
    if (!connection)
      throw new NotFoundException("Conecte um repositório ativo.");
    const snapshot = await this.sources.latest(ownerId, projectId);
    const inspection = snapshot?.inspectionReport as
      { repository?: string; hasExistingTerraform?: boolean } | undefined;
    if (
      !snapshot?.commitSha ||
      !snapshot.gitRef ||
      snapshot.repositoryConnectionId !== connection.id ||
      inspection?.repository !== connection.fullName
    )
      throw new ConflictException(
        "Leia o código do repositório atual antes de gerar Terraform.",
      );
    if (inspection.hasExistingTerraform)
      throw new ConflictException(
        "Já existe Terraform no repositório. A versão atual não altera infraestrutura existente automaticamente.",
      );
    const alternative = await this.repository.alternative(
      ownerId,
      projectId,
      recommendationId,
    );
    const spec = alternative.architectureSpec as {
      provider?: string;
      services?: unknown;
      resources?: unknown;
      connections?: unknown;
    } | null;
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
          "Recursos inválidos. Peça e confirme uma nova arquitetura.",
        );
      const generation = await this.repository.enqueue(ownerId, projectId, {
        alternativeId: alternative.id,
        snapshotId: snapshot.id,
        jobInput: {
          ownerId,
          projectId,
          connectionId: connection.id,
          repository: connection.fullName,
          branch: snapshot.gitRef,
          commitSha: snapshot.commitSha,
          architecture: parsed.data,
          summary: alternative.description,
          assumptions: alternative.recommendation?.assumptions ?? [],
        },
      });
      logEvent("info", "job.enqueued", {
        worker: "terraform",
        jobId: generation.id,
        projectId,
      });
      await this.jobs?.dispatchAfterCommit(generation.queueJobId);
      return this.get(ownerId, projectId, generation.id);
    }
    if (
      alternative.items.some(
        (item) => item.cloudService.provider.slug !== "aws",
      )
    )
      throw new BadRequestException(
        "Selecione uma arquitetura AWS no consultor; outros provedores ainda não têm templates nesta versão.",
      );
    const unpriced = alternative.estimatedMonthlyCost === null;
    const approved = unpriced
      ? approvedArchitectureSchema.safeParse({
          provider: spec?.provider,
          services: spec?.services,
          ...(spec?.connections !== undefined
            ? { connections: spec.connections }
            : {}),
        })
      : null;
    if (unpriced && !approved?.success)
      throw new ConflictException(
        "Arquitetura sem custo inválida. Peça uma nova proposta e confirme.",
      );
    const services = approved?.success
      ? approved.data.services.map(({ slug, quantity }) => ({ slug, quantity }))
      : alternative.items.map((item) => ({
          slug: item.cloudService.slug,
          quantity: Number(item.quantity),
        }));
    const validated = await this.validator.validate(
      awsTemplate(services, snapshot.commitSha, unpriced),
    );
    const generation = await this.repository.save({
      alternativeId: alternative.id,
      snapshotId: snapshot.id,
      connectionId: connection.id,
      branch: snapshot.gitRef,
      commitSha: snapshot.commitSha,
      services,
      ...validated,
    });
    return this.get(ownerId, projectId, generation.id);
  }
  async latest(ownerId: string, projectId: string) {
    const generation = await this.repository.latest(ownerId, projectId);
    return generation ? this.get(ownerId, projectId, generation.id) : null;
  }
  async get(ownerId: string, projectId: string, id: string) {
    const generation = await this.repository.get(ownerId, projectId, id);
    if (generation.status && generation.status !== "CONCLUIDA")
      return {
        id: generation.id,
        valid: false,
        contentHash: "",
        files: [],
        generationStatus: generation.status,
        stage: generation.stage,
        errorCode:
          (generation.sanitizedError as { code?: string } | null)?.code ?? null,
        baseCommitSha: generation.sourceSnapshot?.commitSha ?? "",
        baseBranch: "",
        headBranch: "",
        status: generation.status,
        pullRequestUrl: null,
        expiresAt: null,
      };
    const parsed = reportSchema.safeParse(generation.validationReport);
    if (
      !parsed.success ||
      digest(parsed.data.files) !== parsed.data.contentHash
    )
      throw new ConflictException(
        "Artefato inválido ou de versão antiga. Gere novamente.",
      );
    return {
      id: generation.id,
      generationStatus: "CONCLUIDA",
      stage: "COMPLETED",
      errorCode: null,
      ...parsed.data,
      baseCommitSha: generation.sourceSnapshot?.commitSha,
      baseBranch: generation.repositoryDelivery?.baseBranch,
      headBranch: generation.repositoryDelivery?.headBranch,
      status: generation.repositoryDelivery?.status,
      pullRequestUrl: generation.repositoryDelivery?.pullRequestUrl,
      expiresAt: generation.artifact?.expiresAt,
    };
  }
  async publish(
    ownerId: string,
    projectId: string,
    id: string,
    contentHash: string,
  ) {
    const preview = await this.get(ownerId, projectId, id);
    if (!preview.valid || preview.contentHash !== contentHash)
      throw new ConflictException(
        "O conteúdo revisado não corresponde ao artefato.",
      );
    const generation = await this.repository.get(ownerId, projectId, id);
    const delivery = generation.repositoryDelivery;
    const connection = await this.github.connectedProject(ownerId, projectId);
    if (
      !delivery ||
      !connection ||
      delivery.repositoryConnectionId !== connection.id ||
      (generation.sourceSnapshot?.inspectionReport as { repository?: string })
        ?.repository !== connection.fullName
    )
      throw new ConflictException("A conexão mudou; gere um novo artefato.");
    if (delivery.pullRequestUrl) return preview;
    if (
      !generation.artifact ||
      generation.artifact.expiresAt <= new Date() ||
      !generation.sourceSnapshot ||
      generation.sourceSnapshot.expiresAt <= new Date()
    )
      throw new ConflictException("Artefato expirado. Refaça a análise.");
    const startedAt = new Date();
    await this.repository.claim(delivery.id, startedAt);
    logEvent("info", "terraform.publish_started", { jobId: id, projectId });
    try {
      const pull = await this.publisher.publish({
        installationId: Number(connection.installation.githubInstallationId),
        repositoryId: Number(connection.githubRepositoryId),
        owner: connection.ownerLogin,
        repo: connection.name,
        branch: delivery.baseBranch,
        baseSha: delivery.baseCommitSha,
        headBranch: delivery.headBranch,
        files: preview.files,
        contentHash,
      });
      await this.repository.complete(
        delivery.id,
        startedAt,
        pull.headSha,
        pull.number,
        pull.url,
      );
      logEvent("info", "terraform.publish_completed", {
        jobId: id,
        projectId,
        durationMs: Date.now() - startedAt.getTime(),
      });
      return this.get(ownerId, projectId, id);
    } catch (error) {
      logEvent("error", "terraform.publish_failed", {
        ...errorFields(error),
        jobId: id,
        projectId,
      });
      await this.repository.fail(delivery.id, startedAt);
      throw error;
    }
  }
}
