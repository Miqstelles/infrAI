import type { ArtifactFile } from "./aws-template.js";

const base = "infra/terraform/";
export const HCL_FILES = [
  "main.tf",
  "variables.tf",
  "ec2.tf",
  "rds.tf",
  "s3.tf",
  "cloudwatch.tf",
] as const;

export function validArtifactFiles(
  files: ArtifactFile[],
  validated: boolean,
  allowLegacy = false,
) {
  const paths = new Set(files.map((file) => file.path));
  if (paths.size !== files.length) return false;
  const required = [
    "README.md",
    ".gitignore",
    ...(validated ? [".terraform.lock.hcl"] : []),
  ];
  if (allowLegacy && paths.has(base + "main.tf.json")) {
    return (
      paths.size === required.length + 1 &&
      required.every((name) => paths.has(base + name))
    );
  }
  const allowed = new Set(
    [...HCL_FILES, ...required].map((name) => base + name),
  );
  return (
    [...paths].every((path) => allowed.has(path)) &&
    [...required, "main.tf", "variables.tf"].every((name) =>
      paths.has(base + name),
    ) &&
    HCL_FILES.slice(2).some((name) => paths.has(base + name))
  );
}
