import { apiRequest } from "../agent/api-client";
import type { CostEstimate } from "../../lib/cost-estimate";
import type {
  RepairReview,
  ValidationIssue,
} from "../../lib/generation-review";
export type ScaffoldStack = {
  frontend:
    "next" | "tanstack-router" | "react-router" | "nuxt" | "svelte" | "none";
  backend: "hono" | "express" | "fastify" | "elysia" | "self" | "none";
  runtime: "node" | "bun" | "workers" | "none";
  database: "postgres" | "mysql" | "sqlite" | "mongodb" | "none";
  orm: "drizzle" | "prisma" | "none";
  auth: "better-auth" | "none";
};
export type CodebaseArtifact = {
  id: string;
  installationId: string;
  accountLogin: string;
  repositoryName: string;
  private: boolean;
  stack: ScaffoldStack;
  contentHash: string;
  files: { path: string; content: string }[];
  status: "GENERATING" | "FAILED" | "READY" | "PUBLISHING" | "PUBLISHED";
  errorCode: string | null;
  repositoryUrl: string | null;
  commitSha: string | null;
  canRetry: boolean;
  stage: string | null;
  terraformIncluded: boolean;
  costEstimate?: CostEstimate | null;
  acceptedWithErrors?: boolean;
  diagnostics?: ValidationIssue[];
  repair?: RepairReview | null;
  terraformFileCount: number;
  recommendationId: string | null;
  deliveryMode: "INITIAL" | "TERRAFORM_PR";
  pullRequestUrl: string | null;
};
export const latestCodebase = (projectId: string, signal?: AbortSignal) =>
  apiRequest<CodebaseArtifact | null>(
    `/projects/${projectId}/codebase/latest`,
    signal ? { signal } : undefined,
  );

export function deployableCodebaseId(
  artifact: CodebaseArtifact | null,
  recommendationId: string | null | undefined,
) {
  return recommendationId &&
    artifact?.terraformIncluded &&
    !artifact.acceptedWithErrors &&
    artifact.recommendationId === recommendationId &&
    (artifact.status === "READY" || artifact.status === "PUBLISHED")
    ? artifact.id
    : undefined;
}
export const continueCodebaseWithErrors = (
  projectId: string,
  artifact: CodebaseArtifact,
) =>
  apiRequest<CodebaseArtifact>(
    `/projects/${projectId}/codebase/${artifact.id}/continue-with-errors`,
    {
      method: "POST",
      body: JSON.stringify({
        acceptErrors: true,
        contentHash: artifact.repair?.contentHash,
      }),
    },
  );
export const prepareCodebase = (
  projectId: string,
  input: {
    installationId: string;
    repositoryName: string;
    private: boolean;
    stack?: ScaffoldStack;
    recommendationId: string;
    alternativeId: string;
  },
) =>
  apiRequest<CodebaseArtifact>(
    `/projects/${projectId}/codebase/prepare`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    180000,
  );
export const estimateCodebaseCost = (
  projectId: string,
  artifact: CodebaseArtifact,
  awsRegion?: string,
) =>
  apiRequest<CodebaseArtifact>(
    `/projects/${projectId}/codebase/${artifact.id}/cost-estimate`,
    {
      method: "POST",
      body: JSON.stringify({ contentHash: artifact.contentHash, awsRegion }),
    },
    90000,
  );
export const publishCodebase = (
  projectId: string,
  artifact: CodebaseArtifact,
) =>
  apiRequest<{ startUrl: string }>(
    `/projects/${projectId}/codebase/${artifact.id}/publish`,
    {
      method: "POST",
      body: JSON.stringify({
        confirm: true,
        contentHash: artifact.contentHash,
      }),
    },
  );
