import { z } from "zod";

export const ANALYZER_VERSION = "infrastructure@1";
export const analysisModeSchema = z.enum([
  "legacy-full-context",
  "architecture-ir",
]);
export type AnalysisMode = z.infer<typeof analysisModeSchema>;
const name = z.string().min(1).max(1024);
export const evidenceSchema = z.strictObject({
  file: name,
  line: z.number().int().positive().optional(),
  symbol: z.string().max(200).optional(),
  description: z.string().min(1).max(500),
});
export type InfrastructureEvidence = z.infer<typeof evidenceSchema>;
export const traitSchema = z.strictObject({
  id: name,
  category: z.enum([
    "compute",
    "database",
    "cache",
    "queue",
    "event-bus",
    "object-storage",
    "network",
    "secret",
    "scheduled-job",
    "worker",
    "external-service",
  ]),
  technology: z.string().max(100).optional(),
  provider: z.enum(["aws", "gcp", "azure", "generic"]).optional(),
  sourceComponent: name,
  usedBy: z.array(name).max(1000).default([]),
  confidence: z.number().min(0).max(1),
  evidence: z.array(evidenceSchema).min(1).max(20000),
  // An allowlist prevents arbitrary code/configuration values entering the cache or IR.
  metadata: z
    .strictObject({
      runtime: z.string().max(40).optional(),
      framework: z.string().max(40).optional(),
      role: z.enum(["producer", "consumer", "scheduler"]).optional(),
      roles: z.array(z.enum(["producer", "consumer", "scheduler"])).optional(),
      resourceKey: z.string().max(160).optional(),
      environmentVariable: z
        .string()
        .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
        .optional(),
      port: z.number().int().min(1).max(65535).optional(),
      protocol: z.enum(["http", "websocket", "sse", "grpc"]).optional(),
    })
    .optional(),
});
export type InfrastructureTrait = z.infer<typeof traitSchema>;
export const questionSchema = z.strictObject({
  id: name,
  question: z.string().min(1).max(500),
  relevantSymbols: z.array(z.string().max(200)).max(20),
  confidence: z.number().min(0).max(1),
});
export const componentSchema = z.strictObject({
  id: name,
  name,
  path: name,
  type: z.enum(["frontend", "api", "worker", "service", "scheduled-job"]),
  runtime: z.string().max(40).optional(),
  framework: z.string().max(40).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  public: z.boolean(),
  confidence: z.number().min(0).max(1),
  traits: z.array(name),
  evidence: z.array(evidenceSchema),
});
export const dependencySchema = z.strictObject({
  from: name,
  to: name,
  type: z.enum([
    "http",
    "database",
    "queue",
    "event",
    "storage",
    "cache",
    "asynchronous-processing",
  ]),
  confidence: z.number().min(0).max(1),
  evidence: z.array(evidenceSchema).min(1),
});
export const architectureIRSchema = z.strictObject({
  version: z.literal("architecture-ir@1"),
  repository: z.strictObject({
    name,
    analyzedAt: z.iso.datetime(),
    commit: z.string().optional(),
  }),
  components: z.array(componentSchema),
  dependencies: z.array(dependencySchema),
  resources: z.array(
    z.strictObject({
      id: name,
      type: z.enum([
        "relational-database",
        "nosql-database",
        "cache",
        "queue",
        "object-storage",
        "event-stream",
      ]),
      technology: z.string().max(100).optional(),
      usedBy: z.array(name),
      confidence: z.number().min(0).max(1),
      evidence: z.array(evidenceSchema).min(1),
    }),
  ),
  environmentVariables: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/)),
  behaviors: z
    .array(
      z.strictObject({
        id: name,
        type: z.literal("asynchronous-processing"),
        usedBy: z.array(name),
        confidence: z.number().min(0).max(1),
        evidence: z.array(evidenceSchema).min(1),
      }),
    )
    .default([]),
  unresolvedQuestions: z.array(questionSchema),
  confidence: z.number().min(0).max(1),
});
export type ArchitectureIR = z.infer<typeof architectureIRSchema>;
export type ArchitectureComponent = z.infer<typeof componentSchema>;
export type ArchitectureDependency = z.infer<typeof dependencySchema>;
export type ArchitectureResource = ArchitectureIR["resources"][number];
export const cachedFileAnalysisSchema = z.strictObject({
  version: z.literal(ANALYZER_VERSION),
  path: name,
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  component: name,
  traits: z.array(traitSchema),
  environmentVariables: z.array(z.string()),
  legacyContextBytes: z.number().int().nonnegative().optional(),
  analyzedAt: z.iso.datetime(),
});
export type CachedFileAnalysis = z.infer<typeof cachedFileAnalysisSchema>;
export interface AnalysisMetrics {
  repositoryFiles: number;
  relevantFiles: number;
  ignoredFiles: number;
  totalBytes: number;
  analyzedBytes: number;
  cacheHits: number;
  cacheMisses: number;
  extractedTraits: number;
  deduplicatedTraits: number;
  llmInputTokens: number;
  llmOutputTokens: number;
  staticAnalysisMs: number;
  semanticAnalysisMs: number;
  totalAnalysisMs: number;
  legacyContextBytes: number;
  semanticContextBytes: number;
}
