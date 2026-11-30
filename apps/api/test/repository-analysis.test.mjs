import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { classifyFile } from "../dist/repository-analysis/file-classifier.js";
import { scanRepository } from "../dist/repository-analysis/repository-scanner.js";
import {
  analyzeFile,
  componentForPath,
} from "../dist/repository-analysis/static-analysis/file-analyzer.js";
import { FileAnalysisCache } from "../dist/repository-analysis/cache/file-analysis-cache.js";
import { deduplicateTraits } from "../dist/repository-analysis/traits/trait-deduplicator.js";
import { buildArchitectureIR } from "../dist/repository-analysis/architecture-ir/builder.js";
import { validateArchitectureIR } from "../dist/repository-analysis/architecture-ir/validator.js";
import {
  sanitizeAnalysisSource,
  sanitizeLlmText,
} from "../dist/repository-analysis/source-sanitizer.js";
import { RepositoryCodeAccess } from "../dist/repository-analysis/semantic-analysis/code-access.js";
import { SemanticArchitectureAnalyzer } from "../dist/repository-analysis/semantic-analysis/llm-analyzer.js";
import { semanticContext } from "../dist/repository-analysis/semantic-analysis/context.js";
import { SourceRepository } from "../dist/source/source.repository.js";
import { SourceService } from "../dist/source/source.service.js";
import { GlmProvider } from "../dist/agent/glm.provider.js";
const repository = {
  name: "test/repo",
  commit: "a".repeat(40),
  analyzedAt: "2026-10-07T12:00:00.000Z",
};
const file = (path, content, component = "api") =>
  analyzeFile(
    path,
    content,
    component,
    createHash("sha256").update(content).digest("hex"),
  );
const build = (analyses) => {
  const traits = deduplicateTraits(analyses.flatMap((a) => a.traits));
  return { traits, ir: buildArchitectureIR(repository, analyses, traits) };
};

test("should classify infrastructure context and exclude generated files", () => {
  // Arrange
  const categories = {
    "package.json": "dependency-manifest",
    "prisma/schema.prisma": "database-schema",
    Dockerfile: "container",
    "docker-compose.yml": "container",
    ".env.example": "environment",
    "next.config.ts": "framework-config",
    "infra/main.tf": "iac",
    ".github/workflows/build.yml": "ci-cd",
    "src/index.ts": "source",
    "src/app.test.ts": "test",
    "README.md": "documentation",
    "pnpm-lock.yaml": "generated",
    ".next/cache/x.json": "generated",
    "assets/logo.png": "irrelevant",
    "private.key": "irrelevant",
    "../outside.ts": "irrelevant",
  };
  // Act / Assert
  for (const [path, expected] of Object.entries(categories))
    assert.equal(classifyFile(path), expected, path);
});
test("should account for ignored deferred oversized and unsafe tree entries", () => {
  // Arrange
  const entries = [
    "src/a.ts",
    "src/b.ts",
    "README.md",
    "src/test.spec.ts",
    "node_modules/index.js",
    ".env.example",
  ].map((path) => ({
    path,
    type: "blob",
    mode: "100644",
    size: 100,
    sha: "a".repeat(40),
  }));
  entries.push({
    path: "src/large.ts",
    type: "blob",
    mode: "100644",
    size: 300000,
  });
  // Act
  const target = scanRepository(entries, 2, 200);
  // Assert
  assert.equal(target.repositoryFiles, 7);
  assert.equal(target.relevantFiles, 3);
  assert.equal(target.ignoredFiles, 4);
  assert.equal(target.deferredFiles, 1);
  assert.equal(target.analyzedBytes, 200);
  assert.equal(target.totalBytes, 300600);
});
test("should index a static landing page without a runtime manifest", () => {
  // Arrange
  const tree = [
    "index.html",
    "styles.css",
    "README.md",
    "assets/hero.webp",
    "assets/gloock.woff2",
    "assets/bundle.min.css",
    "dist/index.html",
  ].map((path) => ({
    path,
    type: "blob",
    mode: "100644",
    size: 100,
    sha: "a".repeat(40),
  }));

  // Act
  const scan = scanRepository(tree);

  // Assert
  assert.deepEqual(
    scan.files.map(({ path }) => path),
    ["index.html", "styles.css"],
  );
  assert.equal(scan.ignoredFiles, 5);
});
for (const [path, source] of [
  ["package.json", '{"dependencies":{"pg":"8"}}'],
  [
    "prisma/schema.prisma",
    'datasource db {\n provider = "postgresql"\n url = env("DATABASE_URL")\n}',
  ],
]) {
  test(`should detect PostgreSQL from ${path}`, () => {
    // Arrange / Act
    const target = build([file(path, source)]);
    // Assert
    assert.equal(target.ir.resources[0].type, "relational-database");
    assert.equal(target.ir.resources[0].technology, "postgresql");
    assert.equal(target.ir.resources[0].evidence[0].file, path);
  });
}
test("should avoid inferring PostgreSQL from the Prisma ORM alone", () => {
  const target = build([
    file("package.json", '{"dependencies":{"prisma":"7"}}'),
  ]);
  assert.deepEqual(target.ir.resources, []);
});
test("should detect S3 aliases with precise evidence and deduplicate all usages", () => {
  // Arrange
  const source =
    'import { S3Client as Storage, PutObjectCommand } from "@aws-sdk/client-s3";\nclass FilesService {\n upload() { const client = new Storage({}); return client.send(new PutObjectCommand({Bucket:process.env.S3_BUCKET_NAME})); }\n}';
  const analyses = [
    file("apps/api/src/files.ts", source, "api"),
    file("apps/worker/src/files.ts", source, "worker"),
  ];
  // Act
  const target = build(analyses);
  // Assert
  assert.equal(target.ir.resources.length, 1);
  assert.equal(target.ir.resources[0].type, "object-storage");
  assert.equal(target.ir.resources[0].technology, "s3");
  assert.deepEqual(target.ir.resources[0].usedBy, ["api", "worker"]);
  assert.equal(target.ir.resources[0].evidence.length, 6);
  assert.ok(
    target.ir.resources[0].evidence.some(
      (e) =>
        e.line === 3 &&
        e.symbol === "upload" &&
        e.description.includes("PutObjectCommand"),
    ),
  );
});
test("should connect SQS producers and consumers without inventing a cloud plan", () => {
  // Arrange
  const analyses = [
    file(
      "apps/api/producer.ts",
      'import {SendMessageCommand} from "@aws-sdk/client-sqs";\nnew SendMessageCommand({QueueUrl:process.env.ORDERS_QUEUE_URL});',
      "api",
    ),
    file(
      "apps/jobs/order.worker.ts",
      'import {ReceiveMessageCommand} from "@aws-sdk/client-sqs";\nnew ReceiveMessageCommand({QueueUrl:process.env.ORDERS_QUEUE_URL});',
      "worker",
    ),
  ];
  // Act
  const target = build(analyses),
    queue = target.ir.resources[0];
  // Assert
  assert.equal(queue.type, "queue");
  assert.equal(queue.technology, "sqs");
  assert.deepEqual(queue.usedBy, ["api", "worker"]);
  assert.ok(
    target.ir.dependencies.some((d) => d.from === "api" && d.to === queue.id),
  );
  assert.ok(
    target.ir.dependencies.some(
      (d) => d.from === queue.id && d.to === "worker",
    ),
  );
  assert.equal(JSON.stringify(target.ir).includes("aws_sqs_queue"), false);
});
test("should preserve distinct named queues", () => {
  const target = build([
    file(
      "src/queues.ts",
      'import {Queue} from "bullmq"; new Queue("orders"); new Queue("emails");',
    ),
  ]);
  assert.equal(
    target.ir.resources.filter((r) => r.technology === "bullmq").length,
    2,
  );
});
test("should recognize CommonJS namespace SDK calls", () => {
  const target = file(
    "src/files.cjs",
    'const aws=require("@aws-sdk/client-s3");new aws.S3Client({});new aws.PutObjectCommand({});',
  );
  assert.equal(target.traits.filter((t) => t.technology === "s3").length, 2);
});
test("should ignore comments and strings that resemble SDK calls", () => {
  const target = file(
    "src/fake.ts",
    '// new S3Client()\nconst sample="new S3Client()";',
  );
  assert.deepEqual(target.traits, []);
});
test("should detect framework port worker cron and environment names", () => {
  const source =
    'import {Worker} from "bullmq"; import {Cron} from "@nestjs/schedule";\nconst worker=new Worker("orders",async()=>{});\napp.listen(3000);\nclass Jobs { @Cron("* * * * *") run() { return process.env.JWT_SECRET; } }';
  const target = file("apps/api/src/orders.worker.ts", source, "worker");
  assert.ok(target.traits.some((t) => t.category === "worker"));
  assert.ok(target.traits.some((t) => t.category === "scheduled-job"));
  assert.ok(target.traits.some((t) => t.metadata?.port === 3000));
  assert.deepEqual(target.environmentVariables, ["JWT_SECRET"]);
  assert.equal(
    componentForPath("apps/api/src/orders.worker.ts", [
      "package.json",
      "apps/api/package.json",
    ]),
    "apps/api/src/orders.worker.ts",
  );
});
test("should reuse persisted content hashes and reprocess only changed files", (t) => {
  // Arrange
  const mockAnalyzer = t.mock.fn(analyzeFile),
    target = new FileAnalysisCache([], mockAnalyzer);
  const a = target.analyze("src/a.ts", "app.listen(3000);", "api"),
    b = target.analyze("src/b.ts", "app.listen(4000);", "api");
  // Act
  const resumed = new FileAnalysisCache([a.analysis, b.analysis], mockAnalyzer);
  assert.equal(
    resumed.analyze("src/a.ts", "app.listen(3000);", "api").hit,
    true,
  );
  assert.equal(
    resumed.analyze("src/b.ts", "app.listen(4001);", "api").hit,
    false,
  );
  // Assert
  assert.equal(mockAnalyzer.mock.callCount(), 3);
  assert.equal(mockAnalyzer.mock.calls[2].arguments[0], "src/b.ts");
});
test("should invalidate cache on analyzer version or component changes", (t) => {
  const analysis = file("src/a.ts", "app.listen(3000);"),
    mockAnalyzer = t.mock.fn(analyzeFile);
  const target = new FileAnalysisCache(
    [{ ...analysis, version: "old" }],
    mockAnalyzer,
  );
  assert.equal(
    target.analyze(analysis.path, "app.listen(3000);", "api").hit,
    false,
  );
  const shifted = new FileAnalysisCache([analysis], mockAnalyzer);
  assert.equal(
    shifted.analyze(analysis.path, "app.listen(3000);", "worker").hit,
    false,
  );
  assert.equal(mockAnalyzer.mock.callCount(), 2);
});
test("should persist only environment names and safe metadata", () => {
  // Arrange
  const secrets =
    "DATABASE_URL=postgresql://user:password@host/db\nJWT_SECRET=my-super-secret\nAWS_SECRET_ACCESS_KEY=hidden-value";
  // Act
  const target = file(".env", secrets),
    serialized = JSON.stringify(target);
  // Assert
  assert.deepEqual(target.environmentVariables, [
    "AWS_SECRET_ACCESS_KEY",
    "DATABASE_URL",
    "JWT_SECRET",
  ]);
  for (const value of ["password@host", "my-super-secret", "hidden-value"])
    assert.equal(serialized.includes(value), false);
  assert.equal(
    sanitizeAnalysisSource(".env", secrets),
    "AWS_SECRET_ACCESS_KEY=\nDATABASE_URL=\nJWT_SECRET=",
  );
});
test("should strip secrets in literals templates regex comments and config scalars", () => {
  // Arrange
  const source =
    'import {S3Client} from "@aws-sdk/client-s3";\nconst value="arbitrary-private-value";\nconst template=`secret-template-${process.env.JWT_SECRET}`;\nconst pattern=/secret-regex/;\n// secret-comment\nconst opts={apiKey:"private-api-value"};';
  // Act
  const target = sanitizeAnalysisSource("src/private.ts", source);
  // Assert
  for (const value of [
    "arbitrary-private-value",
    "secret-template",
    "secret-regex",
    "secret-comment",
    "private-api-value",
  ])
    assert.equal(target.includes(value), false, value);
  assert.ok(target.includes("@aws-sdk/client-s3"));
  assert.equal(target.split("\n").length, source.split("\n").length);
  assert.equal(
    sanitizeAnalysisSource("compose.yml", "password: hidden-config").includes(
      "hidden-config",
    ),
    false,
  );
});
test("should expose selected source and AST symbol candidates only", () => {
  const target = new RepositoryCodeAccess([
    {
      path: "src/worker.ts",
      content:
        "export class OrderWorker {run() {return process.env.JOBS_URL;}}\nnew OrderWorker();",
    },
    { path: ".env", content: "JOBS_URL=private-value" },
  ]);
  assert.deepEqual(target.searchCode("OrderWorker"), [
    { path: "src/worker.ts" },
  ]);
  assert.equal(target.findSymbol("OrderWorker").length, 1);
  assert.equal(target.findReferences("OrderWorker").length, 2);
  assert.equal(target.readFile(".env").content, "JOBS_URL=");
  assert.throws(() => target.readFile("../outside"), /SOURCE_NOT_INDEXED/);
});
const semanticReply = (calls) => ({
  message: {
    role: "assistant",
    content: null,
    tool_calls: calls.map((call, i) => ({
      id: `call-${i}`,
      type: "function",
      function: { name: call.name, arguments: JSON.stringify(call.args) },
    })),
  },
  usage: { prompt_tokens: 100, completion_tokens: 20 },
});
const emptyEnrichment = {
  traits: [],
  dependencies: [],
  resolvedQuestions: [],
  unresolvedQuestions: [],
};
test("should keep raw source out of the initial semantic payload and fetch only requested code", async (t) => {
  // Arrange
  const source =
    'export class OrderWorker { run() { const token="never-send-me"; return process.env.JWT_SECRET; }}';
  const base = build([file("src/order.worker.ts", source, "worker")]);
  let providerCalls = 0;
  const mockProvider = {
    complete: t.mock.fn(async (_messages, _signal, tools) => {
      assert.ok(
        tools.some((tool) => tool.function.name === "enrichArchitecture"),
      );
      return ++providerCalls === 1
        ? semanticReply([
            { name: "readFile", args: { path: "src/order.worker.ts" } },
          ])
        : semanticReply([
            { name: "enrichArchitecture", args: emptyEnrichment },
          ]);
    }),
  };
  const target = new SemanticArchitectureAnalyzer(mockProvider);
  // Act
  const result = await target.analyze(
    base.ir,
    base.traits,
    [{ path: "src/order.worker.ts", content: source }],
    new AbortController().signal,
  );
  // Assert
  assert.equal(result.status, "completed");
  assert.equal(result.inputTokens, 200);
  assert.equal(result.outputTokens, 40);
  const messages = mockProvider.complete.mock.calls[1].arguments[0];
  assert.ok(
    messages.some(
      (m) => m.role === "tool" && m.content.includes("OrderWorker"),
    ),
  );
  assert.equal(JSON.stringify(messages).includes("never-send-me"), false);
  assert.equal(messages[1].content.includes("const token"), false);
});
test("should record database polling as asynchronous-processing without inventing SQS", async () => {
  const source = "export class OrderWorker {run(){return db.jobs.findMany();}}",
    base = build([file("src/worker.ts", source, "worker")]);
  const trait = {
    id: "async-jobs",
    category: "worker",
    technology: "asynchronous-processing",
    provider: "generic",
    sourceComponent: "worker",
    usedBy: ["worker"],
    confidence: 0.72,
    evidence: [
      {
        file: "src/worker.ts",
        line: 1,
        symbol: "OrderWorker",
        description: "Polls jobs through the database",
      },
    ],
  };
  const target = new SemanticArchitectureAnalyzer({
    complete: async () =>
      semanticReply([
        {
          name: "enrichArchitecture",
          args: { ...emptyEnrichment, traits: [trait] },
        },
      ]),
  });
  const result = await target.analyze(
    base.ir,
    base.traits,
    [{ path: "src/worker.ts", content: source }],
    new AbortController().signal,
  );
  assert.ok(
    result.traits.some(
      (t) =>
        t.technology === "asynchronous-processing" && t.confidence === 0.72,
    ),
  );
  assert.equal(
    result.ir.resources.some((r) => r.technology === "sqs"),
    false,
  );
  assert.ok(result.ir.components[0].traits.includes("async-jobs"));
  assert.equal(result.ir.behaviors[0].type, "asynchronous-processing");
});
test("should turn low-confidence inference into a question and reject invented evidence", async () => {
  const source = "export class Jobs {}",
    base = build([file("src/jobs.ts", source)]);
  const trait = {
    id: "uncertain",
    category: "queue",
    technology: "kafka",
    sourceComponent: "api",
    usedBy: ["api"],
    confidence: 0.4,
    evidence: [
      { file: "src/jobs.ts", line: 1, description: "Possible event stream" },
    ],
  };
  const target = new SemanticArchitectureAnalyzer({
    complete: async () =>
      semanticReply([
        {
          name: "enrichArchitecture",
          args: {
            ...emptyEnrichment,
            traits: [
              trait,
              {
                ...trait,
                id: "invented",
                confidence: 0.9,
                evidence: [
                  { file: "nonexistent.ts", line: 1, description: "Invented" },
                ],
              },
            ],
          },
        },
      ]),
  });
  const result = await target.analyze(
    base.ir,
    base.traits,
    [{ path: "src/jobs.ts", content: source }],
    new AbortController().signal,
  );
  assert.deepEqual(result.traits, base.traits);
  assert.ok(
    result.ir.unresolvedQuestions.some((q) => q.id === "semantic:uncertain"),
  );
  assert.equal(result.ir.resources.length, 0);
});
test("should bound semantic retries and validate every structured result", async (t) => {
  const base = build([file("src/a.ts", "app.listen(3000);")]);
  const mockProvider = {
    complete: t.mock.fn(async () =>
      semanticReply([
        { name: "enrichArchitecture", args: { unexpected: true } },
      ]),
    ),
  };
  const target = new SemanticArchitectureAnalyzer(mockProvider);
  const result = await target.analyze(
    base.ir,
    base.traits,
    [{ path: "src/a.ts", content: "app.listen(3000);" }],
    new AbortController().signal,
  );
  assert.equal(result.status, "incomplete");
  assert.equal(mockProvider.complete.mock.callCount(), 4);
  assert.deepEqual(result.ir, base.ir);
});
test("should validate graph references and limit model views without losing stored evidence", () => {
  const base = build([
    file(
      "src/a.ts",
      'import {S3Client} from "@aws-sdk/client-s3";new S3Client();',
    ),
  ]);
  assert.throws(
    () =>
      validateArchitectureIR({
        ...base.ir,
        dependencies: [
          {
            from: "absent",
            to: base.ir.resources[0].id,
            type: "storage",
            confidence: 0.9,
            evidence: base.traits[0].evidence,
          },
        ],
      }),
    /IR_INVALID_REFERENCE/,
  );
  const many = Array.from({ length: 1000 }, (_, i) => ({
    ...base.traits[0],
    id: `trait-${i}`,
    evidence: Array(20).fill(base.traits[0].evidence[0]),
  }));
  const target = semanticContext(base.ir, many, Array(1000).fill("src/a.ts"));
  assert.ok(JSON.stringify(target).length <= 60000);
  assert.equal(target.contextTruncated, true);
  assert.equal(many[0].evidence.length, 20);
});
test("should sanitize the final provider request boundary", async (t) => {
  // Arrange
  const mockFetch = t.mock.method(
    globalThis,
    "fetch",
    async (_url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(
        JSON.stringify(body.messages).includes("private-db-password"),
        false,
      );
      assert.equal(
        JSON.stringify(body.messages).includes("super-private-token"),
        false,
      );
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: { role: "assistant", content: "ok" },
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1 },
        }),
      );
    },
  );
  const target = new GlmProvider({
    model: "glm-5.3-flash",
    requireKey: () => "test-provider-key",
  });
  // Act
  await target.complete(
    [
      {
        role: "user",
        content:
          'DATABASE_URL=postgresql://user:private-db-password@host/db\nJWT_SECRET="super-private-token"',
      },
    ],
    new AbortController().signal,
    [],
  );
  // Assert
  assert.equal(mockFetch.mock.callCount(), 1);
  assert.equal(
    sanitizeLlmText('"API_KEY":"secret-value"').includes("secret-value"),
    false,
  );
});
test("should retain owner connection and expiry boundaries when retrieving cached analyses", async (t) => {
  const mockDb = {
    sourceInspection: {
      findFirst: t.mock.fn(async () => ({
        files: [{ analysis: { hash: "safe" } }, { analysis: null }],
      })),
    },
  };
  const target = new SourceRepository(mockDb);
  const result = await target.cachedAnalyses("owner", "project", "connection");
  assert.deepEqual(result, [{ hash: "safe" }]);
  const where =
    mockDb.sourceInspection.findFirst.mock.calls[0].arguments[0].where;
  assert.equal(where.project.ownerId, "owner");
  assert.equal(where.repositoryConnectionId, "connection");
  assert.equal(where.status, "CONCLUIDA");
  assert.ok(where.expiresAt.gt instanceof Date);
});
test("should omit automatic source excerpts for IR snapshots and retain legacy compatibility", async (t) => {
  const base = build([file("src/a.ts", "app.listen(3000);")]);
  const mockDb = {
    sourceInspectionFile: {
      findMany: t.mock.fn(async () => [
        { path: "src/a.ts", content: "app.listen(3000);" },
      ]),
    },
  };
  const target = new SourceRepository(mockDb);
  t.mock.method(target, "latest", async () => ({
    id: "snapshot",
    inspectionReport: { architectureIR: base.ir },
  }));
  assert.deepEqual(
    (await target.generationContext("owner", "project", "snapshot")).files,
    [],
  );
  t.mock.method(target, "latest", async () => ({
    id: "snapshot",
    inspectionReport: { signals: {} },
  }));
  assert.equal(
    (await target.generationContext("owner", "project", "snapshot")).files
      .length,
    1,
  );
  await assert.rejects(
    target.generationContext("owner", "project", "wrong"),
    /SOURCE_CHANGED/,
  );
});

test("should execute scanner static cache semantic and snapshot persistence incrementally", async (t) => {
  // Arrange
  const sources = new Map([
    ["package.json", '{"dependencies":{"pg":"8","express":"5"}}'],
    [
      "src/server.ts",
      'import express from "express";const app=express();app.listen(3000);',
    ],
    [
      ".env",
      "DATABASE_URL=postgresql://user:password@host/db\nJWT_SECRET=my-super-secret",
    ],
  ]);
  const connection = {
    id: "connection",
    githubRepositoryId: "42",
    fullName: "test/repo",
    defaultBranch: "main",
    ownerLogin: "test",
    name: "repo",
    installation: { githubInstallationId: "7" },
  };
  let persisted = [],
    previous = [];
  const mockRepository = {
    cachedAnalyses: t.mock.fn(async () => previous),
    files: async () => persisted,
    storeFiles: async (_id, _lease, files) => persisted.push(...files),
    checkpoint: async () => {},
    finish: t.mock.fn(async (_id, _lease, snapshot) => snapshot),
  };
  const mockProvider = {
    complete: t.mock.fn(async () =>
      semanticReply([{ name: "enrichArchitecture", args: emptyEnrichment }]),
    ),
  };
  const api = {
    repositoryClient: async () => async (path) => {
      if (path === "") return { id: 42 };
      if (path === "/commits/main")
        return {
          sha: "a".repeat(40),
          commit: { tree: { sha: "b".repeat(40) } },
        };
      if (path.startsWith("/git/trees/"))
        return {
          truncated: false,
          tree: [...sources].map(([path, content], i) => ({
            path,
            sha: String(i).padStart(40, "0"),
            size: Buffer.byteLength(content),
            type: "blob",
            mode: "100644",
          })),
        };
      const index = Number(path.split("/").at(-1)),
        content = [...sources.values()][index];
      return {
        encoding: "base64",
        content: Buffer.from(content).toString("base64"),
        size: Buffer.byteLength(content),
      };
    },
  };
  const target = new SourceService(
    { connectedProject: async () => connection },
    api,
    mockRepository,
    undefined,
    new SemanticArchitectureAnalyzer(mockProvider),
  );
  const job = {
    id: "job",
    leaseId: "lease",
    projectId: "project",
    project: { ownerId: "owner" },
    repositoryConnectionId: "connection",
    repositoryId: "42",
    repository: "test/repo",
    branch: "main",
    expiresAt: new Date("2026-10-10"),
  };
  // Act
  const cold = await target.process(job, new AbortController().signal);
  previous = persisted.map((f) => f.analysis);
  persisted = [];
  const warm = await target.process(job, new AbortController().signal);
  persisted = [];
  sources.set(
    "src/server.ts",
    'import express from "express";const app=express();app.listen(3001);',
  );
  const changed = await target.process(job, new AbortController().signal);
  // Assert
  assert.equal(cold.inspectionReport.analysisMode, "architecture-ir");
  assert.equal(cold.inspectionReport.metrics.cacheMisses, 3);
  assert.equal(warm.inspectionReport.metrics.cacheHits, 3);
  assert.equal(warm.inspectionReport.metrics.cacheMisses, 0);
  assert.equal(changed.inspectionReport.metrics.cacheMisses, 1);
  assert.equal(changed.inspectionReport.metrics.cacheHits, 2);
  assert.equal(
    changed.inspectionReport.architectureIR.components[0].port,
    3001,
  );
  assert.equal(cold.inspectionReport.metrics.llmInputTokens, 100);
  assert.ok(
    cold.inspectionReport.architectureIR.resources.some(
      (r) => r.technology === "postgresql",
    ),
  );
  assert.equal(JSON.stringify(persisted).includes("my-super-secret"), false);
  assert.equal(
    JSON.stringify(mockProvider.complete.mock.calls).includes("password@host"),
    false,
  );
  assert.equal(mockRepository.finish.mock.callCount(), 3);
});

test("should detect an explicit TypeORM dialect without assuming the database", () => {
  // Arrange / Act
  const target = build([
    file(
      "src/db.ts",
      'import {DataSource as DB} from "typeorm";new DB({type:"postgres",password:"never-persist"});',
    ),
  ]);
  // Assert
  assert.equal(target.ir.resources[0].technology, "postgresql");
  assert.equal(JSON.stringify(target.traits).includes("never-persist"), false);
});
test("should detect Python runtime FastAPI and only environment variable names", () => {
  const target = build([
    file(
      "app/main.py",
      'from fastapi import FastAPI\nimport os\npassword=os.getenv("DATABASE_URL","private-default")',
    ),
  ]);
  assert.equal(target.ir.components[0].runtime, "python");
  assert.equal(target.ir.components[0].framework, "fastapi");
  assert.deepEqual(target.ir.environmentVariables, ["DATABASE_URL"]);
  assert.equal(JSON.stringify(target).includes("private-default"), false);
});
test("should strip numeric secrets and unquoted credentials at the request boundary", () => {
  const target = sanitizeAnalysisSource(
    "src/config.ts",
    "export const settings={password:928371,token:123987};",
  );
  assert.equal(target.includes("928371"), false);
  assert.equal(target.includes("123987"), false);
  assert.equal(
    sanitizeLlmText("JWT_SECRET=private-secret-value").includes(
      "private-secret-value",
    ),
    false,
  );
});
test("should enrich visibility with evidence while keeping the original static facts", async () => {
  const source = "app.listen(3000);",
    base = build([file("src/api.ts", source)]);
  const evidence = [
    {
      file: "src/api.ts",
      line: 1,
      description: "Public HTTP API entrypoint confirmed",
    },
  ];
  const target = new SemanticArchitectureAnalyzer({
    complete: async () =>
      semanticReply([
        {
          name: "enrichArchitecture",
          args: {
            ...emptyEnrichment,
            componentUpdates: [
              {
                id: "api",
                public: true,
                type: "api",
                confidence: 0.9,
                evidence,
              },
            ],
            resolvedQuestions: [
              { id: "visibility:api", confidence: 0.9, evidence },
            ],
          },
        },
      ]),
  });
  const result = await target.analyze(
    base.ir,
    base.traits,
    [{ path: "src/api.ts", content: source }],
    new AbortController().signal,
  );
  assert.equal(result.ir.components[0].public, true);
  assert.equal(result.ir.components[0].port, 3000);
  assert.equal(
    result.ir.unresolvedQuestions.some((q) => q.id === "visibility:api"),
    false,
  );
  assert.deepEqual(result.traits, base.traits);
});

test("should merge semantic observations into the same resource preserving all evidence", async () => {
  const source =
      'import {S3Client} from "@aws-sdk/client-s3";\nnew S3Client();',
    base = build([file("src/s3.ts", source)]);
  const trait = {
    ...base.traits.find((t) => t.technology === "s3"),
    id: "semantic-s3",
    confidence: 0.8,
    evidence: [
      {
        file: "src/s3.ts",
        line: 2,
        description: "Semantic storage relationship",
      },
    ],
  };
  const target = new SemanticArchitectureAnalyzer({
    complete: async () =>
      semanticReply([
        {
          name: "enrichArchitecture",
          args: { ...emptyEnrichment, traits: [trait] },
        },
      ]),
  });
  const result = await target.analyze(
    base.ir,
    base.traits,
    [{ path: "src/s3.ts", content: source }],
    new AbortController().signal,
  );
  assert.equal(result.ir.resources.length, 1);
  assert.equal(result.traits.filter((t) => t.technology === "s3").length, 1);
  assert.equal(result.ir.resources[0].evidence.length, 3);
  assert.equal(base.ir.resources[0].evidence.length, 2);
});

test("should refuse snapshot persistence when the connection changes during semantic analysis", async (t) => {
  // Arrange
  const source = "app.listen(3000);",
    analysis = file("src/api.ts", source, "root");
  let connected = true;
  const connection = {
    id: "connection",
    githubRepositoryId: "42",
    fullName: "test/repo",
    defaultBranch: "main",
    installation: { githubInstallationId: "7" },
  };
  const mockRepository = {
    files: async () => [
      {
        path: "src/api.ts",
        content: source,
        sizeBytes: source.length,
        skipped: false,
        analysis,
      },
    ],
    finish: t.mock.fn(),
  };
  const semantic = {
    analyze: async (ir, traits) => {
      connected = false;
      return {
        ir,
        traits,
        inputTokens: 1,
        outputTokens: 1,
        contextBytes: 1,
        status: "completed",
      };
    },
  };
  const target = new SourceService(
    { connectedProject: async () => (connected ? connection : null) },
    { repositoryClient: async () => async () => ({ id: 42 }) },
    mockRepository,
    undefined,
    semantic,
  );
  const job = {
    id: "job",
    leaseId: "lease",
    projectId: "project",
    project: { ownerId: "owner" },
    repositoryConnectionId: "connection",
    repositoryId: "42",
    repository: "test/repo",
    branch: "main",
    commitSha: "a".repeat(40),
    manifest: {
      entries: [{ path: "src/api.ts", size: source.length }],
      treeFiles: 1,
      eligibleFiles: 1,
      excludedFiles: 0,
      deferredFiles: 0,
      hasExistingTerraform: false,
    },
  };
  // Act / Assert
  await assert.rejects(
    target.process(job, new AbortController().signal),
    /CONNECTION_CHANGED/,
  );
  assert.equal(mockRepository.finish.mock.callCount(), 0);
});
