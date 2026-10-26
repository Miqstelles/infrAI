import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import {
  GitHubApiService,
  GitHubRequestError,
} from "../github/github-api.service.js";
import { CodebaseRepository } from "./codebase.repository.js";
import {
  publicationContextSchema,
  scaffoldFilesSchema,
  scaffoldHash,
  CodebaseError,
} from "./codebase.contracts.js";
import { errorFields, logEvent } from "../observability/logging.js";
import {
  checkedBundle,
  terraformBranch,
  terraformFiles,
} from "./terraform-bundle.js";
import { GitHubPublisher } from "../terraform/github-publisher.js";

type RemoteRepository = {
  id: number;
  name: string;
  owner: { id: number; login: string };
  html_url: string;
  description: string | null;
  private: boolean;
  archived: boolean;
  default_branch: string;
};
type RemoteCommit = {
  sha: string;
  message: string;
  tree: { sha: string };
  parents: { sha: string }[];
};

@Injectable()
export class CodebasePublisher {
  constructor(
    private readonly repository: CodebaseRepository,
    private readonly api: GitHubApiService,
    private readonly terraformPublisher: GitHubPublisher,
  ) {}
  async publish(
    ownerId: string,
    code: string,
    input: z.infer<typeof publicationContextSchema>,
  ) {
    const artifact = await this.repository.get(
      ownerId,
      input.projectId,
      input.artifactId,
    );
    if (!artifact) throw new NotFoundException("Codebase não encontrada.");
    const files = scaffoldFilesSchema.parse(artifact.files);
    if (
      artifact.contentHash !== input.contentHash ||
      scaffoldHash(files) !== input.contentHash
    )
      throw new ConflictException(
        "A codebase mudou. Revise os arquivos e autorize novamente.",
      );
    if (artifact.status === "PUBLISHED") return;
    if (artifact.status !== "READY")
      throw new ConflictException(
        "Aguarde a geração e validação do pacote completo.",
      );
    const bundle = checkedBundle(files, artifact.terraformValidation);
    if (
      artifact.installation.ownerId !== ownerId ||
      artifact.installation.status !== "ACTIVE"
    )
      throw new ForbiddenException("Reconecte sua instalação GitHub.");
    const lease = await this.repository.claim(
      ownerId,
      artifact.id,
      input.contentHash,
    );
    logEvent("info", "codebase.publish_started", {
      jobId: artifact.id,
      projectId: input.projectId,
    });
    try {
      const signal = AbortSignal.timeout(120_000);
      const token = await this.api.exchangeOAuthCode(code);
      const request = this.api.userClient(token.access_token, signal);
      const user = await request<{ id: number; login: string }>("/user");
      const installationId = Number(artifact.installation.githubInstallationId);
      await this.api.assertUserCanAccessInstallation(
        token.access_token,
        installationId,
      );
      const fresh = await this.api.getInstallation(installationId);
      if (
        fresh.suspended_at ||
        fresh.account.id !== Number(artifact.installation.accountId) ||
        fresh.account.login.toLowerCase() !==
          artifact.installation.accountLogin.toLowerCase() ||
        (fresh.account.type === "User" && user.id !== fresh.account.id)
      )
        throw new CodebaseError(
          "GITHUB_ACCOUNT_CHANGED",
          "Autorize a mesma conta GitHub que você conectou ao projeto.",
        );
      if (
        fresh.permissions.administration !== "write" ||
        fresh.permissions.contents !== "write"
      )
        throw new CodebaseError(
          "GITHUB_PERMISSIONS_REQUIRED",
          "Aprove Administration e Contents como Read and write na instalação do GitHub App.",
        );
      const owner = fresh.account.login;
      if (bundle.deliveryMode === "TERRAFORM_PR") {
        const writable = await request<{
          id: number;
          owner: { id: number };
          archived: boolean;
          permissions?: { push?: boolean };
        }>(
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(artifact.repositoryName)}`,
        );
        if (
          BigInt(writable.id) !== artifact.repositoryId ||
          writable.owner.id !== fresh.account.id ||
          writable.archived ||
          writable.permissions?.push !== true
        )
          throw new CodebaseError(
            "GITHUB_ACCESS_REJECTED",
            "A conta autorizada precisa ter acesso de escrita ao repositório publicado.",
          );
        if (fresh.permissions.pull_requests !== "write")
          throw new CodebaseError(
            "GITHUB_PR_PERMISSIONS_REQUIRED",
            "Aprove Pull requests como Read and write na instalação do GitHub App.",
          );
        if (
          !artifact.repositoryId ||
          !artifact.commitSha ||
          !artifact.defaultBranch
        )
          throw new CodebaseError(
            "REPOSITORY_CHANGED",
            "Confira a entrega já publicada antes de adicionar Terraform.",
          );
        await this.repository.checkpoint(artifact.id, lease, {});
        const pull = await this.terraformPublisher.publish({
          installationId,
          repositoryId: Number(artifact.repositoryId),
          owner,
          repo: artifact.repositoryName,
          branch: artifact.defaultBranch,
          baseSha: artifact.commitSha,
          headBranch: terraformBranch(input.contentHash),
          files: terraformFiles(files),
          contentHash: input.contentHash,
          acceptedWithErrors: bundle.acceptedWithErrors === true,
        });
        await this.repository.checkpoint(artifact.id, lease, {
          status: "PUBLISHED",
          pullRequestUrl: pull.url,
        });
        logEvent("info", "codebase.publish_completed", {
          jobId: artifact.id,
          projectId: input.projectId,
          filesCount: terraformFiles(files).length,
        });
        return;
      }
      const repoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(artifact.repositoryName)}`;
      const marker = `Created by infrAI [scaffold:${artifact.id}]`;
      const allowSelectedRepository = async (repositoryId: number) => {
        if (fresh.repository_selection !== "selected") return;
        await this.repository.checkpoint(artifact.id, lease, {});
        try {
          await request(
            `/user/installations/${installationId}/repositories/${repositoryId}`,
            { method: "PUT" },
          );
        } catch {
          throw new CodebaseError(
            "GITHUB_REPOSITORY_ACCESS_REQUIRED",
            "Autorize o novo repositório na instalação do GitHub App e retome a entrega.",
          );
        }
      };
      if (artifact.repositoryId)
        await allowSelectedRepository(Number(artifact.repositoryId));
      let remote: RemoteRepository | null = null;
      try {
        remote = await request<RemoteRepository>(repoPath);
      } catch (error) {
        if (!(
          error instanceof GitHubRequestError && error.upstreamStatus === 404
        ))
          throw error;
      }
      if (!remote) {
        if (artifact.repositoryId)
          throw new CodebaseError(
            "REPOSITORY_CHANGED",
            "O repositório publicado não está mais disponível.",
          );
        // All remote names and account identity come from the reviewed artifact.
        await this.repository.checkpoint(artifact.id, lease, {});
        try {
          remote = await request<RemoteRepository>(
            fresh.account.type === "User"
              ? "/user/repos"
              : `/orgs/${encodeURIComponent(owner)}/repos`,
            {
              method: "POST",
              body: JSON.stringify({
                name: artifact.repositoryName,
                private: artifact.private,
                auto_init: true,
                description: marker,
              }),
            },
          );
        } catch (error) {
          // Recover an uncertain creation response; never adopt another repository.
          if (signal.aborted) throw error;
          try {
            remote = await request<RemoteRepository>(repoPath);
          } catch {
            throw error;
          }
          if (remote.description !== marker) throw error;
        }
      }
      if (
        !Number.isSafeInteger(remote.id) ||
        remote.id < 1 ||
        remote.description !== marker ||
        remote.owner.id !== fresh.account.id ||
        remote.owner.login.toLowerCase() !== owner.toLowerCase() ||
        remote.name.toLowerCase() !== artifact.repositoryName.toLowerCase() ||
        remote.private !== artifact.private ||
        remote.archived ||
        remote.html_url !==
          `https://github.com/${remote.owner.login}/${remote.name}` ||
        (artifact.repositoryId && BigInt(remote.id) !== artifact.repositoryId)
      )
        throw new CodebaseError(
          "REPOSITORY_CONFLICT",
          "Já existe um repositório com esse nome ou o destino foi alterado. Nenhum arquivo existente foi substituído.",
        );
      if (!remote.default_branch || remote.default_branch.length > 255)
        throw new CodebaseError(
          "REPOSITORY_CHANGED",
          "O GitHub não retornou uma branch válida.",
        );
      await this.repository.checkpoint(artifact.id, lease, {
        repositoryId: BigInt(remote.id),
        repositoryUrl: remote.html_url,
        defaultBranch: remote.default_branch,
      });
      await allowSelectedRepository(remote.id);
      const refPath = `${repoPath}/git/ref/heads/${encodeURIComponent(remote.default_branch)}`;
      const head = await request<{ object: { sha: string } }>(refPath);
      const initial = await request<RemoteCommit>(
        `${repoPath}/git/commits/${head.object.sha}`,
      );
      let baseSha = artifact.baseCommitSha;
      if (!baseSha) {
        const initialTree = await request<{
          truncated: boolean;
          tree: { path: string; type: string }[];
        }>(`${repoPath}/git/trees/${initial.tree.sha}?recursive=1`);
        if (
          initialTree.truncated ||
          initialTree.tree.length !== 1 ||
          initialTree.tree[0]?.path !== "README.md" ||
          initialTree.tree[0].type !== "blob" ||
          initial.parents.length
        )
          throw new CodebaseError(
            "REPOSITORY_CHANGED",
            "O repositório foi modificado. A publicação não sobrescreve mudanças existentes.",
          );
        baseSha = head.object.sha;
        await this.repository.checkpoint(artifact.id, lease, {
          baseCommitSha: baseSha,
        });
      }
      const base = await request<RemoteCommit>(
        `${repoPath}/git/commits/${baseSha}`,
      );
      await this.repository.checkpoint(artifact.id, lease, {});
      const tree = await request<{ sha: string }>(`${repoPath}/git/trees`, {
        method: "POST",
        body: JSON.stringify({
          base_tree: base.tree.sha,
          tree: files.map((file) => ({
            path: file.path,
            mode: "100644",
            type: "blob",
            content: file.content,
          })),
        }),
      });
      const commitMarker = `infrai-scaffold: ${input.contentHash}`;
      let commitSha: string;
      if (head.object.sha !== baseSha) {
        if (
          initial.tree.sha !== tree.sha ||
          initial.parents.length !== 1 ||
          initial.parents[0]?.sha !== baseSha ||
          !initial.message.endsWith(commitMarker)
        )
          throw new CodebaseError(
            "REPOSITORY_CHANGED",
            "O repositório foi modificado. A publicação não faz force push.",
          );
        commitSha = head.object.sha;
      } else {
        const commit = await request<{ sha: string }>(
          `${repoPath}/git/commits`,
          {
            method: "POST",
            body: JSON.stringify({
              message: `feat: scaffold application with Better-T-Stack\n\n${commitMarker}`,
              tree: tree.sha,
              parents: [baseSha],
            }),
          },
        );
        await this.repository.checkpoint(artifact.id, lease, {});
        await request(
          `${repoPath}/git/refs/heads/${encodeURIComponent(remote.default_branch)}`,
          {
            method: "PATCH",
            body: JSON.stringify({ sha: commit.sha, force: false }),
          },
        );
        commitSha = commit.sha;
      }
      const verified = await request<{ object: { sha: string } }>(refPath);
      if (
        verified.object.sha !== commitSha ||
        !/^[a-f0-9]{40}$/.test(commitSha)
      )
        throw new CodebaseError(
          "REPOSITORY_CHANGED",
          "A branch mudou durante a publicação. Confira a entrega no GitHub.",
        );
      await this.repository.checkpoint(artifact.id, lease, {
        commitSha,
        status: "PUBLISHED",
      });
      logEvent("info", "codebase.publish_completed", {
        jobId: artifact.id,
        projectId: input.projectId,
        filesCount: files.length,
      });
    } catch (error) {
      const errorCode =
        error instanceof CodebaseError
          ? error.code
          : error instanceof GitHubRequestError &&
              [401, 403, 422].includes(error.upstreamStatus)
            ? "GITHUB_ACCESS_REJECTED"
            : "PUBLICATION_INTERRUPTED";
      await this.repository.fail(artifact.id, lease, errorCode);
      logEvent("error", "codebase.publish_failed", {
        ...errorFields(error),
        code: errorCode,
        jobId: artifact.id,
        projectId: input.projectId,
      });
      throw error;
    }
  }
}
