import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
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

@Injectable()
export class CodebaseService {
  constructor(
    private readonly repository: CodebaseRepository,
    private readonly projects: ProjectsRepository,
    private readonly generator: ScaffoldGenerator,
    private readonly oauth: GitHubOAuthStateService,
    private readonly config: GitHubConfig,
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
    const generated = await this.generator.generate(
      input.repositoryName,
      input.stack,
    );
    await this.repository.save(ownerId, projectId, { ...input, ...generated });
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
