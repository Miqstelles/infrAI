import { Injectable } from "@nestjs/common";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, readFile, rm, copyFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import type { ArtifactFile } from "./aws-template.js";
import type { DynamicArchitecture } from "./architecture.contracts.js";
import type {
  HclDependencyCorrection,
  HclEncodingCorrection,
} from "./hcl-policy.js";
import { policyRepairHint } from "./policy-diagnostic.js";
import { compactProviderSchema } from "./provider-schema.js";
import {
  providerSchemaIdentifiers,
  validationDiagnosticMetadata,
  validationRepairHint,
} from "./validation-diagnostic.js";
import { errorFields, logEvent } from "../observability/logging.js";
import {
  GenerationError,
  PROVIDER_HCL,
  generatedFilesSchema,
} from "./dynamic-files.js";

const execute = promisify(execFile);
const policyPath = fileURLToPath(
  new URL("./hcl-policy.runner.js", import.meta.url),
);

@Injectable()
export class DynamicValidator {
  private providerSchema: Record<string, unknown> | undefined;
  async policy(
    files: ArtifactFile[],
    architecture: DynamicArchitecture,
    signal: AbortSignal,
  ) {
    await this.runPolicy(files, architecture, signal, false);
  }

  async prepare(
    files: ArtifactFile[],
    architecture: DynamicArchitecture,
    signal: AbortSignal,
  ) {
    return this.runPolicy(files, architecture, signal, true);
  }

  private async runPolicy(
    files: ArtifactFile[],
    architecture: DynamicArchitecture,
    signal: AbortSignal,
    normalize: boolean,
  ): Promise<{
    files: ArtifactFile[];
    corrections: HclEncodingCorrection[];
    dependencyCorrections?: HclDependencyCorrection[];
  }> {
    const parsed = generatedFilesSchema.safeParse({ files });
    if (!parsed.success) throw new GenerationError("INVALID_FILES");
    // Strict AST gate BEFORE init/validate. No regex-only HCL security boundary.
    return new Promise((resolve, reject) => {
      const child = execFile(
        process.execPath,
        ["--max-old-space-size=128", policyPath],
        {
          signal,
          timeout: 10000,
          // Normalization returns the bounded artifact, including JSON escapes.
          maxBuffer: normalize ? 1_500_000 : 16384,
          env: { PATH: process.env.PATH },
        },
        (error, stdout) => {
          if (signal.aborted) {
            reject(new GenerationError("GENERATION_INTERRUPTED"));
            return;
          }
          try {
            const result = JSON.parse(stdout);
            if (!error && result.valid === true) {
              if (!normalize) {
                resolve({ files, corrections: [] });
                return;
              }
              const output = generatedFilesSchema.parse({
                files: result.files,
              });
              const corrections: HclEncodingCorrection[] = result.corrections;
              if (
                !Array.isArray(corrections) ||
                corrections.some(
                  (correction) =>
                    !correction ||
                    !Number.isInteger(correction.fileIndex) ||
                    correction.fileIndex < 0 ||
                    correction.fileIndex >= output.files.length ||
                    !Number.isInteger(correction.line) ||
                    correction.line < 1 ||
                    !["encode", "core::encode"].includes(
                      correction.functionName,
                    ) ||
                    correction.replacement !== "jsonencode",
                )
              )
                throw new Error("Invalid correction metadata");
              const dependencyCorrections: HclDependencyCorrection[] =
                result.dependencyCorrections ?? [];
              if (
                !Array.isArray(dependencyCorrections) ||
                dependencyCorrections.some(
                  (correction) =>
                    !correction ||
                    !Number.isInteger(correction.fileIndex) ||
                    correction.fileIndex < 0 ||
                    correction.fileIndex >= output.files.length ||
                    !Number.isInteger(correction.line) ||
                    correction.line < 1 ||
                    !Number.isInteger(correction.resourceIndex) ||
                    correction.resourceIndex < 0 ||
                    correction.resourceIndex >= architecture.resources.length ||
                    correction.attribute !== "depends_on",
                )
              )
                throw new Error("Invalid dependency correction metadata");
              resolve({
                files: output.files,
                corrections,
                ...(dependencyCorrections.length
                  ? { dependencyCorrections }
                  : {}),
              });
            } else
              reject(
                new GenerationError(
                  /^[A-Z_]{1,80}$/.test(result.code)
                    ? result.code
                    : "HCL_POLICY_FAILED",
                  policyRepairHint(result.code, result.repairHint),
                ),
              );
          } catch {
            reject(new GenerationError("HCL_PARSER_UNAVAILABLE"));
          }
        },
      );
      child.stdin?.on("error", () => {});
      child.stdin?.end(JSON.stringify({ files, architecture, normalize }));
    });
  }

  async workspace<T>(
    signal: AbortSignal,
    work: (runtime: {
      schemas: (types: string[]) => Promise<object>;
      reviewFiles: (files: ArtifactFile[]) => Promise<ArtifactFile[]>;
      validate: (
        files: ArtifactFile[],
        architecture: DynamicArchitecture,
      ) => Promise<{ files: ArtifactFile[]; validation: object }>;
    }) => Promise<T>,
  ) {
    const directory = await mkdtemp(join(tmpdir(), "infrai-ai-terraform-"));
    try {
      const env = {
        PATH: process.env.PATH,
        HOME: directory,
        TF_CLI_CONFIG_FILE: join(directory, "terraform.rc"),
        TF_IN_AUTOMATION: "1",
        CHECKPOINT_DISABLE: "1",
        AWS_EC2_METADATA_DISABLED: "true",
      };
      const options = {
        cwd: directory,
        env,
        signal,
        timeout: 90000,
        maxBuffer: 32_000_000,
      };
      const mirror = process.env.TERRAFORM_PROVIDER_MIRROR;
      if (mirror && !/^\/[a-zA-Z0-9_./-]+$/.test(mirror))
        throw new GenerationError("TERRAFORM_RUNTIME_UNAVAILABLE");
      if (mirror)
        await copyFile(
          join(mirror, ".terraform.lock.hcl"),
          join(directory, ".terraform.lock.hcl"),
        );
      await writeFile(
        join(directory, "terraform.rc"),
        mirror
          ? `provider_installation { filesystem_mirror { path = "${mirror}" } }\n`
          : "",
        { mode: 0o600 },
      );
      await writeFile(join(directory, "main.tf"), PROVIDER_HCL, {
        mode: 0o600,
      });
      await writeFile(
        join(directory, "variables.tf"),
        'variable "aws_region" { type = string }\n',
        { mode: 0o600 },
      );
      // Init only trusted config and one pinned official provider, never model config/modules.
      let schema = this.providerSchema;
      const schemaCacheHit = !!schema;
      let runtimeStage = "INIT";
      try {
        let stepStarted = performance.now();
        logEvent("info", "terraform.runtime_step_started", {
          stage: runtimeStage,
        });
        await execute(
          "terraform",
          ["init", "-backend=false", "-input=false", "-no-color"],
          options,
        );
        logEvent("info", "terraform.runtime_step_completed", {
          stage: runtimeStage,
          durationMs: Math.round(performance.now() - stepStarted),
        });
        runtimeStage = "PROVIDER_SCHEMA";
        stepStarted = performance.now();
        logEvent("info", "terraform.runtime_step_started", {
          stage: runtimeStage,
        });
        if (!schema) {
          const stdout = (
            await execute(
              "terraform",
              ["providers", "schema", "-json"],
              options,
            )
          ).stdout;
          schema =
            JSON.parse(stdout).provider_schemas[
              "registry.terraform.io/hashicorp/aws"
            ].resource_schemas;
          this.providerSchema = schema;
        }
        logEvent("info", "terraform.runtime_step_completed", {
          stage: runtimeStage,
          durationMs: Math.round(performance.now() - stepStarted),
          cacheHit: schemaCacheHit,
        });
      } catch (error) {
        logEvent("error", "terraform.runtime_failed", {
          stage: runtimeStage,
          ...errorFields(error),
        });
        throw new GenerationError("TERRAFORM_RUNTIME_UNAVAILABLE");
      }
      if (!schema) throw new GenerationError("TERRAFORM_RUNTIME_UNAVAILABLE");
      const schemaIdentifiers = providerSchemaIdentifiers(schema);
      let previousPaths: string[] = [];
      const automaticCorrections: HclEncodingCorrection[] = [];
      const automaticDependencyCorrections: HclDependencyCorrection[] = [];
      return await work({
        reviewFiles: async (files) => [
          { path: "infra/terraform/main.tf", content: PROVIDER_HCL },
          ...files,
          {
            path: "infra/terraform/.terraform.lock.hcl",
            content: await readFile(
              join(directory, ".terraform.lock.hcl"),
              "utf8",
            ),
          },
        ],
        schemas: async (types) => {
          const selected: Record<string, unknown> = {};
          for (const type of new Set(types)) {
            if (!Object.hasOwn(schema!, type))
              throw new GenerationError("UNKNOWN_AWS_RESOURCE");
            // Preserve required/optional/type and nested blocks; discard verbose prose/computed-only attributes.
            selected[type] = compactProviderSchema(schema![type]);
          }
          if (Buffer.byteLength(JSON.stringify(selected)) > 65000)
            throw new GenerationError("ARCHITECTURE_TOO_LARGE");
          return selected;
        },
        validate: async (files, architecture) => {
          const prepared = await this.prepare(files, architecture, signal);
          files = prepared.files;
          for (const correction of prepared.corrections) {
            if (
              !automaticCorrections.some(
                (item) =>
                  item.fileIndex === correction.fileIndex &&
                  item.line === correction.line &&
                  item.functionName === correction.functionName,
              )
            )
              automaticCorrections.push(correction);
            logEvent("info", "terraform.function_corrected", correction);
          }
          for (const correction of prepared.dependencyCorrections ?? []) {
            if (
              !automaticDependencyCorrections.some(
                (item) => item.resourceIndex === correction.resourceIndex,
              )
            )
              automaticDependencyCorrections.push(correction);
            logEvent("info", "terraform.dependencies_corrected", {
              fileIndex: correction.fileIndex,
              line: correction.line,
            });
          }
          for (const path of previousPaths)
            await rm(join(directory, path), { force: true });
          previousPaths = files.map((file) =>
            file.path.slice("infra/terraform/".length),
          );
          for (const file of files)
            await writeFile(
              join(directory, file.path.slice("infra/terraform/".length)),
              file.content,
              { mode: 0o600 },
            );
          await execute("terraform", ["fmt", "-no-color"], options);
          const formatted = await Promise.all(
            files.map(async (file) => ({
              path: file.path,
              content: await readFile(
                join(directory, file.path.slice("infra/terraform/".length)),
                "utf8",
              ),
            })),
          );
          if (!generatedFilesSchema.safeParse({ files: formatted }).success)
            throw new GenerationError("INVALID_FILES");
          let output: string;
          try {
            output = (
              await execute("terraform", ["validate", "-json"], options)
            ).stdout;
          } catch (error) {
            output = String((error as { stdout?: string }).stdout ?? "");
            if (!output) throw new GenerationError("TERRAFORM_UNAVAILABLE");
          }
          const result = JSON.parse(output);
          if (!result.valid || result.error_count) {
            const diagnostics = validationDiagnosticMetadata(
              result.diagnostics ?? [],
              formatted,
              schemaIdentifiers,
            );
            for (const diagnostic of diagnostics)
              logEvent("warn", "terraform.validation_rejected", {
                validationRule: diagnostic.rule,
                fileIndex: diagnostic.fileIndex,
                line: diagnostic.line,
                field: diagnostic.field,
              });
            throw new GenerationError(
              "VALIDATION_FAILED",
              validationRepairHint(
                result.diagnostics ?? [],
                formatted,
                schemaIdentifiers,
              ),
              formatted,
              diagnostics,
            );
          }
          // Recheck formatted output. The reviewed hash will cover these exact bytes.
          await this.policy(formatted, architecture, signal);
          return {
            files: [
              { path: "infra/terraform/main.tf", content: PROVIDER_HCL },
              ...formatted,
              {
                path: "infra/terraform/.terraform.lock.hcl",
                content: await readFile(
                  join(directory, ".terraform.lock.hcl"),
                  "utf8",
                ),
              },
            ],
            validation: {
              valid: true,
              applied: false,
              warningCount: result.warning_count,
              automaticCorrections,
              automaticDependencyCorrections,
              commands: [
                "HCL AST policy",
                "terraform fmt",
                "terraform validate -json",
              ],
              provider: "hashicorp/aws@6.0.0",
            },
          };
        },
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}
