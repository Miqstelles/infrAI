import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  dynamicArchitectureSchema,
  resourceGraphIssue,
} from "../dist/terraform/architecture.contracts.js";
import { toolSchemas } from "../dist/agent/agent.contracts.js";
import {
  parseToolInput,
  ToolInputError,
} from "../dist/agent/tool-validation.js";

const resource = (type, name, purpose, dependsOn = [], quantity = 1) => ({
  type,
  name,
  purpose,
  dependsOn,
  quantity,
});
const task = resource(
  "aws_ecs_task_definition",
  "application",
  "Executar a aplicação no Fargate.",
);
const executionRole = resource(
  "aws_iam_role",
  "execution_role",
  "Permissões de execução de tarefas ECS no Fargate.",
);
const ruleMessage =
  "A role de execução de tarefas ECS deve existir antes da task definition e do serviço. Remova de dependsOn caminhos para aws_ecs_task_definition ou aws_ecs_service; relações de uso pertencem a connections.";

test("should reject an ECS execution role created after its task definition with static tool feedback", () => {
  // Arrange
  const input = {
    connections: [],
    productType: "CRM",
    stack: ["Next.js"],
    estimatedUsers: 100,
    monthlyBudget: 150,
    requirements: [],
    summary: "Arquitetura ECS para revisão.",
    assumptions: ["Aplicação executada no ECS."],
    pricingStatus: "UNESTIMATED",
    provider: "aws",
    services: [
      {
        slug: "amazon-ecs",
        quantity: 1,
        justification: "Executar a aplicação no Fargate.",
      },
    ],
    resources: [
      task,
      { ...executionRole, dependsOn: ["aws_ecs_task_definition.application"] },
    ],
  };
  const target = toolSchemas.propor_arquitetura_sem_custo;

  // Act / Assert
  assert.throws(
    () => parseToolInput(target, input),
    (error) => {
      assert.ok(error instanceof ToolInputError);
      assert.equal(error.getStatus(), 400);
      assert.deepEqual(error.issues, [
        {
          field: "resources.1.dependsOn.0",
          rule: "ecs_execution_role_order",
          message: ruleMessage,
        },
      ]);
      assert.equal(JSON.stringify(error.issues).includes("application"), false);
      return true;
    },
  );
});

test("should reject an ECS task role that transitively depends on its service at the role dependency path", () => {
  // Arrange
  const resources = [
    task,
    resource("aws_ecs_service", "application", "Serviço ECS.", [
      "aws_ecs_task_definition.application",
    ]),
    resource("aws_cloudwatch_log_group", "application", "Logs do serviço.", [
      "aws_ecs_service.application",
    ]),
    resource("aws_s3_bucket", "assets", "Arquivos da aplicação."),
    resource("aws_iam_role", "ecs_task_role", "Acesso AWS para tarefas ECS.", [
      "aws_s3_bucket.assets",
      "aws_cloudwatch_log_group.application",
    ]),
  ];
  const target = resourceGraphIssue;

  // Act
  const actual = target(resources);

  // Assert
  assert.deepEqual(actual, {
    path: ["resources", 4, "dependsOn", 1],
    rule: "ecs_execution_role_order",
  });
});

test("should preserve resource counts and valid ECS prerequisites without changing the approved graph", () => {
  // Arrange
  const resources = [
    resource("aws_ecs_cluster", "application", "Cluster ECS."),
    executionRole,
    {
      ...task,
      quantity: 2,
      dependsOn: ["aws_ecs_cluster.application", "aws_iam_role.execution_role"],
    },
    resource(
      "aws_ecs_service",
      "application",
      "Serviço ECS.",
      ["aws_ecs_task_definition.application"],
      2,
    ),
    resource("aws_cloudwatch_log_group", "after_task", "Logs derivados.", [
      "aws_ecs_task_definition.application",
    ]),
    resource("aws_ssm_parameter", "after_service", "Informação do serviço.", [
      "aws_ecs_service.application",
    ]),
  ];
  const input = { provider: "aws", resources };
  const target = dynamicArchitectureSchema;

  // Act
  const actual = target.parse(input);

  // Assert
  assert.deepEqual(actual, input);
  assert.equal(
    resources.reduce((sum, item) => sum + item.quantity, 0),
    8,
  );
});

test("should preserve other IAM roles whose creation legitimately depends on an ECS service", () => {
  // Arrange
  const resources = [
    task,
    resource("aws_ecs_service", "application", "Serviço ECS.", [
      "aws_ecs_task_definition.application",
    ]),
    resource(
      "aws_iam_role",
      "autoscaling_role",
      "Autoscaling do serviço ECS.",
      ["aws_ecs_service.application"],
    ),
    resource(
      "aws_iam_role",
      "execution_role",
      "Executar workflow Step Functions após criar o serviço.",
      ["aws_ecs_service.application"],
    ),
  ];
  const target = dynamicArchitectureSchema;
  const input = { provider: "aws", resources };

  // Act
  const actual = target.parse(input);

  // Assert
  assert.deepEqual(actual, input);
});
