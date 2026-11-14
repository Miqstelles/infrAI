// Run inside the deployment-runner image with --network none. Exercises the
// actual configuration writers and pinned Terraform/provider without AWS.
import assert from "node:assert/strict";
import { mkdtemp, writeFile, copyFile, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import {
  destructionBindingFile,
  destructionVariable,
} from "../dist/deployments/site-destruction.js";
import { PROVIDER_HCL } from "../dist/terraform/dynamic-files.js";
import {
  executionOverride,
  mirrorConfiguration,
} from "../dist/deployments/deployment-runner.js";

const directory = await mkdtemp(join(tmpdir(), "infrai-runtime-check-"));
const mirror = process.env.TERRAFORM_PROVIDER_MIRROR ?? "/opt/terraform-mirror";
try {
  await writeFile(join(directory, "main.tf"), PROVIDER_HCL);
  await writeFile(
    join(directory, "variables.tf"),
    'variable "aws_region" { type = string }\n',
  );
  await writeFile(
    join(directory, "app.tf"),
    'resource "aws_s3_bucket" "app" { bucket = "infrai-runtime-validation-only" }\n',
  );
  await writeFile(
    join(directory, "infrai_override.tf"),
    executionOverride("123456789012"),
  );
  await writeFile(join(directory, "terraform.rc"), mirrorConfiguration(mirror));
  const bindingId = randomUUID();
  assert.equal(
    destructionBindingFile(bindingId).endsWith("_override.tf"),
    false,
  );
  await writeFile(
    join(directory, destructionBindingFile(bindingId)),
    `variable "${destructionVariable(bindingId)}" {\n  type = string\n  default = "${"a".repeat(64)}"\n}\n`,
  );
  await copyFile(
    join(mirror, ".terraform.lock.hcl"),
    join(directory, ".terraform.lock.hcl"),
  );
  const options = {
    cwd: directory,
    env: {
      PATH: process.env.PATH,
      TF_CLI_CONFIG_FILE: join(directory, "terraform.rc"),
      TF_IN_AUTOMATION: "1",
      CHECKPOINT_DISABLE: "1",
      AWS_EC2_METADATA_DISABLED: "true",
    },
    encoding: "utf8",
    timeout: 90000,
  };
  console.log(execFileSync("terraform", ["version"], options).split("\n")[0]);
  execFileSync(
    "terraform",
    [
      "init",
      "-backend=false",
      "-input=false",
      "-lockfile=readonly",
      "-no-color",
    ],
    options,
  );
  const result = JSON.parse(
    execFileSync("terraform", ["validate", "-json"], options),
  );
  assert.equal(result.valid, true, JSON.stringify(result));
  assert.equal(result.error_count, 0);
  assert.equal(result.warning_count, 0);
  console.log(
    "Pinned Linux provider, backend override and CLI configuration validated.",
  );
} finally {
  await rm(directory, { recursive: true, force: true });
}
