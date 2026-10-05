import { z } from "zod";
import type { ArtifactFile } from "./aws-template.js";
import type { ValidationDiagnosticMetadata } from "./validation-diagnostic.js";

export const DYNAMIC_VERSION = "aws-ai@1";
export const PROVIDER_HCL = `terraform {
  required_version = ">= 1.14.0, < 2.0.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "= 6.0.0"
    }
  }
}
provider "aws" {
  region = var.aws_region
}
`;
export const generatedFilesSchema = z
  .strictObject({
    files: z
      .array(
        z.strictObject({
          path: z
            .string()
            .regex(/^infra\/terraform\/[a-z][a-z0-9_-]{0,60}\.tf$/),
          content: z.string().min(1).max(60000),
        }),
      )
      .min(1)
      .max(24),
  })
  .superRefine(({ files }, context) => {
    const paths = new Set<string>();
    files.forEach((file, index) => {
      if (paths.has(file.path))
        context.addIssue({
          code: "custom",
          path: ["files", index, "path"],
          message: "DUPLICATE_FILE_PATH",
        });
      paths.add(file.path);
      if (/(?:^|\/)(?:main|override|.*_override)\.tf$/.test(file.path))
        context.addIssue({
          code: "custom",
          path: ["files", index, "path"],
          message: "RESERVED_FILE_PATH",
        });
    });
    if (!paths.has("infra/terraform/variables.tf"))
      context.addIssue({
        code: "custom",
        path: ["files"],
        message: "VARIABLES_FILE_REQUIRED",
      });
    if (files.reduce((n, f) => n + Buffer.byteLength(f.content), 0) > 200000)
      context.addIssue({
        code: "custom",
        path: ["files"],
        message: "FILES_BYTE_LIMIT",
      });
  });

export function validDynamicFiles(files: ArtifactFile[]) {
  const paths = new Set(files.map((file) => file.path));
  if (paths.size !== files.length || files.length > 28) return false;
  const expected = [
    "main.tf",
    "README.md",
    ".gitignore",
    ".terraform.lock.hcl",
  ];
  if (!expected.every((name) => paths.has(`infra/terraform/${name}`)))
    return false;
  if (
    files.find((file) => file.path === "infra/terraform/main.tf")?.content !==
    PROVIDER_HCL
  )
    return false;
  return generatedFilesSchema.safeParse({
    files: files.filter(
      (f) => !expected.some((name) => f.path === `infra/terraform/${name}`),
    ),
  }).success;
}

export class GenerationError extends Error {
  constructor(
    readonly code: string,
    readonly repairHint?: string,
    readonly repairFiles?: ArtifactFile[],
    readonly validationDiagnostics?: ValidationDiagnosticMetadata[],
  ) {
    super(code);
  }
}
