import {
  checkHclPolicy,
  normalizeCloudFrontOutput,
  normalizeHclDependencies,
  normalizeHclJsonEncoding,
} from "./hcl-policy.js";
import { dynamicArchitectureSchema } from "./architecture.contracts.js";
import { GenerationError, generatedFilesSchema } from "./dynamic-files.js";
import { policyRepairHint } from "./policy-diagnostic.js";

// Separate Node process: parsing untrusted text cannot block the Nest event loop.
// The parent enforces timeout, heap limit, minimal environment and cancellation.
try {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > 1_500_000) throw new GenerationError("HCL_TOO_LARGE");
    chunks.push(buffer);
  }
  const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const { files } = generatedFilesSchema.parse({ files: payload.files });
  const architecture = dynamicArchitectureSchema.parse(payload.architecture);
  if (payload.normalize === true) {
    const outputs = await normalizeCloudFrontOutput(files);
    const normalized = await normalizeHclJsonEncoding(outputs, architecture);
    const dependencies = await normalizeHclDependencies(
      normalized.files,
      architecture,
    );
    // Normalization is not an approval: recheck file bounds and the entire AST
    // before returning any corrected source to the parent process.
    generatedFilesSchema.parse({ files: dependencies.files });
    await checkHclPolicy(dependencies.files, architecture);
    process.stdout.write(
      JSON.stringify({
        valid: true,
        files: dependencies.files,
        corrections: normalized.corrections,
        ...(dependencies.dependencyCorrections.length
          ? { dependencyCorrections: dependencies.dependencyCorrections }
          : {}),
      }),
    );
  } else {
    await checkHclPolicy(files, architecture);
    process.stdout.write(JSON.stringify({ valid: true }));
  }
} catch (error) {
  const code =
    error instanceof GenerationError ? error.code : "HCL_PARSE_ERROR";
  const repairHint =
    error instanceof GenerationError
      ? policyRepairHint(code, error.repairHint)
      : undefined;
  process.stdout.write(JSON.stringify({ valid: false, code, repairHint }));
  process.exitCode = 1;
}
