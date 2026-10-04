// Real Terraform/provider smoke: no LLM, AWS credentials, plan, apply or GitHub calls.
import "reflect-metadata";
import assert from "node:assert/strict";
import { DynamicValidator } from "../dist/terraform/dynamic-validator.js";
import { PROVIDER_HCL } from "../dist/terraform/dynamic-files.js";
import { TerraformGenerator } from "../dist/terraform/terraform.generator.js";
import { functionArguments } from "./fixtures/hcl-function-examples.mjs";

// GIVEN: Approved AWS resources and model output with encoding typos and multiple dependency mismatches.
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
      dependsOn: ["aws_lb.app"],
    },
    {
      type: "aws_iam_role",
      name: "task",
      quantity: 1,
      purpose: "Role de execução da tarefa",
      dependsOn: ["aws_ecs_cluster.app"],
    },
    {
      type: "aws_ecs_task_definition",
      name: "app",
      quantity: 1,
      purpose: "Definição da aplicação em Fargate",
      dependsOn: ["aws_iam_role.task"],
    },
  ],
};
const files = [
  {
    path: "infra/terraform/variables.tf",
    content:
      'variable "aws_region" { type = string }\nvariable "subnet_ids" { type = list(string) }\nvariable "security_group_ids" { type = list(string) }\nvariable "container_image" { type = string }\n',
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
  {
    path: "infra/terraform/iam.tf",
    content: `locals {
  task_assume_policy = encode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = "sts:AssumeRole"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
    }]
  })
}
resource "aws_iam_role" "task" {
  name = "infrai-smoke-task"
  assume_role_policy = local.task_assume_policy
}
`,
  },
  {
    path: "infra/terraform/ecs-task.tf",
    content: `locals {
  task_containers = [{
    name = "app"
    image = var.container_image
    essential = true
    portMappings = [{ containerPort = 3000, protocol = "tcp" }]
  }]
}
resource "aws_ecs_task_definition" "app" {
  family = "infrai-smoke"
  network_mode = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu = "256"
  memory = "512"
  execution_role_arn = aws_iam_role.task.arn
  depends_on = [aws_ecs_cluster.app]
  container_definitions = encode(local.task_containers)
}
`,
  },
  {
    path: "infra/terraform/outputs.tf",
    content:
      'output "generic_json" { value = encode({ sample = true }) }\noutput "alias_json" { value = core::encode(["a"]) }\n',
  },
];
const validator = new DynamicValidator();
let attempts = 0;
const target = new TerraformGenerator(
  {
    complete: async (messages) => {
      attempts++;
      assert.ok(
        attempts <= 3,
        "encoding and approved dependencies must not require another LLM call",
      );
      if (attempts === 2) {
        assert.match(messages[3].content, /Função bloqueada: file\./);
        assert.match(messages[3].content, /Função bloqueada: templatestring\./);
        assert.doesNotMatch(messages[3].content, /Função bloqueada: encode\./);
      }
      if (attempts === 3) {
        assert.match(messages[3].content, /VALIDATION_FAILED/);
        const location = messages[3].content.match(
          /files\[4\], linha (\d+): Unsupported argument/,
        );
        assert.ok(location, "provider diagnostic must identify the IAM file");
        const repairFiles = JSON.parse(messages[2].content).files;
        assert.match(
          repairFiles[4].content.split("\n")[Number(location[1]) - 1],
          /unsupported_review_field/,
        );
        assert.doesNotMatch(messages[3].content, /unsupported_review_field/);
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
                : attempts === 2
                  ? files.map((file) =>
                      file.path.endsWith("iam.tf")
                        ? {
                            ...file,
                            content: file.content.replace(
                              'name = "infrai-smoke-task"',
                              'name = "infrai-smoke-task"\n unsupported_review_field = true',
                            ),
                          }
                        : file,
                    )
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
        assert.deepEqual(Object.keys(schemas), [
          "aws_lb",
          "aws_ecs_cluster",
          "aws_iam_role",
          "aws_ecs_task_definition",
        ]);
        await assert.rejects(runtime.schemas(["aws_invented_resource"]), {
          code: "UNKNOWN_AWS_RESOURCE",
        });
        return work({
          ...runtime,
          validate: async (...args) => {
            try {
              return await runtime.validate(...args);
            } catch (error) {
              // This smoke uses only fixed test fixtures; expose CLI diagnostics
              // here so a runtime failure is not hidden by the production gate.
              if (!(error instanceof Error) || !("code" in error)) throw error;
              if (typeof error.code === "number") console.error(error);
              throw error;
            }
          },
        });
      }),
  },
);
// WHEN: Generate and validate through the real parser and Terraform AWS provider.
const result = await target.generate(
  {
    architecture,
    summary: "Smoke sem AWS",
    assumptions: [],
    commitSha: "a".repeat(40),
    report: {},
    files: [],
  },
  AbortSignal.timeout(300000),
  async () => {},
);
// THEN: Unsafe functions and a real provider validation error each require one
// model repair; encoding and dependencies are corrected locally on every pass.
assert.equal(attempts, 3);
assert.equal(result.validation.valid, true);
assert.equal(result.validation.applied, false);
assert.equal(result.validation.warningCount, 0);
assert.deepEqual(result.validation.automaticCorrections, [
  { fileIndex: 4, line: 2, functionName: "encode", replacement: "jsonencode" },
  { fileIndex: 5, line: 17, functionName: "encode", replacement: "jsonencode" },
  { fileIndex: 6, line: 1, functionName: "encode", replacement: "jsonencode" },
  {
    fileIndex: 6,
    line: 2,
    functionName: "core::encode",
    replacement: "jsonencode",
  },
]);
assert.match(
  result.files.find((f) => f.path.endsWith("iam.tf")).content,
  /task_assume_policy\s*=\s*jsonencode\(/,
);
assert.match(
  result.files.find((f) => f.path.endsWith("ecs-task.tf")).content,
  /container_definitions\s*=\s*jsonencode\(/,
);
assert.match(
  result.files.find((f) => f.path.endsWith("outputs.tf")).content,
  /generic_json"\s*\{\s*value\s*=\s*jsonencode\(/,
);
assert.doesNotMatch(
  result.files
    .filter((file) => file.path.endsWith(".tf"))
    .map((file) => file.content)
    .join("\n"),
  /\bencode\s*\(/,
);
assert.equal(
  result.files.find((f) => f.path.endsWith("main.tf")).content,
  PROVIDER_HCL,
);
assert.match(
  result.files.find((f) => f.path.endsWith("ecs.tf")).content,
  /resource "aws_ecs_cluster" "app"/,
);
for (const [filename, dependency] of [
  ["ecs.tf", "aws_lb.app"],
  ["iam.tf", "aws_ecs_cluster.app"],
  ["ecs-task.tf", "aws_iam_role.task"],
]) {
  const content = result.files.find((f) => f.path.endsWith(filename)).content;
  assert.match(
    content,
    new RegExp(
      `depends_on\\s*=\\s*\\[\\s*${dependency.replaceAll(".", "\\.")}\\s*\\]`,
    ),
  );
}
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
