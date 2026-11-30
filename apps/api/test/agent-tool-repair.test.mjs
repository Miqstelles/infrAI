import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import { ForbiddenException } from "@nestjs/common";
import { AgentConfig } from "../dist/agent/agent.config.js";
import { AgentTools } from "../dist/agent/agent.tools.js";
import { AgentRunner } from "../dist/agent/agent.runner.js";
import { normalizeProposalInput } from "../dist/agent/proposal-input-normalization.js";
import {
  toolDefinitions,
  toolSchemas,
  unpricedPlanSchema,
  parseInput,
} from "../dist/agent/agent.contracts.js";
import {
  parseToolInput,
  ToolInputError,
} from "../dist/agent/tool-validation.js";

const name = "propor_arquitetura_sem_custo";
const plan = {
  connections: [],
  productType: "Aplicação web",
  stack: ["Next.js"],
  estimatedUsers: 10,
  monthlyBudget: 20,
  requirements: ["Pico de 10 usuários simultâneos; média de 3."],
  summary: "Hospedagem AWS com banco existente externo.",
  assumptions: ["Banco já hospedado; não criar outro banco."],
  pricingStatus: "UNESTIMATED",
  provider: "aws",
  services: [
    { slug: "amazon-ec2", quantity: 1, justification: "Aplicação web." },
  ],
  resources: [
    {
      type: "aws_instance",
      name: "web",
      quantity: 1,
      purpose: "Aplicação web.",
      dependsOn: [],
    },
  ],
};
const call = (id, args, tool = name) => ({
  id,
  type: "function",
  function: {
    name: tool,
    arguments: typeof args === "string" ? args : JSON.stringify(args),
  },
});
const response = (calls, content = null) => ({
  message: {
    role: "assistant",
    content,
    ...(calls ? { tool_calls: calls } : {}),
  },
  usage: { prompt_tokens: 10, completion_tokens: 10 },
});
function fixture(t, responses, overrides = {}, readerOverrides = {}) {
  const reader = {
    project: t.mock.fn(async () => ({ id: "project" })),
    catalog: t.mock.fn(async () => []),
    ...readerOverrides,
  };
  const tools = new AgentTools(
    { readContext: (work) => work(reader) },
    { assertOwned: (ownerId, projectId) => reader.project(ownerId, projectId) },
    {},
  );
  const mockExecute = t.mock.method(tools, "execute");
  const snapshots = [];
  const mockProvider = {
    complete: t.mock.fn(async (messages, _signal, availableTools) => {
      snapshots.push(structuredClone({ messages, availableTools }));
      assert.ok(responses.length, "Unexpected model call");
      return responses.shift();
    }),
  };
  const config = new AgentConfig(
    new ConfigService({ AGENT_ENABLED: "true", GLM_API_KEY: "test-only" }),
  );
  const target = new AgentRunner(mockProvider, tools, {
    ...config,
    ...overrides,
  });
  return { target, mockProvider, mockExecute, reader, snapshots };
}
const run = (target, signal = new AbortController().signal) =>
  target.run(
    "owner",
    "project",
    [],
    "Banco já hospedado. Máximo 10 simultâneos, média 3. Proponha AWS.",
    signal,
  );

for (const [label, broken, field, rule] of [
  [
    "missing resources",
    { ...plan, resources: undefined },
    "resources",
    "invalid_type",
  ],
  ["wrong provider", { ...plan, provider: "gcp" }, "provider", "invalid_value"],
  [
    "wrong quantity",
    { ...plan, resources: [{ ...plan.resources[0], quantity: "1" }] },
    "resources.0.quantity",
    "invalid_type",
  ],
  [
    "external dependency",
    {
      ...plan,
      resources: [
        { ...plan.resources[0], dependsOn: ["aws_db_instance.existing"] },
      ],
    },
    "resources.0.dependsOn.0",
    "unknown_dependency",
  ],
  [
    "cyclic dependency",
    {
      ...plan,
      resources: [{ ...plan.resources[0], dependsOn: ["aws_instance.web"] }],
    },
    "resources",
    "cyclic_dependencies",
  ],
  [
    "duplicate resources",
    { ...plan, resources: [...plan.resources, ...plan.resources] },
    "resources",
    "duplicate_resources",
  ],
])
  test(`should repair ${label} using the real tool schema`, async (t) => {
    // Arrange
    const { target, mockProvider, snapshots } = fixture(t, [
      response([call("bad", broken)]),
      response([call("fixed", plan)]),
      response(undefined, "Revise a arquitetura antes de confirmar."),
    ]);
    // Act
    const result = await run(target);
    // Assert
    assert.equal(result.stopReason, "final_answer");
    assert.deepEqual(result.draft, {
      plan,
      quote: null,
      requiresConfirmation: true,
    });
    assert.deepEqual(result.calls[0].arguments, { rejected: true });
    assert.equal(result.calls[0].result.error, "TOOL_INPUT_INVALID");
    assert.equal(result.calls[0].result.issues[0].field, field);
    assert.equal(result.calls[0].result.issues[0].rule, rule);
    const feedback = snapshots[1].messages.find(
      (m) => m.tool_call_id === "bad",
    );
    assert.deepEqual(JSON.parse(feedback.content), result.calls[0].result);
    assert.equal(mockProvider.complete.mock.callCount(), 3);
    assert.deepEqual(snapshots[2].availableTools, []);
    assert.equal(result.inputTokens, 30);
  });

test("should repair malformed JSON without persisting its contents", async (t) => {
  // Arrange
  const { target, mockExecute } = fixture(t, [
    response([call("bad", '{"secret":"PRIVATE_SENTINEL",')]),
    response([call("fixed", plan)]),
    response(undefined, "Revise a proposta."),
  ]);
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "final_answer");
  assert.equal(result.calls[0].result.issues[0].rule, "invalid_json");
  assert.equal(mockExecute.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_SENTINEL/);
});

test("should allow repeated corrections until the proposal is valid", async (t) => {
  // Arrange
  const bad = { ...plan, provider: "gcp" };
  const { target, mockProvider } = fixture(t, [
    ...Array.from({ length: 12 }, (_, i) => response([call(String(i), bad)])),
    response([call("fixed", plan)]),
    response(undefined, "Revise a proposta."),
  ]);
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "final_answer");
  assert.deepEqual(result.draft.plan, plan);
  assert.equal(mockProvider.complete.mock.callCount(), 14);
  assert.equal(result.calls.length, 13);
  assert.equal(result.calls[11].result.retryable, true);
  assert.doesNotMatch(result.answer, /pergunta menor/);
});

test("should respond to every call in a recoverable batch before retrying", async (t) => {
  // Arrange
  const { target, snapshots } = fixture(t, [
    response([
      call("bad", { ...plan, provider: "gcp" }),
      call("catalog", {}, "buscar_catalogo"),
    ]),
    response([call("fixed", plan)]),
    response(undefined, "Revise."),
  ]);
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "final_answer");
  assert.deepEqual(
    snapshots[1].messages
      .filter((m) => m.role === "tool")
      .map((m) => m.tool_call_id),
    ["bad", "catalog"],
  );
});

test("should not claim a proposal succeeded if the model gives up repairing", async (t) => {
  // Arrange
  const { target } = fixture(t, [
    response([call("bad", { ...plan, resources: undefined })]),
    response(undefined, "Sua proposta está aprovada!"),
  ]);
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "TOOL_INPUT_INVALID");
  assert.equal(result.draft, undefined);
  assert.match(result.answer, /resources/);
  assert.doesNotMatch(result.answer, /está aprovada/);
});

test("should keep a rejected context tool available and accept its correction without requiring a proposal", async (t) => {
  // Arrange
  const { target, snapshots, reader } = fixture(t, [
    response([call("bad", { extra: true }, "consultar_projeto")]),
    response([call("fixed", {}, "consultar_projeto")]),
    response(undefined, "Você quer manter o banco existente?"),
  ]);
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "final_answer");
  assert.equal(result.answer, "Você quer manter o banco existente?");
  assert.equal(result.draft, undefined);
  assert.equal(
    snapshots[1].availableTools.some(
      (tool) => tool.function.name === "consultar_projeto",
    ),
    true,
  );
  assert.equal(
    snapshots[2].availableTools.some(
      (tool) => tool.function.name === "consultar_projeto",
    ),
    true,
  );
  assert.equal(reader.project.mock.callCount(), 2);
});

test("should keep cancellation terminal rather than retrying input errors", async (t) => {
  // Arrange
  const controller = new AbortController();
  const { target, mockProvider } = fixture(
    t,
    [response([call("proposal", plan)])],
    {},
    {
      project: async () => {
        controller.abort();
        throw ToolInputError.invalidJson();
      },
    },
  );
  // Act
  const result = await run(target, controller.signal);
  // Assert
  assert.equal(result.stopReason, "cancelled");
  assert.equal(result.draft, undefined);
  assert.equal(mockProvider.complete.mock.callCount(), 1);
});

for (const [label, error, code] of [
  [
    "authorization",
    new ForbiddenException("PRIVATE_SENTINEL"),
    "TOOL_REJECTED",
  ],
  ["database", new Error("postgresql://PRIVATE_SENTINEL"), "TOOL_UNAVAILABLE"],
])
  test(`should not retry ${label} failures as model input errors`, async (t) => {
    // Arrange
    const { target, mockProvider } = fixture(
      t,
      [response([call("proposal", plan)])],
      {},
      {
        project: async () => {
          throw error;
        },
      },
    );
    // Act
    const result = await run(target);
    // Assert
    assert.equal(result.stopReason, code);
    assert.equal(result.draft, undefined);
    assert.equal(mockProvider.complete.mock.callCount(), 1);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_SENTINEL/);
  });

test("should keep unknown tools blocked without model repair", async (t) => {
  // Arrange
  const { target, mockProvider } = fixture(t, [
    response([call("bad", {}, "run_sql")]),
  ]);
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "TOOL_REJECTED");
  assert.equal(mockProvider.complete.mock.callCount(), 1);
  assert.equal(result.draft, undefined);
});

test("should ignore the removed tool limit while repairing input", async (t) => {
  // Arrange
  const { target, mockExecute, snapshots } = fixture(
    t,
    [
      response([call("bad", { ...plan, provider: "gcp" })]),
      response([call("fixed", plan)]),
      response(undefined, "Revise a proposta."),
    ],
    { maxTools: 1 },
  );
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "final_answer");
  assert.deepEqual(result.draft.plan, plan);
  assert.equal(mockExecute.mock.callCount(), 2);
  assert.equal(
    snapshots[1].availableTools.some((tool) => tool.function.name === name),
    true,
  );
});

test("should bound diagnostics and exclude unknown keys and raw values", () => {
  // Arrange
  const bad = {
    ...plan,
    PRIVATE_SENTINEL: "postgresql://secret",
    resources: Array.from({ length: 30 }, () => ({
      ...plan.resources[0],
      quantity: "PRIVATE_SENTINEL",
    })),
  };
  // Act / Assert
  assert.throws(
    () => parseToolInput(toolSchemas[name], bad),
    (error) => {
      assert.ok(error instanceof ToolInputError);
      assert.equal(error.issues.length, 12);
      assert.doesNotMatch(
        JSON.stringify(error.getResponse()),
        /PRIVATE_SENTINEL|postgresql/,
      );
      return true;
    },
  );
});

test("should preserve legacy draft reading but require resources for new tool proposals", () => {
  // Arrange
  const { resources, ...legacy } = plan;
  // Act / Assert
  assert.deepEqual(parseInput(unpricedPlanSchema, legacy), legacy);
  assert.throws(() => parseToolInput(toolSchemas[name], legacy), {
    code: "TOOL_INPUT_INVALID",
  });
});

test("should accept S3 versioning and reject the nonexistent CloudFront distribution policy in a new proposal", () => {
  // Arrange
  const bucketVersioning = {
    ...plan.resources[0],
    type: "aws_s3_bucket_versioning",
    name: "site_versioning",
    purpose: "Habilitar versionamento do bucket do site.",
  };
  const supported = {
    ...plan,
    resources: [...plan.resources, bucketVersioning],
  };
  const unsupported = {
    ...supported,
    resources: [
      ...supported.resources,
      {
        ...plan.resources[0],
        type: "aws_cloudfront_distribution_policy",
        name: "site_oac_iam",
      },
    ],
  };

  // Act and assert
  assert.deepEqual(parseToolInput(toolSchemas[name], supported), supported);
  assert.deepEqual(parseInput(unpricedPlanSchema, unsupported), unsupported);
  assert.throws(
    () => parseToolInput(toolSchemas[name], unsupported),
    (error) => {
      assert.ok(error instanceof ToolInputError);
      assert.equal(error.issues[0].field, "resources.2.type");
      assert.equal(
        error.issues[0].rule,
        "unsupported_cloudfront_distribution_policy",
      );
      assert.match(error.issues[0].message, /aws_s3_bucket_policy/);
      return true;
    },
  );
});

test("should describe connection endpoints as strings with examples in both proposal tool schemas", () => {
  // Arrange / Act
  for (const toolName of ["propor_plano", "propor_arquitetura_sem_custo"]) {
    const definition = toolDefinitions.find(
      (tool) => tool.function.name === toolName,
    );
    const connection = definition.function.parameters.properties.connections;
    // Assert
    assert.equal(connection.items.properties.from.type, "string");
    assert.equal(connection.items.properties.target.type, "string");
    assert.match(
      connection.items.properties.target.description,
      /UMA string JSON/,
    );
    assert.match(
      connection.items.properties.target.description,
      /Nunca objeto, array ou null/,
    );
    assert.equal(typeof connection.examples[0][0].target, "string");
  }
});

test("should advertise optional defaulted tool inputs consistently with the parser", () => {
  // Arrange
  const definition = toolDefinitions.find(
    (tool) => tool.function.name === "buscar_codigo",
  );
  // Act
  const parsed = parseToolInput(toolSchemas.buscar_codigo, {
    inspectionId: "00000000-0000-4000-8000-000000000001",
    query: "api",
  });
  // Assert
  assert.equal(
    definition.function.parameters.required.includes("offset"),
    false,
  );
  assert.equal(parsed.offset, 0);
});

test("should normalize AWS casing, singleton endpoints and exact duplicates without paying for a repair call", async (t) => {
  // Arrange
  const connection = {
    from: ["users"],
    to: ["aws_instance.web"],
    kind: "request",
    label: "Acesso HTTPS",
  };
  const proposed = {
    ...plan,
    provider: "AWS",
    connections: [connection, { ...connection }],
  };
  const original = structuredClone(proposed);
  const { target, mockProvider, mockExecute } = fixture(t, [
    response([call("valid-after-normalization", proposed)]),
    response(undefined, "Revise a proposta."),
  ]);
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "final_answer");
  assert.equal(mockProvider.complete.mock.callCount(), 2);
  assert.equal(mockExecute.mock.callCount(), 1);
  assert.deepEqual(result.draft.plan.connections, [
    {
      from: "users",
      to: "aws_instance.web",
      kind: "request",
      label: "Acesso HTTPS",
    },
  ]);
  assert.equal(result.draft.plan.provider, "aws");
  assert.deepEqual(proposed, original);
  assert.equal(result.calls[0].result.requiresConfirmation, true);
});

test("should give precise safe repair feedback for array and object connection endpoints", () => {
  // Arrange
  const proposed = {
    ...plan,
    connections: [
      {
        from: "users",
        to: { secret: "PRIVATE_SENTINEL" },
        kind: "request",
        label: "Acesso",
      },
    ],
  };
  // Act / Assert
  assert.throws(
    () => parseToolInput(toolSchemas[name], proposed),
    (error) => {
      assert.equal(error.issues[0].field, "connections.0.to");
      assert.match(error.issues[0].message, /UMA string JSON/);
      assert.match(error.issues[0].message, /Nunca array, objeto ou null/);
      assert.doesNotMatch(JSON.stringify(error.issues), /PRIVATE_SENTINEL/);
      return true;
    },
  );
});

for (const [caseName, connections, rule] of [
  [
    "several destinations",
    [
      {
        from: "users",
        to: ["aws_instance.web", "aws_s3_bucket.unknown"],
        kind: "request",
        label: "Acesso",
      },
    ],
    "invalid_type",
  ],
  [
    "unknown singleton destination",
    [
      {
        from: "users",
        to: ["aws_s3_bucket.unknown"],
        kind: "request",
        label: "Acesso",
      },
    ],
    "unknown_connection_endpoint",
  ],
  [
    "different labels on the same flow",
    [
      {
        from: "users",
        to: "aws_instance.web",
        kind: "request",
        label: "Primeiro",
      },
      {
        from: "users",
        to: "aws_instance.web",
        kind: "request",
        label: "Segundo",
      },
    ],
    "duplicate_connections",
  ],
  [
    "unrecognized extra connection field",
    [
      {
        from: "users",
        to: "aws_instance.web",
        kind: "request",
        label: "Acesso",
        secret: "PRIVATE_SENTINEL",
      },
    ],
    "unrecognized_keys",
  ],
])
  test(`should preserve rejection of ${caseName} after representation normalization`, () => {
    // Arrange
    const proposed = { ...plan, connections };
    // Act
    const normalized = normalizeProposalInput(name, proposed);
    // Assert
    assert.throws(
      () => parseToolInput(toolSchemas[name], normalized.input),
      (error) => {
        assert.equal(error.code, "TOOL_INPUT_INVALID");
        assert.equal(error.issues[0].rule, rule);
        assert.doesNotMatch(JSON.stringify(error.issues), /PRIVATE_SENTINEL/);
        return true;
      },
    );
  });

test("should keep quantity and unsupported providers invalid without coercing domain decisions", () => {
  // Arrange
  const proposed = {
    ...plan,
    provider: "gcp",
    resources: [{ ...plan.resources[0], quantity: "1" }],
  };
  // Act
  const normalized = normalizeProposalInput(name, proposed);
  // Assert
  assert.equal(normalized.input.provider, "gcp");
  assert.equal(normalized.input.resources[0].quantity, "1");
  assert.throws(
    () => parseToolInput(toolSchemas[name], normalized.input),
    ToolInputError,
  );
  assert.strictEqual(
    normalizeProposalInput("buscar_catalogo", proposed).input,
    proposed,
  );
});

test("should accept explicit model target endpoints while keeping canonical stored to endpoints", async (t) => {
  // Arrange
  const wirePlan = {
    ...plan,
    connections: [
      {
        from: "users",
        target: "aws_instance.web",
        kind: "request",
        label: "Acesso HTTPS",
      },
    ],
  };
  const { target } = fixture(t, [
    response([call("wire", wirePlan)]),
    response(undefined, "Revise a proposta."),
  ]);
  // Act
  const result = await run(target);
  // Assert
  assert.deepEqual(result.draft.plan.connections, [
    {
      from: "users",
      to: "aws_instance.web",
      kind: "request",
      label: "Acesso HTTPS",
    },
  ]);
  assert.equal(
    Object.hasOwn(result.calls[0].arguments.connections[0], "target"),
    false,
  );
  assert.equal(result.calls[0].result.requiresConfirmation, true);
});

test("should reject ambiguous to and target aliases instead of overwriting the canonical destination", () => {
  // Arrange
  const proposed = {
    ...plan,
    connections: [
      {
        from: "users",
        to: "aws_instance.web",
        target: "aws_s3_bucket.other",
        kind: "request",
        label: "Acesso",
      },
    ],
  };
  // Act
  const normalized = normalizeProposalInput(name, proposed);
  // Assert
  assert.equal(normalized.input.connections[0].to, "aws_instance.web");
  assert.throws(
    () => parseToolInput(toolSchemas[name], normalized.input),
    ToolInputError,
  );
});

test("should point model repair feedback to its target field without storing rejected endpoints", async (t) => {
  // Arrange
  const broken = {
    ...plan,
    connections: [
      { from: "users", target: null, kind: "request", label: "Acesso" },
    ],
  };
  const { target, snapshots } = fixture(t, [
    response([call("bad-target", broken)]),
    response([call("fixed-target", plan)]),
    response(undefined, "Revise."),
  ]);
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.calls[0].result.issues[0].field, "connections.0.target");
  assert.equal(
    JSON.parse(
      snapshots[1].messages.find((m) => m.tool_call_id === "bad-target")
        .content,
    ).issues[0].field,
    "connections.0.target",
  );
  assert.deepEqual(result.calls[0].arguments, { rejected: true });
});

test("should expose literal constants as single-value enums for model compatibility", () => {
  // Arrange / Act
  const definition = toolDefinitions.find((t) => t.function.name === name);
  // Assert
  const priced = toolDefinitions.find(
    (t) => t.function.name === "propor_plano",
  );
  assert.deepEqual(priced.function.parameters.properties.provider.enum, [
    "aws",
  ]);
  assert.equal(
    Object.hasOwn(definition.function.parameters.properties, "provider"),
    false,
  );
  assert.equal(
    Object.hasOwn(definition.function.parameters.properties, "pricingStatus"),
    false,
  );
});

test("should normalize pricing status casing without accepting a different pricing decision", () => {
  // Arrange / Act
  const normalized = normalizeProposalInput(name, {
    ...plan,
    pricingStatus: "unestimated",
  });
  const unsupported = normalizeProposalInput(name, {
    ...plan,
    pricingStatus: "ESTIMATED",
  });
  // Assert
  assert.equal(
    parseToolInput(toolSchemas[name], normalized.input).pricingStatus,
    "UNESTIMATED",
  );
  assert.throws(
    () => parseToolInput(toolSchemas[name], unsupported.input),
    ToolInputError,
  );
});

test("should supply only constants fixed by the unpriced tool while preserving conflicting explicit decisions", () => {
  // Arrange
  const { provider, pricingStatus, ...wire } = plan;
  // Act
  const normalized = normalizeProposalInput(name, wire);
  // Assert
  assert.equal(
    parseToolInput(toolSchemas[name], normalized.input).provider,
    "aws",
  );
  assert.equal(
    parseToolInput(toolSchemas[name], normalized.input).pricingStatus,
    "UNESTIMATED",
  );
  assert.throws(
    () =>
      parseToolInput(
        toolSchemas[name],
        normalizeProposalInput(name, { ...wire, provider: "gcp" }).input,
      ),
    ToolInputError,
  );
  assert.throws(
    () =>
      parseToolInput(
        toolSchemas[name],
        normalizeProposalInput(name, { ...wire, pricingStatus: null }).input,
      ),
    ToolInputError,
  );
});

test("should canonicalize unique dependency identities and full instance sets without adding relationships", () => {
  // Arrange
  const resources = [
    { ...plan.resources[0], type: "aws_subnet", name: "private", quantity: 2 },
    { ...plan.resources[0], type: "aws_iam_role", name: "app", quantity: 1 },
    {
      ...plan.resources[0],
      dependsOn: [
        "aws_subnet.private[0]",
        "aws_subnet.private[1]",
        "aws_iam_role",
      ],
    },
  ];
  const proposed = { ...plan, resources };
  const original = structuredClone(proposed);
  // Act
  const normalized = normalizeProposalInput(name, proposed);
  // Assert
  assert.deepEqual(normalized.input.resources[2].dependsOn, [
    "aws_subnet.private",
    "aws_iam_role.app",
  ]);
  assert.deepEqual(proposed, original);
  assert.equal(
    parseToolInput(toolSchemas[name], normalized.input).resources.length,
    3,
  );
});

for (const [label, deps] of [
  ["partial instance set", ["aws_subnet.private[0]"]],
  [
    "out-of-range instance",
    ["aws_subnet.private[0]", "aws_subnet.private[1]", "aws_subnet.private[2]"],
  ],
  ["ambiguous resource type", ["aws_subnet"]],
]) {
  test(`should reject ${label} without widening dependency decisions`, () => {
    // Arrange
    const proposed = {
      ...plan,
      resources: [
        {
          ...plan.resources[0],
          type: "aws_subnet",
          name: "private",
          quantity: 2,
        },
        { ...plan.resources[0], dependsOn: deps },
      ],
    };
    // Act
    const normalized = normalizeProposalInput(name, proposed);
    // Assert
    assert.deepEqual(normalized.input.resources[1].dependsOn, deps);
    assert.throws(
      () => parseToolInput(toolSchemas[name], normalized.input),
      ToolInputError,
    );
  });
}

test("should leave malformed resource identities to schema validation instead of crashing normalization", () => {
  // Arrange
  const proposed = {
    ...plan,
    resources: [
      { ...plan.resources[0], type: { toString: "PRIVATE_SENTINEL" } },
    ],
  };
  // Act
  const normalized = normalizeProposalInput(name, proposed);
  // Assert
  assert.throws(
    () => parseToolInput(toolSchemas[name], normalized.input),
    ToolInputError,
  );
});

test("should repair only connections while retaining and revalidating the original proposal", async (t) => {
  // Arrange
  const broken = {
    ...plan,
    connections: [
      {
        from: "users",
        target: ["aws_instance.web", "aws_instance.other"],
        kind: "request",
        label: "Acesso",
      },
    ],
  };
  const patch = {
    connections: [
      {
        from: "users",
        target: "aws_instance.web",
        kind: "request",
        label: "Acesso",
      },
    ],
  };
  const { target, snapshots } = fixture(t, [
    response([call("bad-connections", broken)]),
    response([call("connection-patch", patch)]),
    response(undefined, "Revise a proposta."),
  ]);
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "final_answer");
  assert.equal(result.draft.plan.summary, plan.summary);
  assert.deepEqual(result.draft.plan.resources, plan.resources);
  assert.deepEqual(result.draft.plan.connections, [
    { from: "users", to: "aws_instance.web", kind: "request", label: "Acesso" },
  ]);
  assert.deepEqual(result.calls[0].result.repairFields, ["connections"]);
  assert.deepEqual(
    Object.keys(snapshots[1].availableTools[0].function.parameters.properties),
    ["connections"],
  );
  assert.equal(snapshots[1].availableTools.length, 1);
  assert.equal(result.calls[1].result.requiresConfirmation, true);
});

test("should reject a focused connection patch that introduces an unknown resource", async (t) => {
  // Arrange
  const broken = {
    ...plan,
    connections: [
      { from: "users", target: null, kind: "request", label: "Acesso" },
    ],
  };
  const { target } = fixture(t, [
    response([call("bad", broken)]),
    response([
      call("bad-patch", {
        connections: [
          {
            from: "users",
            target: "aws_s3_bucket.unknown",
            kind: "request",
            label: "Acesso",
          },
        ],
      }),
    ]),
    response(undefined, "Terminei"),
  ]);
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "TOOL_INPUT_INVALID");
  assert.equal(result.draft, undefined);
  assert.equal(
    result.calls[1].result.issues[0].rule,
    "unknown_connection_endpoint",
  );
});
