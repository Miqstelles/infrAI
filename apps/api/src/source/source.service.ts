import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { GitHubRepository } from "../github/github.repository.js";
import { GitHubApiService } from "../github/github-api.service.js";
import { SourceRepository } from "./source.repository.js";
import {
  eligibleSource,
  sanitizeSource,
  sourcePriority,
  SOURCE_LIMIT,
  SOURCE_VERSION,
  type TreeEntry,
} from "./source-policy.js";

@Injectable()
export class SourceService {
  constructor(
    private readonly github: GitHubRepository,
    private readonly api: GitHubApiService,
    private readonly repository: SourceRepository,
  ) {}
  async inspect(ownerId: string, projectId: string) {
    const connection = await this.github.connectedProject(ownerId, projectId);
    if (!connection)
      throw new NotFoundException(
        "Conecte um repositório ativo antes de analisar.",
      );
    const signal = AbortSignal.timeout(60000);
    const request = await this.api.repositoryClient(
      Number(connection.installation.githubInstallationId),
      Number(connection.githubRepositoryId),
      connection.ownerLogin,
      connection.name,
      false,
      signal,
    );
    const remote = await request<{ id: number }>("");
    if (String(remote.id) !== String(connection.githubRepositoryId))
      throw new ConflictException(
        "O repositório mudou. Reconecte antes de analisar.",
      );
    const commit = await request<{
      sha: string;
      commit: { tree: { sha: string } };
    }>(`/commits/${encodeURIComponent(connection.defaultBranch)}`);
    if (!/^[a-f0-9]{40}$/.test(commit.sha))
      throw new ConflictException("Commit inválido.");
    const tree = await request<{ truncated: boolean; tree: TreeEntry[] }>(
      `/git/trees/${commit.commit.tree.sha}?recursive=1`,
    );
    if (tree.truncated || tree.tree.length > 20000)
      throw new ConflictException(
        "Repositório grande demais para a inspeção limitada desta versão.",
      );
    const candidates = tree.tree
      .filter(eligibleSource)
      .sort(
        (a, b) =>
          sourcePriority(a.path) - sourcePriority(b.path) ||
          a.path.localeCompare(b.path),
      );
    const files: Array<{ path: string; content: string; truncated: boolean }> =
      [];
    for (const entry of candidates.slice(0, SOURCE_LIMIT)) {
      signal.throwIfAborted();
      const blob = await request<{
        encoding: string;
        content: string;
        size: number;
      }>(`/git/blobs/${entry.sha}`);
      if (blob.encoding !== "base64" || blob.size > 64000) continue;
      const raw = Buffer.from(blob.content, "base64");
      if (raw.length > 64000 || raw.includes(0)) continue;
      const content = sanitizeSource(entry.path, raw.toString("utf8"));
      files.push({
        path: entry.path,
        content: Buffer.from(content).subarray(0, 900).toString("utf8"),
        truncated: Buffer.byteLength(content) > 900,
      });
    }
    if (!files.length)
      throw new ConflictException(
        "Não encontrei arquivos compatíveis com a inspeção segura. Informe a stack no consultor.",
      );
    const report = {
      version: SOURCE_VERSION,
      repository: connection.fullName,
      branch: connection.defaultBranch,
      commitSha: commit.sha,
      files,
      candidateCount: candidates.length,
      hasExistingTerraform: tree.tree.some((entry) =>
        /\.tf(?:\.json)?$/.test(entry.path),
      ),
      warnings: [
        "Inspeção parcial e estática, não executa código. Segredos conhecidos são filtrados, mas a revisão humana continua necessária.",
        "Carga, orçamento e requisitos operacionais não podem ser inferidos com certeza apenas do código.",
      ],
    };
    const hash = createHash("sha256")
      .update(
        `${SOURCE_VERSION}:${connection.id}:${connection.githubRepositoryId}:${commit.sha}`,
      )
      .digest("hex");
    return this.repository.save({
      projectId,
      repositoryConnectionId: connection.id,
      kind: "GITHUB_REPOSITORY",
      originalFileName: connection.fullName.slice(0, 255),
      storageKey: `inspection/${projectId}/${hash}`,
      contentSha256: hash,
      sizeBytes: Buffer.byteLength(JSON.stringify(files)),
      inspectionStatus: "CONCLUIDA",
      inspectionReport: report,
      gitRef: connection.defaultBranch,
      commitSha: commit.sha,
      inspectedAt: new Date(),
      expiresAt: new Date(Date.now() + 7 * 86400000),
    });
  }
}
