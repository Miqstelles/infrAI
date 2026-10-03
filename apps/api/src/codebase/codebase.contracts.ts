import { createHash } from "node:crypto";
import { z } from "zod";

export const scaffoldStackSchema = z.strictObject({
  frontend: z.enum([
    "next",
    "tanstack-router",
    "react-router",
    "nuxt",
    "svelte",
    "none",
  ]),
  backend: z.enum(["hono", "express", "fastify", "elysia", "self", "none"]),
  runtime: z.enum(["node", "bun", "workers", "none"]),
  database: z.enum(["postgres", "mysql", "sqlite", "mongodb", "none"]),
  orm: z.enum(["drizzle", "prisma", "none"]),
  auth: z.enum(["better-auth", "none"]),
});
export type ScaffoldStack = z.infer<typeof scaffoldStackSchema>;
export const prepareCodebaseSchema = z.strictObject({
  installationId: z.uuid(),
  repositoryName: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/),
  private: z.boolean(),
  // Omitting stack delegates its selection to the approved proposal/consultor.
  stack: scaffoldStackSchema.optional(),
  recommendationId: z.uuid(),
  alternativeId: z.uuid(),
});
export const publicationContextSchema = z.strictObject({
  purpose: z.literal("codebase"),
  artifactId: z.uuid(),
  projectId: z.uuid(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
});
export const scaffoldFilesSchema = z
  .array(
    z.strictObject({
      path: z
        .string()
        .min(1)
        .max(512)
        .refine(
          (path) =>
            !path.startsWith("/") &&
            !path.includes("\\") &&
            !path.includes("\0") &&
            !path
              .split("/")
              .some((part) =>
                ["", ".", "..", ".git", "node_modules"].includes(part),
              ) &&
            !path.startsWith(".github/workflows/") &&
            !/(^|\/)\.env(?:\.[^/]+)?$/.test(
              path.replace(/\.env\.(?:example|schema)$/, "env-template"),
            ),
        ),
      content: z.string().max(250_000),
    }),
  )
  .min(2)
  .max(600)
  .refine(
    (files) =>
      new Set(files.map((file) => file.path)).size === files.length &&
      files.reduce((size, file) => size + Buffer.byteLength(file.content), 0) <=
        4_000_000 &&
      files.some((file) => file.path === "package.json"),
  );
export type ScaffoldFile = z.infer<typeof scaffoldFilesSchema>[number];
export function scaffoldHash(files: ScaffoldFile[]): string {
  return createHash("sha256")
    .update(
      JSON.stringify(
        [...files].sort((a, b) =>
          a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
        ),
      ),
    )
    .digest("hex");
}

export class CodebaseError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
