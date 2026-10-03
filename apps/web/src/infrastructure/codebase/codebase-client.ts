import { apiRequest } from "../agent/api-client";
export type ScaffoldStack = {
  frontend: "next" | "tanstack-router" | "react-router" | "nuxt" | "svelte";
  backend: "hono" | "express" | "fastify" | "elysia" | "self";
  runtime: "node" | "bun" | "workers" | "none";
  database: "postgres" | "mysql" | "sqlite" | "mongodb";
  orm: "drizzle" | "prisma";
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
  status: "READY" | "PUBLISHING" | "PUBLISHED";
  errorCode: string | null;
  repositoryUrl: string | null;
  commitSha: string | null;
  canRetry: boolean;
};
export const latestCodebase = (projectId: string) =>
  apiRequest<CodebaseArtifact | null>(`/projects/${projectId}/codebase/latest`);
export const prepareCodebase = (
  projectId: string,
  input: {
    installationId: string;
    repositoryName: string;
    private: boolean;
    stack: ScaffoldStack;
  },
) =>
  apiRequest<CodebaseArtifact>(`/projects/${projectId}/codebase/prepare`, {
    method: "POST",
    body: JSON.stringify(input),
  });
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
