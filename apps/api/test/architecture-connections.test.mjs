import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  dynamicArchitectureSchema,
  approvedArchitectureSchema,
} from "../dist/terraform/architecture.contracts.js";
import {
  planSchema,
  unpricedPlanSchema,
  toolSchemas,
  toolDefinitions,
} from "../dist/agent/agent.contracts.js";
import {
  parseToolInput,
  ToolInputError,
} from "../dist/agent/tool-validation.js";
import { AgentTools } from "../dist/agent/agent.tools.js";
import { RecommendationsRepository } from "../dist/recommendations/recommendations.repository.js";
import { TerraformService } from "../dist/terraform/terraform.service.js";
import { TerraformGenerator } from "../dist/terraform/terraform.generator.js";

const resource = (type, name, quantity = 1, dependsOn = []) => ({
  type,
  name,
  quantity,
  purpose: `Recurso ${name}`,
  dependsOn,
});
const connection = (from, to, kind = "request", label = "HTTPS") => ({
  from,
  to,
  kind,
  label,
});
const resources = [
  resource("aws_s3_bucket", "frontend"),
  resource("aws_cloudfront_distribution", "frontend", 1, [
    "aws_s3_bucket.frontend",
  ]),
  resource("aws_apigatewayv2_api", "api"),
  resource("aws_lambda_function", "producer"),
  resource("aws_lambda_function", "consumer"),
  resource("aws_lambda_function", "replicas", 4),
  resource("aws_sqs_queue", "jobs"),
  resource("aws_db_instance", "postgres"),
  resource("aws_route53_record", "frontend"),
  resource("aws_acm_certificate", "frontend"),
  resource("aws_cloudwatch_log_group", "consumer"),
];
const connections = [
  connection("users", "aws_cloudfront_distribution.frontend"),
  connection(
    "aws_cloudfront_distribution.frontend",
    "aws_s3_bucket.frontend",
    "data",
    "Arquivos estáticos via OAC",
  ),
  connection("users", "aws_apigatewayv2_api.api"),
  connection(
    "aws_apigatewayv2_api.api",
    "aws_lambda_function.producer",
    "request",
    "Invoca o producer",
  ),
  connection(
    "aws_lambda_function.producer",
    "aws_sqs_queue.jobs",
    "event",
    "Publica mensagem",
  ),
  connection(
    "aws_sqs_queue.jobs",
    "aws_lambda_function.consumer",
    "event",
    "Entrega mensagens do lote",
  ),
  connection(
    "aws_lambda_function.consumer",
    "aws_db_instance.postgres",
    "data",
    "Grava dados PostgreSQL",
  ),
  connection(
    "aws_route53_record.frontend",
    "aws_cloudfront_distribution.frontend",
    "dns",
    "Alias DNS",
  ),
  connection(
    "aws_acm_certificate.frontend",
    "aws_cloudfront_distribution.frontend",
    "security",
    "Certificado TLS",
  ),
  connection(
    "aws_lambda_function.consumer",
    "aws_cloudwatch_log_group.consumer",
    "observability",
    "Logs da execução",
  ),
  ...Array.from({ length: 4 }, (_, index) =>
    connection(
      "aws_sqs_queue.jobs",
      `aws_lambda_function.replicas[${index}]`,
      "event",
      "Executa réplica",
    ),
  ),
];
const architecture = { provider: "aws", resources, connections };
const profile = {
  productType: "Aplicação web",
  stack: ["React", "Lambda"],
  estimatedUsers: 100,
  monthlyBudget: 100,
  requirements: ["Fila assíncrona"],
  summary: "SPA estática e API com producer e consumer separados.",
  assumptions: ["Volume mensal é uma premissa para o custo."],
};
const unpriced = {
  ...profile,
  ...architecture,
  pricingStatus: "UNESTIMATED",
  services: [
    { slug: "aws-lambda", quantity: 6, justification: "Funções e réplicas." },
  ],
};
const priced = {
  ...profile,
  ...architecture,
  items: [
    {
      priceId: "11111111-1111-4111-8111-111111111111",
      quantity: 400,
      justification:
        "Unidades mensais de faturamento, não quantidade de funções.",
    },
  ],
};
const ruleMessages = {
  unknown_connection_endpoint:
    "connections deve apontar para users ou type.name de um recurso declarado; integrações externas ficam nas premissas.",
  connection_instance_required:
    "Para recurso com quantity maior que 1, identifique a instância com type.name[indice], começando em 0.",
  connection_instance_out_of_range:
    "O índice da conexão deve ser menor que quantity do recurso declarado.",
};

test("should preserve known execution, DNS, TLS and monitoring connections with individual replicas", () => {
  // Arrange
  const target = dynamicArchitectureSchema;

  // Act
  const actual = target.parse(architecture);

  // Assert
  assert.deepEqual(actual, architecture);
});

test("should preserve optional architecture metadata in priced and unpriced plans", () => {
  // Arrange / Act
  const quoted = planSchema.parse(priced);
  const withoutQuote = unpricedPlanSchema.parse(unpriced);

  // Assert
  assert.deepEqual(quoted, priced);
  assert.deepEqual(withoutQuote, unpriced);
  assert.equal(quoted.items[0].quantity, 400);
  assert.equal(
    quoted.resources.find((item) => item.name === "replicas").quantity,
    4,
  );
});

test("should accept old plans without connections and explicit unknown connections", () => {
  // Arrange
  const target = dynamicArchitectureSchema;
  const legacy = { provider: "aws", resources };
  const pricedLegacy = { ...profile, items: priced.items };
  const unpricedLegacy = {
    ...profile,
    pricingStatus: "UNESTIMATED",
    provider: "aws",
    services: [
      { slug: "amazon-ec2", quantity: 1, justification: "Aplicação." },
    ],
  };

  // Act / Assert
  assert.deepEqual(target.parse(legacy), legacy);
  assert.deepEqual(target.parse({ ...legacy, connections: [] }), {
    ...legacy,
    connections: [],
  });
  assert.deepEqual(planSchema.parse(pricedLegacy), pricedLegacy);
  assert.deepEqual(unpricedPlanSchema.parse(unpricedLegacy), unpricedLegacy);
  assert.deepEqual(planSchema.parse({ ...pricedLegacy, connections: [] }), {
    ...pricedLegacy,
    connections: [],
  });
  assert.deepEqual(
    approvedArchitectureSchema.parse({
      provider: "aws",
      services: unpricedLegacy.services,
      connections: [],
    }),
    {
      provider: "aws",
      services: unpricedLegacy.services,
      connections: [],
    },
  );
});

test("should require an explicit connection list in new model proposals while keeping legacy plans readable", () => {
  // Arrange
  const { connections: _unpricedConnections, ...oldUnpriced } = unpriced;
  const { connections: _pricedConnections, ...oldPriced } = priced;

  // Act / Assert
  for (const [name, input] of [
    ["propor_plano", oldPriced],
    ["propor_arquitetura_sem_custo", oldUnpriced],
  ]) {
    const target = toolSchemas[name];
    assert.throws(
      () => parseToolInput(target, input),
      (error) => {
        assert.ok(error instanceof ToolInputError);
        assert.deepEqual(error.issues, [
          {
            field: "connections",
            rule: "invalid_type",
            message:
              "Informe connections com todos os fluxos conhecidos da aplicação. Use [] somente quando o fluxo for desconhecido; não omita o campo.",
          },
        ]);
        return true;
      },
    );
    assert.deepEqual(
      target.parse({ ...input, connections: [] }).connections,
      [],
    );
    assert.ok(
      toolDefinitions
        .find((definition) => definition.function.name === name)
        .function.parameters.required.includes("connections"),
    );
  }
  assert.deepEqual(unpricedPlanSchema.parse(oldUnpriced), oldUnpriced);
  assert.deepEqual(planSchema.parse(oldPriced), oldPriced);
});

test("should permit runtime cycles while keeping Terraform creation dependencies acyclic", () => {
  // Arrange
  const target = dynamicArchitectureSchema;
  const input = {
    ...architecture,
    connections: [
      connection("aws_lambda_function.producer", "aws_sqs_queue.jobs", "event"),
      connection("aws_sqs_queue.jobs", "aws_lambda_function.producer", "event"),
    ],
  };

  // Act / Assert
  assert.deepEqual(target.parse(input), input);
});

for (const [name, broken, field, rule] of [
  [
    "unknown endpoint",
    connection("users", "aws_s3_bucket.missing"),
    "to",
    "unknown_connection_endpoint",
  ],
  [
    "unspecified replica",
    connection("users", "aws_lambda_function.replicas"),
    "to",
    "connection_instance_required",
  ],
  [
    "replica index equal to quantity",
    connection("users", "aws_lambda_function.replicas[4]"),
    "to",
    "connection_instance_out_of_range",
  ],
  [
    "single instance index out of bounds",
    connection("aws_s3_bucket.frontend[1]", "users"),
    "from",
    "connection_instance_out_of_range",
  ],
]) {
  test(`should reject ${name} with actionable sanitized feedback`, () => {
    // Arrange
    const target = toolSchemas.propor_arquitetura_sem_custo;

    // Act / Assert
    assert.throws(
      () => parseToolInput(target, { ...unpriced, connections: [broken] }),
      (error) => {
        assert.ok(error instanceof ToolInputError);
        assert.deepEqual(error.issues, [
          {
            field: `connections.0.${field}`,
            rule,
            message: ruleMessages[rule],
          },
        ]);
        assert.equal(
          error.message,
          "A proposta enviada pela IA contém campos inválidos.",
        );
        assert.equal(error.getStatus(), 400);
        assert.equal(
          JSON.stringify(error.issues).includes(broken[field]),
          false,
        );
        return true;
      },
    );
  });
}

for (const kind of [
  "request",
  "event",
  "data",
  "dns",
  "security",
  "observability",
]) {
  test(`should require a selected instance for ${kind} connections to replicated resources`, () => {
    // Arrange
    const target = dynamicArchitectureSchema;
    const input = {
      ...architecture,
      connections: [connection("aws_lambda_function.replicas", "users", kind)],
    };

    // Act
    const actual = target.safeParse(input);

    // Assert
    assert.equal(actual.success, false);
    assert.equal(
      actual.error.issues[0].params.rule,
      "connection_instance_required",
    );
  });
}

for (const [name, edges, rule] of [
  [
    "same resource",
    [connection("aws_s3_bucket.frontend", "aws_s3_bucket.frontend")],
    "self_connection",
  ],
  [
    "same resource with index alias",
    [connection("aws_s3_bucket.frontend", "aws_s3_bucket.frontend[0]")],
    "self_connection",
  ],
  ["same user node", [connection("users", "users")], "self_connection"],
  [
    "same replica",
    [
      connection(
        "aws_lambda_function.replicas[3]",
        "aws_lambda_function.replicas[3]",
      ),
    ],
    "self_connection",
  ],
  [
    "duplicate edge with different label",
    [
      connection("users", "aws_s3_bucket.frontend"),
      connection("users", "aws_s3_bucket.frontend", "request", "Outra label"),
    ],
    "duplicate_connections",
  ],
  [
    "duplicate edge with index alias",
    [
      connection("users", "aws_s3_bucket.frontend"),
      connection("users", "aws_s3_bucket.frontend[0]"),
    ],
    "duplicate_connections",
  ],
]) {
  test(`should reject ${name} in runtime connections`, () => {
    // Arrange
    const target = dynamicArchitectureSchema;

    // Act
    const actual = target.safeParse({ ...architecture, connections: edges });

    // Assert
    assert.equal(actual.success, false);
    assert.equal(actual.error.issues[0].params.rule, rule);
  });
}

test("should allow different connection kinds between the same endpoints and links between distinct replicas", () => {
  // Arrange
  const target = dynamicArchitectureSchema;
  const input = {
    ...architecture,
    connections: [
      connection("users", "aws_s3_bucket.frontend", "request"),
      connection("users", "aws_s3_bucket.frontend", "data"),
      connection(
        "aws_lambda_function.replicas[0]",
        "aws_lambda_function.replicas[1]",
      ),
    ],
  };

  // Act / Assert
  assert.deepEqual(target.parse(input), input);
});

for (const [name, edge] of [
  ["users index", connection("users[0]", "aws_s3_bucket.frontend")],
  [
    "leading zero index",
    connection("users", "aws_lambda_function.replicas[01]"),
  ],
  ["negative index", connection("users", "aws_lambda_function.replicas[-1]")],
  ["foreign provider", connection("users", "google_storage_bucket.frontend")],
  [
    "unknown connection kind",
    connection("users", "aws_s3_bucket.frontend", "dependsOn"),
  ],
  ["empty label", connection("users", "aws_s3_bucket.frontend", "request", "")],
  [
    "whitespace label",
    connection("users", "aws_s3_bucket.frontend", "request", " "),
  ],
  [
    "oversized label",
    connection("users", "aws_s3_bucket.frontend", "request", "x".repeat(101)),
  ],
  [
    "undeclared field",
    {
      ...connection("users", "aws_s3_bucket.frontend"),
      secret: "not permitted",
    },
  ],
]) {
  test(`should reject ${name} in connection format`, () => {
    // Arrange
    const target = dynamicArchitectureSchema;

    // Act / Assert
    assert.equal(
      target.safeParse({ ...architecture, connections: [edge] }).success,
      false,
    );
  });
}

test("should trim labels and accept the maximum label length", () => {
  // Arrange
  const target = dynamicArchitectureSchema;
  const input = {
    ...architecture,
    connections: [
      connection(
        "users",
        "aws_s3_bucket.frontend",
        "data",
        ` ${"x".repeat(100)} `,
      ),
    ],
  };

  // Act
  const actual = target.parse(input);

  // Assert
  assert.deepEqual(actual.connections, [
    connection("users", "aws_s3_bucket.frontend", "data", "x".repeat(100)),
  ]);
});

test("should accept 200 unique connections and reject 201 before graph validation", () => {
  // Arrange
  const target = dynamicArchitectureSchema;
  const kinds = [
    "request",
    "event",
    "data",
    "dns",
    "security",
    "observability",
  ];
  const manyResources = Array.from({ length: 4 }, (_, index) =>
    resource("aws_lambda_function", `pool_${index}`, 20),
  );
  const manyEdges = Array.from({ length: 201 }, (_, index) =>
    connection(
      "users",
      `aws_lambda_function.pool_${Math.floor(index / 120)}[${Math.floor(index / 6) % 20}]`,
      kinds[index % 6],
    ),
  );

  // Act / Assert
  assert.deepEqual(
    target.parse({
      provider: "aws",
      resources: manyResources,
      connections: manyEdges.slice(0, 200),
    }).connections,
    manyEdges.slice(0, 200),
  );
  const invalid = target.safeParse({
    provider: "aws",
    resources: manyResources,
    connections: manyEdges,
  });
  assert.equal(invalid.success, false);
  assert.equal(invalid.error.issues[0].code, "too_big");
  assert.deepEqual(invalid.error.issues[0].path, ["connections"]);
});

test("should reject runtime links in priced plans without declared resources", () => {
  // Arrange
  const target = planSchema;
  const input = {
    ...profile,
    items: priced.items,
    connections: [connections[0]],
  };

  // Act
  const actual = target.safeParse(input);

  // Assert
  assert.equal(actual.success, false);
  assert.equal(
    actual.error.issues[0].params.rule,
    "unknown_connection_endpoint",
  );
});

test("should preserve connections when the agent proposes unpriced architecture without querying costs", async (t) => {
  // Arrange
  const mockReader = {
    project: t.mock.fn(async () => ({ id: "project" })),
    prices: t.mock.fn(),
  };
  const mockProjects = {
    assertOwned: t.mock.fn(async () => ({ id: "project" })),
  };
  const mockRepository = {
    readContext: t.mock.fn((work) => work(mockReader)),
  };
  const target = new AgentTools(mockRepository, mockProjects, {});

  // Act
  const actual = await target.execute(
    "propor_arquitetura_sem_custo",
    unpriced,
    "owner",
    "project",
    new AbortController().signal,
  );

  // Assert
  assert.deepEqual(actual, {
    plan: unpriced,
    quote: null,
    requiresConfirmation: true,
  });
  assert.equal(mockProjects.assertOwned.mock.callCount(), 1);
  assert.deepEqual(mockProjects.assertOwned.mock.calls[0].arguments, [
    "owner",
    "project",
  ]);
  assert.equal(mockRepository.readContext.mock.callCount(), 0);
  assert.equal(mockReader.project.mock.callCount(), 0);
  assert.equal(mockReader.prices.mock.callCount(), 0);
});

test("should preserve quoted architecture metadata while costing only catalogue billing units", async (t) => {
  // Arrange
  const mockUnitPrice = {
    isNegative: () => false,
    isFinite: () => true,
    toString: () => "0.1",
    mul: t.mock.fn((quantity) => ({
      toDecimalPlaces: () => ({
        toFixed: (digits) => (quantity / 10).toFixed(digits),
      }),
    })),
  };
  const mockReader = {
    project: t.mock.fn(async () => ({ id: "project" })),
    prices: t.mock.fn(async () => [
      {
        id: priced.items[0].priceId,
        cloudServiceId: "service",
        currency: "USD",
        region: "us-east-1",
        billingUnit: "gb-mes",
        unitPrice: mockUnitPrice,
        validFrom: new Date("2020-01-01"),
        validTo: null,
        collectedAt: new Date("2026-09-01"),
        sourceUrl: "https://example.com/prices",
        cloudService: {
          name: "Test service",
          active: true,
          provider: { name: "AWS", active: true },
        },
      },
    ]),
  };
  const target = new AgentTools(
    { readContext: (work) => work(mockReader) },
    {},
    {},
  );

  // Act
  const actual = await target.execute(
    "propor_plano",
    priced,
    "owner",
    "project",
    new AbortController().signal,
  );

  // Assert
  assert.deepEqual(actual.plan, priced);
  assert.equal(actual.requiresConfirmation, true);
  assert.equal(actual.quote.monthlyCost, "40.0000");
  assert.equal(actual.quote.items[0].quantity, 400);
  assert.equal(actual.quote.items[0].billingUnit, "gb-mes");
  assert.equal(mockReader.prices.mock.callCount(), 1);
  assert.equal(mockUnitPrice.mul.mock.callCount(), 1);
  assert.deepEqual(mockUnitPrice.mul.mock.calls[0].arguments, [400]);
  assert.deepEqual(mockReader.prices.mock.calls[0].arguments, [
    [priced.items[0].priceId],
  ]);
});

for (const [name, plan, hasQuote] of [
  ["unpriced", unpriced, false],
  ["priced", priced, true],
]) {
  test(`should persist the ${name} connections together with the approved resources`, async (t) => {
    // Arrange
    const mockClient = {
      recommendation: {
        create: t.mock.fn(),
        update: t.mock.fn(async () => ({ id: "rec" })),
      },
    };
    const target = new RecommendationsRepository({});
    const quote = {
      currency: "USD",
      monthlyCost: "25.00",
      items: [
        {
          cloudServiceId: "service",
          priceId: priced.items[0].priceId,
          quantity: 400,
          justification: priced.items[0].justification,
          monthlyCost: "25.00",
          region: "us-east-1",
          billingUnit: "request",
        },
      ],
    };

    // Act
    const actual = hasQuote
      ? await target.createConfirmed(
          "profile",
          "rec",
          "draft",
          plan,
          quote,
          "test",
          mockClient,
        )
      : await target.createConfirmedUnpriced(
          "profile",
          "rec",
          "draft",
          plan,
          "test",
          mockClient,
        );

    // Assert
    assert.deepEqual(actual, { id: "rec" });
    assert.equal(mockClient.recommendation.create.mock.callCount(), 1);
    assert.equal(mockClient.recommendation.update.mock.callCount(), 1);
    const alternative =
      mockClient.recommendation.create.mock.calls[0].arguments[0].data
        .alternatives.create;
    assert.deepEqual(alternative.architectureSpec, {
      ...architecture,
      ...(!hasQuote ? { services: unpriced.services } : {}),
    });
    assert.equal(alternative.estimatedMonthlyCost, hasQuote ? "25.00" : null);
    assert.deepEqual(
      alternative.items?.create,
      hasQuote
        ? [
            {
              cloudServiceId: "service",
              appliedPriceId: priced.items[0].priceId,
              quantity: 400,
              justification: priced.items[0].justification,
              estimatedMonthlyCost: "25.00",
              configuration: {
                region: "us-east-1",
                billingUnit: "request",
                source: "agent-confirmed",
              },
            },
          ]
        : undefined,
    );
  });
}

test("should keep unknown connections explicit and default optional quoted provider when persisting AWS resources", async (t) => {
  // Arrange
  const mockClient = {
    recommendation: { create: t.mock.fn(), update: t.mock.fn() },
  };
  const target = new RecommendationsRepository({});
  const plan = { ...priced, provider: undefined, connections: [] };

  // Act
  await target.createConfirmed(
    "profile",
    "rec",
    "draft",
    plan,
    { currency: "USD", monthlyCost: "0", items: [] },
    "test",
    mockClient,
  );

  // Assert
  assert.deepEqual(
    mockClient.recommendation.create.mock.calls[0].arguments[0].data
      .alternatives.create.architectureSpec,
    {
      provider: "aws",
      resources,
      connections: [],
    },
  );
});

test("should pass stored connections into the Terraform job without leaking summary fields into the strict schema", async (t) => {
  // Arrange
  const mockRepository = {
    alternative: t.mock.fn(async () => ({
      id: "alternative",
      architectureSpec: { ...architecture, services: unpriced.services },
      description: profile.summary,
      recommendation: { assumptions: profile.assumptions },
      items: [],
    })),
    enqueue: t.mock.fn(async () => ({ id: "generation" })),
    get: t.mock.fn(async () => ({
      id: "generation",
      status: "PENDENTE",
      stage: "QUEUED",
    })),
  };
  const mockSources = {
    latest: t.mock.fn(async () => ({
      id: "snapshot",
      commitSha: "a".repeat(40),
      gitRef: "main",
      repositoryConnectionId: "connection",
      inspectionReport: { repository: "owner/repo" },
    })),
  };
  const mockGitHub = {
    connectedProject: t.mock.fn(async () => ({
      id: "connection",
      fullName: "owner/repo",
    })),
  };
  const mockConfig = { requireKey: t.mock.fn() };
  const target = new TerraformService(
    mockRepository,
    mockSources,
    mockGitHub,
    {},
    {},
    mockConfig,
  );

  // Act
  await target.prepare("owner", "project", "recommendation");

  // Assert
  assert.equal(mockConfig.requireKey.mock.callCount(), 1);
  assert.equal(mockRepository.enqueue.mock.callCount(), 1);
  assert.deepEqual(mockRepository.enqueue.mock.calls[0].arguments, [
    "owner",
    "project",
    {
      alternativeId: "alternative",
      snapshotId: "snapshot",
      jobInput: {
        ownerId: "owner",
        projectId: "project",
        connectionId: "connection",
        repository: "owner/repo",
        branch: "main",
        commitSha: "a".repeat(40),
        architecture,
        summary: profile.summary,
        assumptions: profile.assumptions,
      },
    },
  ]);
  assert.deepEqual(mockRepository.get.mock.calls[0].arguments, [
    "owner",
    "project",
    "generation",
  ]);
});

test("should preserve runtime connections in the Terraform model context and validation input", async (t) => {
  // Arrange
  const files = [
    {
      path: "infra/terraform/variables.tf",
      content: 'variable "aws_region" { type = string }',
    },
  ];
  const mockProvider = {
    complete: t.mock.fn(async () => ({
      message: { role: "assistant", content: JSON.stringify({ files }) },
      usage: { prompt_tokens: 2, completion_tokens: 3 },
    })),
  };
  const mockRuntime = {
    schemas: t.mock.fn(async () => ({})),
    validate: t.mock.fn(async () => ({ files, validation: { valid: true } })),
  };
  const mockValidator = {
    workspace: t.mock.fn(async (_signal, work) => work(mockRuntime)),
  };
  const mockProgress = t.mock.fn(async () => {});
  const target = new TerraformGenerator(mockProvider, mockValidator);
  const signal = new AbortController().signal;

  // Act
  const actual = await target.generate(
    {
      architecture,
      summary: profile.summary,
      assumptions: profile.assumptions,
      commitSha: "a".repeat(40),
      report: {},
      files: [],
    },
    signal,
    mockProgress,
  );

  // Assert
  assert.equal(mockProvider.complete.mock.callCount(), 1);
  const messages = mockProvider.complete.mock.calls[0].arguments[0];
  assert.deepEqual(JSON.parse(messages[1].content).architecture, architecture);
  assert.equal(mockRuntime.validate.mock.callCount(), 1);
  assert.deepEqual(mockRuntime.validate.mock.calls[0].arguments, [
    files,
    architecture,
  ]);
  assert.equal(actual.validation.modelUsageTokens, 5);
  assert.equal(actual.validation.attempts, 1);
});
