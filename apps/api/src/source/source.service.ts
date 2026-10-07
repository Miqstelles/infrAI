import { JobsService } from "../jobs/jobs.service.js";
import { Injectable, Optional } from "@nestjs/common";
import { logEvent } from "../observability/logging.js";
import { createHash } from "node:crypto";
import { GitHubRepository } from "../github/github.repository.js";
import { GitHubApiService } from "../github/github-api.service.js";
import { SourceRepository, type SourceFileInput } from "./source.repository.js";
import {
  eligibleSource,
  sanitizeSource,
  sourcePriority,
  SOURCE_LIMIT,
  SOURCE_VERSION,
  SOURCE_TOTAL_BYTES,
  SOURCE_FILE_BYTES,
  type TreeEntry,
} from "./source-policy.js";
import { scanRepository } from "../repository-analysis/repository-scanner.js";
import {
  analysisModeSchema,
  ANALYZER_VERSION,
  cachedFileAnalysisSchema,
  type AnalysisMetrics,
} from "../repository-analysis/contracts.js";
import { FileAnalysisCache } from "../repository-analysis/cache/file-analysis-cache.js";
import { componentForPath } from "../repository-analysis/static-analysis/file-analyzer.js";
import { classifyFile } from "../repository-analysis/file-classifier.js";
import { sanitizeAnalysisSource } from "../repository-analysis/source-sanitizer.js";
import { deduplicateTraits } from "../repository-analysis/traits/trait-deduplicator.js";
import { buildArchitectureIR } from "../repository-analysis/architecture-ir/builder.js";
import { SemanticArchitectureAnalyzer } from "../repository-analysis/semantic-analysis/llm-analyzer.js";

type Manifest = {
  entries: TreeEntry[];
  treeFiles: number;
  eligibleFiles: number;
  excludedFiles: number;
  deferredFiles: number;
  hasExistingTerraform: boolean;
  totalBytes?: number;
  analysisMode?: "architecture-ir" | "legacy-full-context";
};
// Keep each batch below the 120-second lease, even at the GitHub request timeout.
const SOURCE_FETCH_CONCURRENCY = 4;
const SOURCE_BATCH_SIZE = 20;
export class InspectionError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

@Injectable()
export class SourceService {
  constructor(
    private readonly github: GitHubRepository,
    private readonly api: GitHubApiService,
    private readonly repository: SourceRepository,
    private readonly jobs: JobsService,
    @Optional() private readonly semantic?: SemanticArchitectureAnalyzer,
  ) {}
  async inspect(ownerId: string, projectId: string) {
    const job = await this.repository.enqueue(ownerId, projectId);
    logEvent("info", "job.enqueued", {
      worker: "source",
      jobId: job.id,
      projectId,
    });
    await this.jobs?.dispatchAfterCommit(job.queueJobId);
    return this.dto(job);
  }
  async status(ownerId: string, projectId: string, id?: string) {
    const job = await this.repository.ownedJob(ownerId, projectId, id);
    return job ? this.dto(job) : null;
  }
  private dto(
    job: NonNullable<Awaited<ReturnType<SourceRepository["ownedJob"]>>>,
  ) {
    return {
      id: job.id,
      status: job.status,
      repository: job.repository,
      branch: job.branch,
      commitSha: job.commitSha,
      totalFiles: job.totalFiles,
      processedFiles: job.processedFiles,
      attempts: job.attempts,
      errorCode: job.errorCode,
      snapshotId: job.snapshotId,
      expiresAt: job.expiresAt,
      analysisMetrics: job.analysisMetrics,
    };
  }

  async process(
    job: NonNullable<Awaited<ReturnType<SourceRepository["claim"]>>>,
    signal: AbortSignal,
  ) {
    const analysisStarted = performance.now();
    let mode = analysisModeSchema.parse(
      process.env.REPOSITORY_ANALYSIS_MODE ?? "architecture-ir",
    );
    const metrics: AnalysisMetrics = {
      repositoryFiles: 0,
      relevantFiles: 0,
      ignoredFiles: 0,
      totalBytes: 0,
      analyzedBytes: 0,
      cacheHits: 0,
      cacheMisses: 0,
      extractedTraits: 0,
      deduplicatedTraits: 0,
      llmInputTokens: 0,
      llmOutputTokens: 0,
      staticAnalysisMs: 0,
      semanticAnalysisMs: 0,
      totalAnalysisMs: 0,
      legacyContextBytes: 0,
      semanticContextBytes: 0,
    };
    const ownerId = job.project.ownerId;
    const ensureConnection = async () => {
      const current = await this.github.connectedProject(
        ownerId,
        job.projectId,
      );
      if (
        !current ||
        current.id !== job.repositoryConnectionId ||
        current.githubRepositoryId !== job.repositoryId ||
        current.fullName !== job.repository ||
        current.defaultBranch !== job.branch
      )
        throw new InspectionError("CONNECTION_CHANGED");
      return current;
    };
    const connection = await ensureConnection();
    const request = await this.api.repositoryClient(
      Number(connection.installation.githubInstallationId),
      Number(job.repositoryId),
      connection.ownerLogin,
      connection.name,
      false,
      signal,
    );
    const remote = await request<{ id: number }>("");
    if (String(remote.id) !== String(job.repositoryId))
      throw new InspectionError("CONNECTION_CHANGED");
    const leaseId = job.leaseId!;
    let commitSha = job.commitSha;
    let manifest = job.manifest as Manifest | null;
    mode = manifest?.analysisMode ?? mode;
    if (!manifest || !commitSha) {
      const commit = await request<{
        sha: string;
        commit: { tree: { sha: string } };
      }>(`/commits/${encodeURIComponent(job.branch)}`);
      if (!/^[a-f0-9]{40}$/.test(commit.sha))
        throw new InspectionError("INVALID_COMMIT");
      const tree = await request<{ truncated: boolean; tree: TreeEntry[] }>(
        `/git/trees/${commit.commit.tree.sha}?recursive=1`,
      );
      if (tree.truncated || tree.tree.length > 20000)
        throw new InspectionError("TREE_TOO_LARGE");
      const scan = scanRepository(tree.tree, 20000, Number.MAX_SAFE_INTEGER);
      const candidates = (
        mode === "architecture-ir"
          ? scan.files
          : tree.tree.filter(eligibleSource)
      ).sort(
        (a, b) =>
          sourcePriority(a.path) - sourcePriority(b.path) ||
          a.path.localeCompare(b.path),
      );
      let bytes = 0;
      const entries: TreeEntry[] = [];
      for (const entry of candidates) {
        if (
          entries.length >= SOURCE_LIMIT ||
          bytes + entry.size! > SOURCE_TOTAL_BYTES
        )
          continue;
        entries.push(entry);
        bytes += entry.size!;
      }
      if (!entries.length) throw new InspectionError("NO_ELIGIBLE_FILES");
      manifest = {
        entries,
        treeFiles: tree.tree.filter((entry) => entry.type === "blob").length,
        eligibleFiles: candidates.length,
        excludedFiles:
          tree.tree.filter((entry) => entry.type === "blob").length -
          candidates.length,
        deferredFiles: candidates.length - entries.length,
        hasExistingTerraform: tree.tree.some((entry) =>
          /\.tf(?:\.json)?$/.test(entry.path),
        ),
        totalBytes: scan.totalBytes,
        analysisMode: mode,
      };
      commitSha = commit.sha;
      await this.repository.checkpoint(
        job.id,
        leaseId,
        commitSha,
        JSON.parse(JSON.stringify(manifest)),
        entries.length,
      );
    }
    const files = [...(await this.repository.files(job.id))];
    const previous =
      mode === "architecture-ir" && this.repository.cachedAnalyses
        ? await this.repository.cachedAnalyses(
            ownerId,
            job.projectId,
            connection.id,
          )
        : [];
    const cache = new FileAnalysisCache([
      ...previous,
      ...files.map((f) => f.analysis),
    ]);
    const manifests = manifest.entries
      .filter((e) => classifyFile(e.path) === "dependency-manifest")
      .map((e) => e.path);
    metrics.repositoryFiles = manifest.treeFiles;
    metrics.relevantFiles = manifest.eligibleFiles;
    metrics.ignoredFiles = manifest.excludedFiles;
    metrics.totalBytes =
      manifest.totalBytes ??
      manifest.entries.reduce((n, e) => n + (e.size ?? 0), 0);
    const done = new Set(files.map((file) => file.path));
    let processedFiles = done.size;
    logEvent("info", "source.progress", {
      processedFiles,
      totalFiles: manifest.entries.length,
    });
    const pending = manifest.entries.filter((entry) => !done.has(entry.path));
    const fetchFile = async (entry: TreeEntry): Promise<SourceFileInput> => {
      signal.throwIfAborted();
      const blob = await request<{
        encoding: string;
        content: string;
        size: number;
      }>(`/git/blobs/${entry.sha}`);
      const raw =
        blob.encoding === "base64" ? Buffer.from(blob.content, "base64") : null;
      const skipped =
        !raw ||
        raw.length > SOURCE_FILE_BYTES ||
        raw.includes(0) ||
        raw.length > entry.size!;
      const source = skipped ? null : raw!.toString("utf8");
      const result =
        source !== null && mode === "architecture-ir"
          ? cache.analyze(
              entry.path,
              source,
              componentForPath(entry.path, manifests),
            )
          : undefined;
      if (result) {
        metrics[result.hit ? "cacheHits" : "cacheMisses"]++;
        metrics.staticAnalysisMs += result.durationMs;
      }
      const content =
        source === null
          ? null
          : mode === "architecture-ir"
            ? sanitizeAnalysisSource(entry.path, source)
            : sanitizeSource(entry.path, source);
      return {
        path: entry.path,
        sha: entry.sha,
        content,
        sizeBytes: raw?.length ?? entry.size!,
        skipped: !!skipped,
        reason: skipped ? "BINARY_OR_SIZE" : null,
        ...(result
          ? { analysis: JSON.parse(JSON.stringify(result.analysis)) }
          : {}),
      };
    };
    for (let offset = 0; offset < pending.length; offset += SOURCE_BATCH_SIZE) {
      signal.throwIfAborted();
      await ensureConnection();
      const started = performance.now();
      const batch = pending.slice(offset, offset + SOURCE_BATCH_SIZE);
      const downloaded: SourceFileInput[] = [];
      for (
        let index = 0;
        index < batch.length;
        index += SOURCE_FETCH_CONCURRENCY
      ) {
        // Wait for every in-flight request before releasing the job on failure.
        const results = await Promise.allSettled(
          batch.slice(index, index + SOURCE_FETCH_CONCURRENCY).map(fetchFile),
        );
        for (const result of results) {
          if (result.status === "rejected") throw result.reason;
          downloaded.push(result.value);
        }
      }
      signal.throwIfAborted();
      await ensureConnection();
      signal.throwIfAborted();
      await this.repository.storeFiles(job.id, leaseId, downloaded);
      processedFiles += downloaded.length;
      logEvent("info", "source.progress", {
        processedFiles,
        totalFiles: manifest.entries.length,
        batchFiles: downloaded.length,
        durationMs: Math.round(performance.now() - started),
      });
    }
    await ensureConnection();
    signal.throwIfAborted();
    const completed = await this.repository.files(job.id);
    const readable = completed.filter(
      (file) => !file.skipped && file.content !== null,
    );
    if (!readable.length) throw new InspectionError("NO_ELIGIBLE_FILES");
    // A resumed lease can contain previously analyzed files; only new downloads
    // contribute misses, while their persisted results are reused for the rebuild.
    metrics.cacheHits += files.filter(
      (f) => cachedFileAnalysisSchema.safeParse(f.analysis).success,
    ).length;
    metrics.analyzedBytes = readable.reduce((n, f) => n + f.sizeBytes, 0);
    metrics.legacyContextBytes = Math.min(
      20000,
      readable.reduce((n, f) => n + Math.min(4000, f.content!.length), 0),
    );
    let architecture: object = {};
    if (mode === "architecture-ir") {
      const started = performance.now();
      const analyses = readable.map((f) => {
        const cached = cachedFileAnalysisSchema.safeParse(f.analysis);
        if (cached.success) return cached.data;
        // Compatibility with leases checkpointed before the additive migration.
        const result = cache.analyze(
          f.path,
          f.content!,
          componentForPath(f.path, manifests),
        );
        metrics[result.hit ? "cacheHits" : "cacheMisses"]++;
        return result.analysis;
      });
      let traits = deduplicateTraits(analyses.flatMap((a) => a.traits));
      metrics.legacyContextBytes = Math.min(
        20000,
        analyses.reduce((n, a) => n + (a.legacyContextBytes ?? 0), 0),
      );
      metrics.extractedTraits = analyses.reduce(
        (n, a) => n + a.traits.length,
        0,
      );
      metrics.deduplicatedTraits = traits.length;
      let ir = buildArchitectureIR(
        {
          name: job.repository,
          analyzedAt: new Date().toISOString(),
          commit: commitSha!,
        },
        analyses,
        traits,
      );
      metrics.staticAnalysisMs += performance.now() - started;
      let semanticStatus = "unavailable";
      if (this.semantic) {
        const semanticStarted = performance.now();
        const result = await this.semantic.analyze(
          ir,
          traits,
          readable,
          signal,
        );
        ir = result.ir;
        traits = result.traits;
        semanticStatus = result.status;
        metrics.llmInputTokens = result.inputTokens;
        metrics.llmOutputTokens = result.outputTokens;
        metrics.semanticContextBytes = result.contextBytes;
        metrics.semanticAnalysisMs = performance.now() - semanticStarted;
      }
      architecture = {
        architectureIR: ir,
        infrastructureTraits: traits,
        semanticStatus,
      };
    }
    const signals: Record<string, { count: number; paths: string[] }> = {};
    const patterns: Record<string, RegExp> = {
      nextjs: /(?:from\s+["']next(?:\/|["'])|"next")/i,
      firebase: /firebase|firestore/i,
      postgres: /postgres|prisma|\bpg\b/i,
      storage: /\bs3\b|storage|upload|multer/i,
      queue: /bullmq|bull\b|rabbitmq|sqs|kafka/i,
      cache: /redis|ioredis/i,
      payments: /stripe|mercadopago|abacatepay|payment/i,
      scheduledJobs: /cron|schedule|setInterval/i,
      authentication: /auth|jwt|session/i,
    };
    const modules: Record<string, number> = Object.create(null);
    for (const file of readable) {
      const module =
        file.path.split("/").slice(0, -1).slice(0, 2).join("/") || "raiz";
      if (module.length <= 160) modules[module] = (modules[module] ?? 0) + 1;
      for (const [name, pattern] of Object.entries(patterns))
        if (pattern.test(file.content!)) {
          const item = (signals[name] ??= { count: 0, paths: [] });
          item.count++;
          if (item.paths.length < 2 && file.path.length <= 200)
            item.paths.push(file.path);
        }
    }
    const report = {
      version: mode === "architecture-ir" ? "source@3" : SOURCE_VERSION,
      analysisMode: mode,
      analyzerVersion: mode === "architecture-ir" ? ANALYZER_VERSION : null,
      ...architecture,
      repository: job.repository,
      branch: job.branch,
      commitSha,
      coverage: {
        treeFiles: manifest.treeFiles,
        eligibleFiles: manifest.eligibleFiles,
        indexedFiles: readable.length,
        excludedFiles: manifest.excludedFiles,
        deferredFiles: manifest.deferredFiles,
        unreadableFiles: completed.length - readable.length,
        completeEligible:
          manifest.deferredFiles === 0 &&
          readable.length === manifest.eligibleFiles,
      },
      modules: Object.entries(modules)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10),
      signals,
      files: [],
      hasExistingTerraform: manifest.hasExistingTerraform,
      warnings: [
        mode === "architecture-ir"
          ? "IR da aplicação baseado em análise estática e semântica, com evidências e confiança. Requisitos operacionais e dúvidas pendentes precisam de confirmação."
          : "Indexação estática legada; sinais por texto precisam de leitura seletiva para confirmação.",
        "Dependências vendorizadas, binários, arquivos sensíveis e extensões não suportadas são excluídos. Filtragem não garante remover todo segredo.",
        "Indexação não significa que a IA leu todos os arquivos. Carga, custos e requisitos operacionais exigem confirmação.",
        ...(manifest.deferredFiles
          ? [
              "Cobertura incompleta: limite de 1.000 arquivos ou 20 MB atingido.",
            ]
          : []),
      ],
    };
    if (
      mode === "architecture-ir" &&
      (architecture as { semanticStatus?: string }).semanticStatus !==
        "completed"
    )
      report.warnings.push(
        "Análise semântica incompleta ou indisponível; IR estático preservado e dúvidas continuam abertas.",
      );
    metrics.totalAnalysisMs = performance.now() - analysisStarted;
    Object.assign(report, { metrics });
    logEvent("info", "source.analysis_completed", {
      analysisMode: mode,
      ...metrics,
    });
    const hash = createHash("sha256")
      .update(
        `${report.version}:${report.analyzerVersion}:${mode}:${connection.id}:${job.repositoryId}:${job.branch}:${commitSha}`,
      )
      .digest("hex");
    await ensureConnection();
    signal.throwIfAborted();
    return this.repository.finish(job.id, leaseId, {
      projectId: job.projectId,
      repositoryConnectionId: connection.id,
      kind: "GITHUB_REPOSITORY",
      originalFileName: job.repository.slice(0, 255),
      storageKey: `inspection/${job.projectId}/${hash}`,
      contentSha256: hash,
      sizeBytes: readable.reduce(
        (n, f) => n + Buffer.byteLength(f.content!),
        0,
      ),
      inspectionStatus: "CONCLUIDA",
      inspectionReport: report,
      gitRef: job.branch,
      commitSha,
      inspectedAt: new Date(),
      expiresAt: job.expiresAt,
    });
  }
}
