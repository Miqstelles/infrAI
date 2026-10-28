import { ConflictException } from "@nestjs/common";
import { z } from "zod";
import {
  approvedArchitectureSchema,
  dynamicArchitectureSchema,
} from "../terraform/architecture.contracts.js";
import { validArtifactFiles } from "../terraform/artifact-files.js";
import { validDynamicFiles } from "../terraform/dynamic-files.js";
import { acceptedErrorsSchema } from "../terraform/generation-review.js";
import { costEstimateSchema } from "../terraform/cost-estimate.contracts.js";
import {
  scaffoldFilesSchema,
  scaffoldHash,
  type ScaffoldFile,
} from "./codebase.contracts.js";

export const BUNDLE_VERSION = "codebase-terraform@1";
export const terraformPlanSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("dynamic"),
    architecture: dynamicArchitectureSchema,
  }),
  z.strictObject({
    kind: z.literal("template"),
    architecture: approvedArchitectureSchema,
    unpriced: z.boolean(),
  }),
]);
export const generationInputSchema = z.strictObject({
  version: z.literal(BUNDLE_VERSION),
  ownerId: z.uuid(),
  projectId: z.uuid(),
  recommendationId: z.uuid(),
  alternativeId: z.uuid(),
  plan: terraformPlanSchema,
  planHash: z.string().regex(/^[a-f0-9]{64}$/),
  scaffoldHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  summary: z.string().max(2000),
  assumptions: z.unknown(),
  deliveryMode: z.enum(["INITIAL", "TERRAFORM_PR"]),
});
export const bundleValidationSchema = z
  .object({
    version: z.literal(BUNDLE_VERSION),
    valid: z.boolean(),
    costEstimate: costEstimateSchema.optional(),
    acceptedWithErrors: z.boolean().optional(),
    acceptedAt: z.iso.datetime().optional(),
    acceptedBy: z.uuid().optional(),
    errorCode: z.string().optional(),
    diagnostics: acceptedErrorsSchema.shape.diagnostics.optional(),
    recommendationId: z.uuid(),
    alternativeId: z.uuid(),
    planHash: z.string().regex(/^[a-f0-9]{64}$/),
    scaffoldHash: z.string().regex(/^[a-f0-9]{64}$/),
    terraformHash: z.string().regex(/^[a-f0-9]{64}$/),
    deliveryMode: z.enum(["INITIAL", "TERRAFORM_PR"]),
  })
  .refine(
    (report) => report.valid || acceptedErrorsSchema.safeParse(report).success,
  );
export type GenerationInput = z.infer<typeof generationInputSchema>;
export function planHash(
  recommendationId: string,
  alternativeId: string,
  plan: z.infer<typeof terraformPlanSchema>,
) {
  return scaffoldHash([
    {
      path: "plan.json",
      content: JSON.stringify({ recommendationId, alternativeId, plan }),
    },
  ]);
}
export function terraformFiles(files: ScaffoldFile[]) {
  return files.filter((file) => file.path.startsWith("infra/terraform/"));
}
export function checkedBundle(files: ScaffoldFile[], report: unknown) {
  const parsed = bundleValidationSchema.safeParse(report);
  const tf = terraformFiles(files);
  if (
    !parsed.success ||
    !(validArtifactFiles(tf, true) || validDynamicFiles(tf)) ||
    scaffoldHash(tf) !== parsed.data.terraformHash ||
    scaffoldHash(
      files.filter((file) => !file.path.startsWith("infra/terraform/")),
    ) !== parsed.data.scaffoldHash
  )
    throw new ConflictException(
      "Gere e valide a codebase com Terraform antes de publicar. Revise os novos arquivos.",
    );
  return parsed.data;
}
export function mergeBundle(scaffold: ScaffoldFile[], tf: ScaffoldFile[]) {
  if (scaffold.some((file) => file.path.startsWith("infra/terraform/")))
    throw new ConflictException(
      "A base já contém Terraform; os arquivos existentes não serão substituídos.",
    );
  return scaffoldFilesSchema.parse([...scaffold, ...tf]);
}
export function terraformBranch(hash: string) {
  const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
  return `infrai/terraform-${id}`;
}
