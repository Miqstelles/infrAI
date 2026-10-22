import assert from "node:assert/strict";
import { ecsResources, ecsConnections } from "./fixtures/ecs-architecture";
import { test } from "node:test";
import {
  buildDiagram,
  diffProposals,
  proposalFromDraft,
  proposalFromRecommendation,
  sameProposal,
  type Proposal,
} from "../src/lib/proposal";
import { proposalReport } from "../src/lib/proposal-report";
import { terraformPreview } from "../src/lib/terraform-preview";
import type {
  AgentSession,
  ArchitectureConnection,
  ProjectDetail,
  TerraformResource,
} from "../src/infrastructure/agent/api-client";

const target = {
  buildDiagram,
  diffProposals,
  proposalFromDraft,
  proposalFromRecommendation,
  sameProposal,
};
const resource = (
  type: string,
  name: string,
  quantity = 1,
  dependsOn: string[] = [],
  purpose = `Papel de ${name}`,
): TerraformResource => ({ type, name, quantity, dependsOn, purpose });

function draft(
  resources: TerraformResource[] = [],
  connections: ArchitectureConnection[] = [],
): NonNullable<AgentSession["draft"]> {
  return {
    plan: {
      productType: "SAAS",
      stack: ["TypeScript"],
      estimatedUsers: 1000,
      monthlyBudget: 100,
      summary: "Arquitetura de uma aplicação",
      assumptions: [],
      requirements: [],
      resources,
      connections,
    },
    quote: null,
  };
}
function quotedDraft(resources: TerraformResource[] = []) {
  const input = draft(resources);
  input.quote = {
    currency: "USD",
    monthlyCost: "0.40",
    limitations: "Estimativa",
    asOf: "2026-10-03",
    items: [
      {
        priceId: "lambda-requests",
        service: "AWS Lambda",
        provider: "aws",
        region: "us-east-1",
        quantity: 2_000_000,
        billingUnit: "requisicoes-mes",
        monthlyCost: "0.40",
        justification: "Execuções mensais",
        collectedAt: "2026-10-03",
        sourceUrl: "https://aws.amazon.com/lambda/pricing/",
      },
    ],
  };
  return input;
}

const fourFunctions = [
  resource(
    "aws_lambda_function",
    "producer",
    2,
    [],
    "Recebe pedidos e publica eventos",
  ),
  resource(
    "aws_lambda_function",
    "consumer",
    2,
    [],
    "Processa eventos recebidos",
  ),
];

test("should show all four Lambda functions with distinct addresses and purposes", () => {
  // Arrange
  const proposal = target.proposalFromDraft(draft(fourFunctions));
  // Act
  const layout = target.buildDiagram(proposal, {}, "1000 usuários");
  const lambdas = layout.nodes.filter((node) =>
    node.address?.startsWith("aws_lambda_function."),
  );
  // Assert
  assert.deepEqual(
    lambdas.map((node) => node.address),
    [
      "aws_lambda_function.producer[0]",
      "aws_lambda_function.producer[1]",
      "aws_lambda_function.consumer[0]",
      "aws_lambda_function.consumer[1]",
    ],
  );
  assert.equal(lambdas[0]?.purpose, "Recebe pedidos e publica eventos");
  assert.equal(lambdas[2]?.purpose, "Processa eventos recebidos");
  assert.equal(layout.totalResources, 4);
  assert.equal(layout.edges.length, 0);
});

test("should never infer Lambda to S3 or user requests from service tiers", () => {
  // Arrange
  const proposal = target.proposalFromDraft(
    draft([
      resource("aws_lambda_function", "api"),
      resource("aws_s3_bucket", "frontend"),
    ]),
  );
  // Act
  const layout = target.buildDiagram(proposal, {}, "Usuários");
  // Assert
  assert.deepEqual(layout.edges, []);
  assert.equal(layout.hasExplicitFlow, false);
  assert.equal(layout.vpc, null);
});

test("should connect only indexed runtime endpoints with their declared labels", () => {
  // Arrange
  const input = draft(
    [...fourFunctions, resource("aws_sqs_queue", "jobs")],
    [
      {
        from: "users",
        to: "aws_lambda_function.producer[0]",
        kind: "request",
        label: "POST /orders",
      },
      {
        from: "aws_lambda_function.producer[0]",
        to: "aws_sqs_queue.jobs",
        kind: "event",
        label: "Publica pedido",
      },
      {
        from: "aws_sqs_queue.jobs",
        to: "aws_lambda_function.consumer[1]",
        kind: "event",
        label: "Entrega mensagem",
      },
    ],
  );
  // Act
  const layout = target.buildDiagram(
    target.proposalFromDraft(input),
    {},
    "Usuários",
  );
  // Assert
  assert.equal(layout.hasExplicitFlow, true);
  assert.deepEqual(
    layout.edges
      .map(({ from, to, kind, label }) => ({ from, to, kind, label }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    input.plan.connections!.toSorted((a, b) => a.label.localeCompare(b.label)),
  );
  assert.equal(
    layout.nodes.filter((node) =>
      node.address?.startsWith("aws_lambda_function."),
    ).length,
    4,
  );
  assert.ok(
    layout.edges.every(
      (edge) =>
        edge.path.startsWith("M ") &&
        Number.isFinite(edge.labelX) &&
        Number.isFinite(edge.labelY),
    ),
  );
});

test("should ignore ambiguous count endpoints rather than inventing fan-out", () => {
  // Arrange
  const input = draft(fourFunctions, [
    {
      from: "users",
      to: "aws_lambda_function.producer",
      kind: "request",
      label: "Não indica instância",
    },
  ]);
  // Act
  const layout = target.buildDiagram(
    target.proposalFromDraft(input),
    {},
    "Usuários",
  );
  // Assert
  assert.deepEqual(layout.edges, []);
  assert.equal(layout.hasExplicitFlow, false);
});

test("should canonicalize zero-indexed singleton endpoints without dropping valid flows", () => {
  // Arrange
  const input = draft(
    [
      resource("aws_lambda_function", "producer"),
      resource("aws_sqs_queue", "jobs"),
      resource("aws_lambda_function", "consumer", 2),
    ],
    [
      {
        from: "users",
        to: "aws_lambda_function.producer[0]",
        kind: "request",
        label: "POST /jobs",
      },
      {
        from: "aws_lambda_function.producer[0]",
        to: "aws_sqs_queue.jobs[0]",
        kind: "event",
        label: "Publica mensagem",
      },
      {
        from: "aws_sqs_queue.jobs[0]",
        to: "aws_lambda_function.consumer[0]",
        kind: "event",
        label: "Entrega mensagem",
      },
    ],
  );
  // Act
  const layout = target.buildDiagram(
    target.proposalFromDraft(input),
    {},
    "Usuários",
  );
  // Assert
  assert.equal(layout.hasExplicitFlow, true);
  assert.equal(layout.edges.length, 3);
  assert.deepEqual(
    layout.edges
      .map(({ from, to }) => ({ from, to }))
      .sort((a, b) => a.from.localeCompare(b.from)),
    [
      { from: "aws_lambda_function.producer", to: "aws_sqs_queue.jobs" },
      { from: "aws_sqs_queue.jobs", to: "aws_lambda_function.consumer[0]" },
      { from: "users", to: "aws_lambda_function.producer" },
    ],
  );
});

test("should expand counted dependencies and preserve indexed dependencies separately from runtime", () => {
  // Arrange
  const proposal = target.proposalFromDraft(
    draft(
      [
        resource("aws_subnet", "private", 2),
        resource("aws_lambda_function", "worker", 2, ["aws_subnet.private"]),
        resource("aws_db_instance", "db", 1, ["aws_subnet.private[1]"]),
      ],
      [
        {
          from: "users",
          to: "aws_lambda_function.worker[0]",
          kind: "request",
          label: "HTTPS",
        },
      ],
    ),
  );
  // Act
  const all = target.buildDiagram(proposal, {}, "Usuários", "resources");
  const flow = target.buildDiagram(proposal, {}, "Usuários", "flow");
  // Assert
  assert.equal(
    all.edges.filter((edge) => edge.kind === "dependency").length,
    5,
  );
  assert.equal(all.edges.filter((edge) => edge.kind === "request").length, 1);
  assert.equal(
    all.edges.find((edge) => edge.from === "aws_db_instance.db")?.to,
    "aws_subnet.private[1]",
  );
  assert.deepEqual(
    flow.edges.map((edge) => edge.kind),
    ["request"],
  );
  assert.equal(
    flow.nodes.some((node) => node.address?.startsWith("aws_subnet.")),
    false,
  );
});

test("should mark legacy dependency arrows as dependencies without claiming a runtime flow", () => {
  // Arrange
  const proposal = target.proposalFromDraft(
    draft([
      resource("aws_s3_bucket", "frontend"),
      resource("aws_cloudfront_distribution", "web", 1, [
        "aws_s3_bucket.frontend",
      ]),
    ]),
  );
  // Act
  const layout = target.buildDiagram(proposal, {}, "Usuários");
  // Assert
  assert.equal(layout.hasExplicitFlow, false);
  assert.deepEqual(
    layout.edges.map(({ from, to, kind, label }) => ({
      from,
      to,
      kind,
      label,
    })),
    [
      {
        from: "aws_cloudfront_distribution.web",
        to: "aws_s3_bucket.frontend",
        kind: "dependency",
        label: "depende de",
      },
    ],
  );
});

test("should preserve physical resources and connections beside quoted billing quantities", () => {
  // Arrange
  const input = quotedDraft(fourFunctions);
  input.plan.connections = [
    {
      from: "users",
      to: "aws_lambda_function.producer[0]",
      kind: "request",
      label: "POST /orders",
    },
  ];
  // Act
  const proposal = target.proposalFromDraft(input);
  const layout = target.buildDiagram(proposal, {}, "Usuários");
  // Assert
  assert.deepEqual(proposal.resources, fourFunctions);
  assert.deepEqual(proposal.connections, input.plan.connections);
  assert.equal(proposal.items[0]?.quantity, 2_000_000);
  assert.equal(layout.totalResources, 4);
  assert.equal(layout.hasExplicitFlow, true);
});

test("should never turn legacy invoice usage quantities into physical instances", () => {
  // Arrange
  const proposal = target.proposalFromDraft(quotedDraft());
  // Act
  const layout = target.buildDiagram(proposal, {}, "Usuários", "resources");
  // Assert
  assert.equal(layout.nodes.length, 2);
  assert.equal(layout.totalResources, 0);
  assert.equal(layout.hasPhysicalResources, false);
  assert.deepEqual(layout.edges, []);
  assert.equal(layout.nodes[1]?.address, undefined);
});

test("should preserve quoted recommendation inventory and explicit connections", () => {
  // Arrange
  const input = quotedDraft(fourFunctions);
  const connections: ArchitectureConnection[] = [
    {
      from: "users",
      to: "aws_lambda_function.producer[1]",
      kind: "request",
      label: "POST /queue",
    },
  ];
  const project: ProjectDetail = {
    id: "project",
    name: "App",
    description: "App",
    origin: "GREENFIELD",
    demandProfiles: [
      {
        productType: "SAAS",
        estimatedUsers: 1000,
        monthlyBudget: "100",
        stack: ["TypeScript"],
        recommendations: [
          {
            id: "recommendation",
            status: "CONCLUIDA",
            version: 1,
            createdAt: "2026-10-03",
            summary: "Arquitetura",
            assumptions: [],
            attempts: [],
            alternatives: [
              {
                id: "alternative",
                name: "AWS",
                description: "Arquitetura",
                currency: "USD",
                estimatedMonthlyCost: "0.40",
                architectureSpec: {
                  provider: "aws",
                  resources: fourFunctions,
                  connections,
                },
                items: [
                  {
                    id: "item",
                    justification: "Execuções",
                    estimatedMonthlyCost: "0.40",
                    configuration: {},
                    quantity: input.quote!.items[0]!.quantity,
                    cloudService: {
                      name: "AWS Lambda",
                      category: "compute",
                      provider: { name: "AWS", slug: "aws" },
                    },
                    appliedPrice: {
                      billingUnit: "requisicoes-mes",
                      region: "us-east-1",
                    },
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  // Act
  const proposal = target.proposalFromRecommendation(project)!;
  const layout = target.buildDiagram(proposal, {}, "Usuários");
  // Assert
  assert.deepEqual(proposal.resources, fourFunctions);
  assert.deepEqual(proposal.connections, connections);
  assert.equal(proposal.total, 0.4);
  assert.equal(layout.totalResources, 4);
  assert.equal(layout.edges[0]?.to, "aws_lambda_function.producer[1]");
});

const completeInventory = [
  resource("aws_subnet", "private", 4),
  ...fourFunctions,
  ...[
    ["aws_vpc", "main"],
    ["aws_internet_gateway", "main"],
    ["aws_nat_gateway", "outbound"],
    ["aws_eip", "nat"],
    ["aws_route_table", "public"],
    ["aws_route_table", "private"],
    ["aws_route_table_association", "public"],
    ["aws_route_table_association", "private"],
    ["aws_security_group", "lambda"],
    ["aws_security_group", "database"],
    ["aws_iam_role", "producer"],
    ["aws_iam_role", "consumer"],
    ["aws_iam_role_policy", "producer"],
    ["aws_iam_role_policy", "consumer"],
    ["aws_sqs_queue", "jobs"],
    ["aws_sqs_queue", "dead_letter"],
    ["aws_apigatewayv2_api", "http"],
    ["aws_apigatewayv2_route", "orders"],
    ["aws_apigatewayv2_integration", "producer"],
    ["aws_apigatewayv2_stage", "default"],
    ["aws_db_subnet_group", "private"],
    ["aws_db_instance", "postgres"],
    ["aws_s3_bucket", "frontend"],
    ["aws_s3_bucket_policy", "oac"],
    ["aws_cloudfront_distribution", "web"],
    ["aws_acm_certificate", "tls"],
    ["aws_route53_zone", "domain"],
  ].map(([type, name]) => resource(type!, name!)),
];

test("should simplify the reported 29-resource inventory without inventing missing traffic", () => {
  // Arrange
  const proposal = target.proposalFromDraft(draft(ecsResources));

  // Act
  const overview = target.buildDiagram(proposal, {}, "Usuários", "overview");
  const complete = target.buildDiagram(proposal, {}, "Usuários", "resources");

  // Assert
  assert.equal(overview.totalResources, 29);
  assert.deepEqual(
    overview.nodes.map((node) => node.id),
    [
      "users",
      "aws_lb.alb",
      "aws_ecs_service.app_service",
      "aws_s3_bucket.static_site",
      "aws_cloudfront_distribution.web",
    ],
  );
  assert.equal(overview.hasExplicitFlow, false);
  assert.deepEqual(overview.edges, []);
  assert.equal(complete.nodes.length, 30);
  assert.equal(new Set(complete.nodes.map((node) => node.id)).size, 30);
});

test("should group equivalent replicas while preserving every instance and supporting connection in the complete view", () => {
  // Arrange
  const resources = ecsResources.map((item) =>
    item.type === "aws_ecs_service" ? { ...item, quantity: 3 } : item,
  );
  const connections = ecsConnections.flatMap((edge) =>
    edge.to === "aws_ecs_service.app_service"
      ? [0, 1, 2].map((index) => ({
          ...edge,
          to: `${edge.to}[${index}]`,
          label: `${edge.label} ${index}`,
        }))
      : [
          {
            ...edge,
            from:
              edge.from === "aws_ecs_service.app_service"
                ? `${edge.from}[0]`
                : edge.from,
          },
        ],
  );
  const proposal = target.proposalFromDraft(draft(resources, connections));

  // Act
  const overview = target.buildDiagram(
    proposal,
    { "aws_ecs_service.app_service[2]": "changed" },
    "Usuários",
    "overview",
  );
  const complete = target.buildDiagram(proposal, {}, "Usuários", "resources");

  // Assert
  assert.equal(overview.totalResources, 31);
  assert.equal(overview.nodes.length, 5);
  assert.equal(overview.edges.length, 4);
  assert.equal(
    overview.edges.find((edge) => edge.to === "aws_ecs_service.app_service")
      ?.label,
    "Encaminha à API 0 · Encaminha à API 1 · Encaminha à API 2",
  );
  assert.equal(complete.edges.length, 8);
  assert.equal(complete.nodes.length, 32);
  const service = overview.nodes.find(
    (node) => node.id === "aws_ecs_service.app_service",
  )!;
  assert.deepEqual(
    service.addresses,
    [0, 1, 2].map((index) => `aws_ecs_service.app_service[${index}]`),
  );
  assert.equal(service.change, "changed");
  assert.equal(service.address, undefined);
  assert.ok(
    overview.edges.every((edge) =>
      ["request", "data", "event"].includes(edge.kind),
    ),
  );
  assert.ok(
    overview.edges.every(
      (edge) => edge.path.startsWith("M ") && !/NaN|Infinity/.test(edge.path),
    ),
  );
  assert.equal(
    complete.edges.filter(
      (edge) => edge.kind === "security" || edge.kind === "observability",
    ).length,
    2,
  );
});

test("should compress declared traffic through auxiliary nodes and terminate on cycles without using creation dependencies", () => {
  // Arrange
  const proposal = target.proposalFromDraft(
    draft(ecsResources, [
      { from: "users", to: "aws_lb.alb", kind: "request", label: "HTTPS" },
      {
        from: "aws_lb.alb",
        to: "aws_lb_listener.alb_listener",
        kind: "request",
        label: "Listener",
      },
      {
        from: "aws_lb_listener.alb_listener",
        to: "aws_lb_target_group.alb_tg",
        kind: "request",
        label: "Destinos",
      },
      {
        from: "aws_lb_target_group.alb_tg",
        to: "aws_lb_listener.alb_listener",
        kind: "request",
        label: "Ciclo",
      },
      {
        from: "aws_lb_target_group.alb_tg",
        to: "aws_ecs_service.app_service",
        kind: "request",
        label: "API",
      },
    ]),
  );

  // Act
  const overview = target.buildDiagram(proposal, {}, "Usuários", "overview");

  // Assert
  assert.deepEqual(
    overview.edges.map(({ from, to, label }) => ({ from, to, label })),
    [
      { from: "users", to: "aws_lb.alb", label: "HTTPS" },
      {
        from: "aws_lb.alb",
        to: "aws_ecs_service.app_service",
        label: "Listener · Destinos · API",
      },
    ],
  );
  assert.ok(
    overview.nodes.find((node) => node.id === "users")!.x <
      overview.nodes.find((node) => node.id === "aws_lb.alb")!.x,
  );
});

test("should keep producer and consumer as distinct overview components", () => {
  // Arrange
  const proposal = target.proposalFromDraft(draft(fourFunctions));

  // Act
  const overview = target.buildDiagram(proposal, {}, "Usuários", "overview");

  // Assert
  assert.deepEqual(
    overview.nodes
      .filter((node) => !node.neutral)
      .map((node) => ({ id: node.id, count: node.addresses?.length })),
    [
      { id: "aws_lambda_function.producer", count: 2 },
      { id: "aws_lambda_function.consumer", count: 2 },
    ],
  );
});

test("should expose every one of 35 Terraform instances including network IAM and TLS", () => {
  // Arrange
  const proposal = target.proposalFromDraft(draft(completeInventory));
  // Act
  const layout = target.buildDiagram(proposal, {}, "Usuários", "resources");
  // Assert
  assert.equal(layout.totalResources, 35);
  assert.equal(layout.nodes.length, 36);
  assert.equal(new Set(layout.nodes.map((node) => node.id)).size, 36);
  assert.equal(
    layout.nodes.some((node) => node.address === "aws_iam_role.producer"),
    true,
  );
  assert.equal(
    layout.nodes.some((node) => node.address === "aws_acm_certificate.tls"),
    true,
  );
  assert.equal(
    layout.nodes.filter((node) =>
      node.address?.startsWith("aws_subnet.private["),
    ).length,
    4,
  );
  assert.equal(layout.vpc, null);
});

test("should highlight only the changed Terraform address rather than all Lambda functions", () => {
  // Arrange
  const proposal = target.proposalFromDraft(draft(fourFunctions));
  // Act
  const layout = target.buildDiagram(
    proposal,
    { "tf:aws_lambda_function.producer": "changed", lambda: "changed" },
    "Usuários",
  );
  // Assert
  assert.deepEqual(
    layout.nodes.filter((node) => node.change).map((node) => node.address),
    ["aws_lambda_function.producer[0]", "aws_lambda_function.producer[1]"],
  );
});

test("should detect physical inventory changes even when quoted costs remain equal", () => {
  // Arrange
  const before = target.proposalFromDraft(quotedDraft(fourFunctions));
  const after = target.proposalFromDraft(
    quotedDraft([
      { ...fourFunctions[0]!, purpose: "Novo papel do producer" },
      fourFunctions[1]!,
    ]),
  );
  // Act
  const diff = target.diffProposals(before, after);
  const same = target.sameProposal(before, after);
  // Assert
  assert.equal(same, false);
  assert.equal(diff.delta, 0);
  assert.equal(diff.items["tf:aws_lambda_function.producer"], "changed");
  assert.equal(diff.items["tf:aws_lambda_function.consumer"], undefined);
});

test("should detect connection changes without modifying metered cost items", () => {
  // Arrange
  const before = target.proposalFromDraft(quotedDraft(fourFunctions));
  const after: Proposal = {
    ...before,
    connections: [
      {
        from: "users",
        to: "aws_lambda_function.consumer[0]",
        kind: "request",
        label: "POST /consume",
      },
    ],
  };
  // Act
  const diff = target.diffProposals(before, after);
  // Assert
  assert.equal(target.sameProposal(before, after), false);
  assert.equal(diff.items["aws_lambda_function.consumer[0]"], "changed");
  assert.equal(
    diff.lines[0]?.label,
    "users → aws_lambda_function.consumer[0] · POST /consume",
  );
});

test("should keep finite node and edge coordinates for 100 physical instances", () => {
  // Arrange
  const resources = [
    resource("aws_iam_role", "execution", 20),
    resource("aws_lambda_function", "worker", 80, ["aws_iam_role.execution"]),
  ];
  const proposal = target.proposalFromDraft(draft(resources));
  // Act
  const layout = target.buildDiagram(proposal, {}, "Usuários", "resources");
  // Assert
  assert.equal(layout.totalResources, 100);
  assert.equal(layout.nodes.length, 101);
  assert.equal(layout.edges.length, 360);
  assert.equal(layout.omittedEdges, 1240);
  assert.ok(Number.isFinite(layout.width) && Number.isFinite(layout.height));
  assert.ok(
    layout.nodes.every(
      (node) => Number.isFinite(node.x) && Number.isFinite(node.y),
    ),
  );
  assert.ok(
    layout.edges.every(
      (edge) =>
        !/NaN|Infinity/.test(edge.path) &&
        Number.isFinite(edge.labelX) &&
        Number.isFinite(edge.labelY),
    ),
  );
  assert.deepEqual(
    layout.nodes.find((node) => node.id === "aws_lambda_function.worker[79]")
      ?.dependsOn,
    ["aws_iam_role.execution"],
  );
});

test("should keep an empty proposal usable without creating implicit architecture", () => {
  // Arrange
  const proposal = target.proposalFromDraft(draft());
  // Act
  const layout = target.buildDiagram(proposal, {}, "Usuários");
  // Assert
  assert.equal(layout.nodes.length, 1);
  assert.equal(layout.nodes[0]?.id, "users");
  assert.equal(layout.hasPhysicalResources, false);
  assert.deepEqual(layout.edges, []);
  assert.ok(layout.width >= 480 && layout.height >= 240);
});

test("should omit financial values from architecture exports and diagram labels", () => {
  // Arrange
  const proposal = proposalFromDraft(quotedDraft());

  // Act
  const report = proposalReport("sample", proposal, true);
  const preview = terraformPreview("sample", proposal).join("\n");
  const diagram = buildDiagram(proposal, {}, "1000 usuários", "resources");

  // Assert
  assert.match(report, /AWS Lambda/);
  assert.doesNotMatch(report, /US\$|custo|cotação|preços|0[.,]40/i);
  assert.doesNotMatch(preview, /US\$|custo|0[.,]40/i);
  assert.equal(
    diagram.nodes.some((node) => /US\$/.test(node.spec)),
    false,
  );
});
