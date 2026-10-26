import { ConflictException, Injectable } from "@nestjs/common";
import {
  GitHubApiService,
  GitHubRequestError,
} from "../github/github-api.service.js";
import type { ArtifactFile } from "./aws-template.js";
import type { TreeEntry } from "../source/source-policy.js";

type Commit = {
  sha: string;
  tree: { sha: string };
  parents: Array<{ sha: string }>;
};
type Pull = {
  number: number;
  html_url: string;
  head: { sha: string; ref: string; repo: { id: number } };
  base: { ref: string };
};
export type Publication = {
  installationId: number;
  repositoryId: number;
  owner: string;
  repo: string;
  branch: string;
  baseSha: string;
  headBranch: string;
  files: ArtifactFile[];
  contentHash: string;
  acceptedWithErrors?: boolean;
};

@Injectable()
export class GitHubPublisher {
  constructor(private readonly api: GitHubApiService) {}
  async publish(input: Publication) {
    if (
      !/^infrai\/terraform-[a-f0-9-]{36}$/.test(input.headBranch) ||
      input.headBranch === input.branch
    )
      throw new ConflictException("Branch de entrega inválida.");
    const request = await this.api.repositoryClient(
      input.installationId,
      input.repositoryId,
      input.owner,
      input.repo,
      true,
      AbortSignal.timeout(90000),
    );
    const remote = await request<{ id: number }>("");
    if (remote.id !== input.repositoryId)
      throw new ConflictException("O repositório mudou; reconecte-o.");
    const query = new URLSearchParams({
      state: "all",
      head: `${input.owner}:${input.headBranch}`,
      base: input.branch,
      per_page: "100",
    });
    const existing = await request<Pull[]>(`/pulls?${query}`);
    const previous = existing.find(
      (pull) =>
        pull.head.ref === input.headBranch &&
        pull.head.repo?.id === input.repositoryId &&
        pull.base.ref === input.branch,
    );
    if (previous) return this.result(previous, input);
    const checkBase = async () => {
      const ref = await request<{ object: { sha: string } }>(
        `/git/ref/heads/${encodeURIComponent(input.branch)}`,
      );
      if (ref.object.sha !== input.baseSha)
        throw new ConflictException(
          "A branch base mudou. Refaça a leitura e gere um novo artefato antes de abrir o PR.",
        );
    };
    await checkBase();
    const base = await request<Commit>(`/git/commits/${input.baseSha}`);
    const currentTree = await request<{
      truncated: boolean;
      tree: TreeEntry[];
    }>(`/git/trees/${base.tree.sha}?recursive=1`);
    if (
      currentTree.truncated ||
      currentTree.tree.some(
        (entry) =>
          input.files.some((file) => file.path === entry.path) ||
          (entry.path === "infra" && entry.type !== "tree") ||
          entry.path === "infra/terraform",
      )
    )
      throw new ConflictException(
        "O destino já contém infraestrutura ou não pôde ser verificado; nenhum arquivo existente será sobrescrito.",
      );
    const tree = await request<{ sha: string }>("/git/trees", {
      method: "POST",
      body: JSON.stringify({
        base_tree: base.tree.sha,
        tree: input.files.map((file) => ({
          path: file.path,
          mode: "100644",
          type: "blob",
          content: file.content,
        })),
      }),
    });
    let head: { object: { sha: string } } | undefined;
    try {
      head = await request(
        `/git/ref/heads/${encodeURIComponent(input.headBranch)}`,
      );
    } catch (error) {
      if (!(
        error instanceof GitHubRequestError && error.upstreamStatus === 404
      ))
        throw error;
    }
    if (!head) {
      const commit = await request<{ sha: string }>("/git/commits", {
        method: "POST",
        body: JSON.stringify({
          message: `chore(infra): add reviewed Terraform\n\ninfrai-artifact: ${input.contentHash}`,
          tree: tree.sha,
          parents: [input.baseSha],
        }),
      });
      try {
        await request("/git/refs", {
          method: "POST",
          body: JSON.stringify({
            ref: `refs/heads/${input.headBranch}`,
            sha: commit.sha,
          }),
        });
      } catch (error) {
        if (!(
          error instanceof GitHubRequestError && error.upstreamStatus === 422
        ))
          throw error;
      }
      head = await request<{ object: { sha: string } }>(
        `/git/ref/heads/${encodeURIComponent(input.headBranch)}`,
      );
    }
    if (!head)
      throw new ConflictException(
        "Não foi possível verificar a branch de entrega.",
      );
    const actual = await request<Commit>(`/git/commits/${head.object.sha}`);
    if (
      actual.tree.sha !== tree.sha ||
      actual.parents.length !== 1 ||
      actual.parents[0]?.sha !== input.baseSha
    )
      throw new ConflictException(
        "A branch de entrega foi modificada. Não faremos force push.",
      );
    await checkBase();
    const pull = await request<Pull>("/pulls", {
      method: "POST",
      body: JSON.stringify({
        title: input.acceptedWithErrors
          ? "[infrAI] Terraform com erros pendentes — revisão necessária"
          : "[infrAI] Terraform AWS para revisão",
        head: input.headBranch,
        base: input.branch,
        draft: true,
        body: `${input.acceptedWithErrors ? "O usuário optou por interromper as correções automáticas. Este Terraform contém erros de validação pendentes; corrija-os antes de aplicar." : "Artefato aprovado no infrAI. terraform validate foi executado sem credenciais de nuvem."}\n\nBase analisada: ${input.baseSha}\nHash: ${input.contentHash}\n\nSomente arquivos em infra/terraform/. Nenhum apply, deploy ou merge automático. Revise variáveis, rede e segurança antes de usar.`,
      }),
    });
    return this.result(pull, input);
  }
  private result(pull: Pull, input: Publication) {
    if (
      !Number.isInteger(pull.number) ||
      !/^[a-f0-9]{40}$/.test(pull.head.sha) ||
      pull.html_url !==
        `https://github.com/${input.owner}/${input.repo}/pull/${pull.number}`
    )
      throw new ConflictException("Resposta inválida do GitHub.");
    return { number: pull.number, url: pull.html_url, headSha: pull.head.sha };
  }
}
