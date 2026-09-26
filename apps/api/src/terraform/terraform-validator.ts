import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ArtifactFile } from "./aws-template.js";

const execute = promisify(execFile);
@Injectable()
export class TerraformValidator {
  private busy = false;
  async validate(files: ArtifactFile[]) {
    if (this.busy)
      throw new ServiceUnavailableException(
        "Outra validação Terraform está em andamento. Aguarde e tente novamente.",
      );
    this.busy = true;
    // Only our deterministic template is copied. No repository files or model-written programs are executed.
    let directory: string | undefined;
    try {
      directory = await mkdtemp(join(tmpdir(), "infrai-terraform-"));
      const env = {
        PATH: process.env.PATH,
        TF_CLI_CONFIG_FILE: join(directory, "terraform.rc"),
        TF_IN_AUTOMATION: "1",
        CHECKPOINT_DISABLE: "1",
        AWS_EC2_METADATA_DISABLED: "true",
      };
      await writeFile(join(directory, "terraform.rc"), "", { mode: 0o600 });
      await writeFile(
        join(directory, "main.tf.json"),
        files.find((file) => file.path === "infra/terraform/main.tf.json")!
          .content,
        { mode: 0o600 },
      );
      const options = {
        cwd: directory,
        env,
        timeout: 90000,
        maxBuffer: 1_000_000,
      };
      await execute(
        "terraform",
        ["init", "-backend=false", "-input=false", "-no-color"],
        options,
      );
      const { stdout } = await execute("terraform", ["validate", "-json"], {
        ...options,
        timeout: 15000,
      });
      const result = JSON.parse(stdout);
      if (!result.valid || result.error_count) throw new Error("invalid");
      const lock = await readFile(
        join(directory, ".terraform.lock.hcl"),
        "utf8",
      );
      return {
        files: [
          ...files,
          { path: "infra/terraform/.terraform.lock.hcl", content: lock },
        ],
        validation: {
          valid: true,
          commands: [
            "terraform init -backend=false",
            "terraform validate -json",
          ],
          warningCount: result.warning_count,
          applied: false,
        },
      };
    } catch {
      throw new ServiceUnavailableException(
        "Terraform não pôde ser validado. Confira o binário terraform e o acesso ao registry na API. Nenhum PR foi criado.",
      );
    } finally {
      this.busy = false;
      if (directory) await rm(directory, { recursive: true, force: true });
    }
  }
}
