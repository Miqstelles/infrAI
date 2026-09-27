// Real Terraform/provider smoke: no LLM, AWS credentials, plan, apply or GitHub calls.
import "reflect-metadata";
import assert from "node:assert/strict";
import { DynamicValidator } from "../dist/terraform/dynamic-validator.js";
import { PROVIDER_HCL } from "../dist/terraform/dynamic-files.js";
import { TerraformGenerator } from "../dist/terraform/terraform.generator.js";
import { functionArguments } from "./fixtures/hcl-function-examples.mjs";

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
  {
    path: "infra/terraform/functions.tf",
    content: `locals {\n${Object.entries(functionArguments)
      .flatMap(([name, args]) => [
        `  value_${name} = ${name}(${args})`,
        `  core_${name} = core::${name}(${args})`,
      ])
      .join("\n")}\n}\n`,
  },
];
const validator = new DynamicValidator();
let attempts = 0;
const target = new TerraformGenerator(
  {
    complete: async (messages) => {
      attempts++;
      if (attempts === 2) {
        assert.match(messages[3].content, /Função bloqueada: file\./);
        assert.match(messages[3].content, /Função bloqueada: templatestring\./);
      }
      return {
        message: {
          role: "assistant",
          content: JSON.stringify({
            files:
              attempts === 1
                ? [
                    ...files,
                    {
                      path: "infra/terraform/invalid.tf",
                      content:
                        'locals {\n blocked_a = file("must-not-read")\n blocked_b = templatestring(local.template, {})\n}\n',
                    },
                  ]
                : files,
          }),
        },
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      };
    },
  },
  {
    workspace: (signal, work) =>
      validator.workspace(signal, async (runtime) => {
        const schemas = await runtime.schemas(
          architecture.resources.map((r) => r.type),
        );
        assert.deepEqual(Object.keys(schemas), ["aws_lb", "aws_ecs_cluster"]);
        await assert.rejects(runtime.schemas(["aws_invented_resource"]), {
          code: "UNKNOWN_AWS_RESOURCE",
        });
        return work(runtime);
      }),
  },
);
const result = await target.generate(
  {
    architecture,
    summary: "Smoke sem AWS",
    assumptions: [],
    commitSha: "a".repeat(40),
    report: {},
    files: [],
  },
  AbortSignal.timeout(180000),
  async () => {},
);
assert.equal(attempts, 2);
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
