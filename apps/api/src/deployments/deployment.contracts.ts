import {
  createHash,
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import { z } from "zod";

export const ACTIVE_RUNS = [
  "PLANNING",
  "AWAITING_APPROVAL",
  "APPLYING",
  "RECOVERY_REQUIRED",
];
export const connectionInput = z.strictObject({
  accountId: z.string().regex(/^\d{12}$/),
  region: z.string().regex(/^(us|eu|ap|sa|ca|me|af|il|mx)-(?:[a-z]+-)+\d$/),
  executionPolicyArn: z
    .string()
    .regex(/^arn:aws:iam::(?:aws|\d{12}):policy\/[\w+=,.@/\-]+$/),
});
export const environmentInput = z.strictObject({
  connectionId: z.uuid(),
  name: z.string().trim().min(1).max(80),
});
export const planInput = z.strictObject({
  operation: z.enum(["DEPLOY", "DESTROY"]),
  artifactId: z.uuid().optional(),
  sourceKind: z.enum(["terraform", "codebase"]).optional(),
  variables: z
    .record(z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/), z.json())
    .default({}),
});
export const approvalInput = z.strictObject({
  planHash: z.string().regex(/^[a-f0-9]{64}$/),
  confirm: z.literal(true),
  environmentName: z.string(),
  acknowledgeDataLoss: z.boolean().default(false),
});
export const siteSettingsSchema = z.strictObject({
  rootDirectory: z
    .string()
    .max(200)
    .regex(/^(?:\.|[a-zA-Z0-9_@-]+(?:\/[a-zA-Z0-9_@-]+)*)$/)
    .default("."),
  buildCommand: z.string().trim().min(1).max(500).optional(),
  outputDirectory: z
    .string()
    .max(200)
    .regex(/^(?:\.|[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*)$/)
    .refine((p) => !p.split("/").includes(".."))
    .optional(),
});
export const deployInput = z
  .strictObject({
    kind: z.enum(["infrastructure", "site"]).default("site"),
    reviewPlan: z.boolean().default(false),
    connectionId: z.uuid().optional(),
    environmentId: z.uuid().optional(),
    artifactId: z.uuid().optional(),
    sourceKind: z.enum(["terraform", "codebase"]).optional(),
    variables: planInput.shape.variables,
    site: siteSettingsSchema.optional(),
  })
  .refine((input) => input.kind === "site" || !input.site);
export const siteSourceSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("github"),
    connectionId: z.uuid(),
    repositoryId: z.string().regex(/^\d+$/),
    commitSha: z.string().regex(/^[a-f0-9]{40}$/),
    settings: siteSettingsSchema,
  }),
  z.strictObject({
    kind: z.literal("codebase"),
    files: z
      .array(
        z.strictObject({
          path: z.string().max(512),
          content: z.string().max(250000),
        }),
      )
      .max(600),
    settings: siteSettingsSchema,
  }),
]);
export const snapshotSchema = z.strictObject({
  files: z
    .array(
      z.strictObject({
        path: z
          .string()
          .regex(
            /^infra\/terraform\/(?:[a-z][a-z0-9_-]*\.tf|\.terraform\.lock\.hcl)$/,
          ),
        content: z.string().max(100000),
      }),
    )
    .min(2)
    .max(28),
  variables: z.record(z.string(), z.json()),
  artifactId: z.uuid(),
  sourceKind: z.enum(["terraform", "codebase"]),
  site: siteSourceSchema.optional(),
  lambdaArtifact: z
    .strictObject({
      bucket: z.string().regex(/^infrai-lambda-\d{12}-[a-f0-9]{24}$/),
      key: z.string().regex(/^packages\/[a-f0-9]{64}\.zip$/),
      hash: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .optional(),
  lambda: z
    .strictObject({
      source: siteSourceSchema,
      bucket: z.string().regex(/^infrai-lambda-\d{12}-[a-f0-9]{24}$/),
      key: z.string().regex(/^packages\/[a-f0-9]{64}\.zip$/),
      nodeHandlers: z
        .array(z.string().regex(/^[\w/-]+\.[\w$]+$/))
        .min(1)
        .max(30),
    })
    .optional(),
  container: z
    .strictObject({
      source: siteSourceSchema,
      repositoryAddress: z
        .string()
        .regex(/^aws_ecr_repository\.[a-zA-Z_][\w-]*$/),
      taskAddress: z
        .string()
        .regex(/^aws_ecs_task_definition\.[a-zA-Z_][\w-]*$/),
      imageVariable: z.string().regex(/^[a-zA-Z_][\w]*$/),
      manageRepositoryImages: z.boolean(),
    })
    .optional(),
});
export type DeploymentSnapshot = z.infer<typeof snapshotSchema>;
export const changesSchema = z
  .array(
    z.strictObject({
      address: z.string().max(300),
      actions: z
        .array(
          z.enum(["no-op", "create", "read", "update", "delete", "forget"]),
        )
        .max(3),
      attributes: z
        .array(z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,79}$/))
        .max(24)
        .optional(),
    }),
  )
  .max(1000);
export const planLogMaxBytes = 512_000;
export const planLogKey = (runId: string) =>
  `plans/${runId}/terraform-plan.json`;
export const legacyPlanLogKey = (runId: string) =>
  `runs/${runId}/plan/terraform-plan.json`;
export const planLogSchema = z.strictObject({
  runId: z.uuid(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  planHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  text: z.string().min(1).max(planLogMaxBytes),
});
export const apiUrlSchema = z
  .string()
  .max(512)
  .regex(/^https?:\/\/[^/?#@\s\\]+(?:\/[^?#\s\\]*)?$/)
  .url();

export const resultSchema = z.strictObject({
  runId: z.uuid(),
  phase: z.enum(["plan", "apply"]),
  success: z.boolean(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  planHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  changes: changesSchema.default([]),
  logs: z.array(z.string().max(500)).max(1200),
  siteUrl: z
    .string()
    .regex(/^https:\/\/[a-z0-9-]+\.cloudfront\.net\/$/)
    .optional(),
  apiUrl: apiUrlSchema.optional(),
  siteBuildHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  registryPreparation: z.enum(["started", "ready"]).optional(),
  errorCode: z
    .enum([
      "TERRAFORM_FAILED",
      "AWS_CONFIGURATION_INVALID",
      "LAMBDA_ARTIFACT_UNAVAILABLE",
      "RUNNER_FAILED",
      "RUNNER_INPUT_INVALID",
      "RUNNER_MANIFEST_UNAVAILABLE",
      "PLAN_MISMATCH",
      "SITE_BUILD_FAILED",
      "CONTAINER_BUILD_FAILED",
      "SITE_PUBLISH_FAILED",
      "SITE_CONFIGURATION_REQUIRED",
      "SITE_DESTRUCTION_FAILED",
    ])
    .optional(),
});
export function sha256(value: string | Uint8Array) {
  return createHash("sha256").update(value).digest("hex");
}
export function snapshotHash(snapshot: DeploymentSnapshot) {
  return sha256(JSON.stringify(snapshot));
}
export function sealSnapshot(
  snapshot: DeploymentSnapshot,
  key: Buffer,
  context: string,
) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([
    cipher.update(JSON.stringify(snapshot)),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}
export function openSnapshot(
  value: string,
  key: Buffer,
  context: string,
): DeploymentSnapshot {
  const data = Buffer.from(value, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(data.subarray(12, 28));
  return snapshotSchema.parse(
    JSON.parse(
      Buffer.concat([
        decipher.update(data.subarray(28)),
        decipher.final(),
      ]).toString(),
    ),
  );
}
export function requiresDataLossApproval(
  operation: string,
  changes: z.infer<typeof changesSchema>,
) {
  return (
    operation === "DESTROY" ||
    changes.some(
      (change) =>
        change.actions.includes("delete") || change.actions.includes("forget"),
    )
  );
}
