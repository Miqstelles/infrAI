import { ConflictException } from "@nestjs/common";
import { z } from "zod";
import { digest } from "./aws-template.js";
import { validDynamicFiles } from "./dynamic-files.js";

const diagnosticSchema = z.object({
  rule: z.string().max(120),
  path: z.string().max(100).optional(),
  line: z.number().int().positive().optional(),
  field: z.string().max(120).optional(),
});
export const acceptedErrorsSchema = z.object({
  valid: z.literal(false),
  acceptedWithErrors: z.literal(true),
  acceptedAt: z.iso.datetime(),
  acceptedBy: z.uuid(),
  errorCode: z.literal("VALIDATION_FAILED"),
  diagnostics: z.array(diagnosticSchema).max(12),
});
export const repairDraftSchema = z
  .object({
    files: z
      .array(z.object({ path: z.string(), content: z.string().max(100000) }))
      .min(5)
      .max(28)
      .refine(validDynamicFiles),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/),
    attempts: z.number().int().positive(),
    firstFailureAt: z.iso.datetime(),
    diagnostics: z.array(diagnosticSchema).max(12),
  })
  .refine((draft) => digest(draft.files) === draft.contentHash);
export type RepairDraft = z.infer<typeof repairDraftSchema>;
export type RepairCheckpoint = Omit<RepairDraft, "firstFailureAt">;

export function repairReview(
  report: unknown,
  failed = false,
  now = Date.now(),
) {
  const parsed = repairDraftSchema.safeParse(
    (report as { repairDraft?: unknown } | null)?.repairDraft,
  );
  if (!parsed.success) return null;
  const draft = parsed.data;
  return {
    ...draft,
    canContinue:
      failed ||
      draft.attempts >= 2 ||
      now - Date.parse(draft.firstFailureAt) >= 60_000,
  };
}

export function acceptRepair(
  report: unknown,
  failed: boolean,
  hash: string,
  ownerId: string,
) {
  const draft = repairReview(report, failed);
  if (!draft?.canContinue || draft.contentHash !== hash)
    throw new ConflictException(
      "Os arquivos mudaram ou a correção ainda está começando. Atualize a entrega e revise novamente.",
    );
  return {
    files: draft.files,
    validation: {
      valid: false as const,
      applied: false,
      acceptedWithErrors: true as const,
      acceptedAt: new Date().toISOString(),
      acceptedBy: ownerId,
      errorCode: "VALIDATION_FAILED" as const,
      diagnostics: draft.diagnostics,
      attempts: draft.attempts,
    },
  };
}
