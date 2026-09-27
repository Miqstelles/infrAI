// Real Terraform/provider smoke: no LLM, AWS credentials, plan, apply or GitHub calls.
import "reflect-metadata";
import assert from "node:assert/strict";
import { DynamicValidator } from "../dist/terraform/dynamic-validator.js";
import { PROVIDER_HCL } from "../dist/terraform/dynamic-files.js";

const architecture = {
  provider: "aws",
  resources: [
    {
      type: "aws_lb",
      name: "app",
      quantity: 1,
      purpose: "ALB privado",
      dependsOn: [],
    },
    {
      type: "aws_ecs_cluster",
      name: "app",
      quantity: 1,
      purpose: "Cluster da aplicação",
      dependsOn: [],
    },
  ],
};
const files = [
  {
    path: "infra/terraform/variables.tf",
    content:
      'variable "aws_region" { type = string }\nvariable "subnet_ids" { type = list(string) }\nvariable "security_group_ids" { type = list(string) }\n',
  },
  {
    path: "infra/terraform/alb.tf",
    content:
      'resource "aws_lb" "app" {\n internal = true\n load_balancer_type = "application"\n subnets = var.subnet_ids\n security_groups = var.security_group_ids\n enable_deletion_protection = true\n}\n',
  },
  {
    path: "infra/terraform/ecs.tf",
    content: 'resource "aws_ecs_cluster" "app" { name = "infrai-review" }\n',
  },
];
const target = new DynamicValidator();
const result = await target.workspace(
  AbortSignal.timeout(180000),
  async (runtime) => {
    const schemas = await runtime.schemas(
      architecture.resources.map((r) => r.type),
    );
    assert.deepEqual(Object.keys(schemas), ["aws_lb", "aws_ecs_cluster"]);
    await assert.rejects(runtime.schemas(["aws_invented_resource"]), {
      code: "UNKNOWN_AWS_RESOURCE",
    });
    return runtime.validate(files, architecture);
  },
);
assert.equal(result.validation.valid, true);
assert.equal(result.validation.applied, false);
assert.equal(result.validation.warningCount, 0);
assert.equal(
  result.files.find((f) => f.path.endsWith("main.tf")).content,
  PROVIDER_HCL,
);
assert.match(
  result.files.find((f) => f.path.endsWith("ecs.tf")).content,
  /resource "aws_ecs_cluster" "app"/,
);
assert.equal(
  result.files.some((f) => f.path.endsWith(".terraform.lock.hcl")),
  true,
);
console.log(
  JSON.stringify({
    validation: result.validation,
    files: result.files.map((f) => f.path),
  }),
);
