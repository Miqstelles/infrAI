import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync } from "node:fs";
import { awsResourceIcon } from "../src/lib/aws-resource-icons";
import type {
  DiagramEdit,
  TerraformResource,
} from "../src/infrastructure/agent/api-client";
import {
  diagramEditError,
  diagramEndpoints,
  positionDiagram,
  replaceDiagramResource,
  DIAGRAM_SERVICES,
  newDiagramResource,
} from "../src/lib/diagram-editor";
import {
  buildDiagram,
  proposalFromDraft,
  sameProposal,
} from "../src/lib/proposal";

const resource = (
  name: string,
  quantity = 1,
  dependsOn: string[] = [],
): TerraformResource => ({
  type: "aws_lambda_function",
  name,
  quantity,
  dependsOn,
  purpose: `Executa ${name}`,
});
function fixture(): DiagramEdit {
  return {
    resources: [
      resource("api", 3),
      resource("worker", 1, ["aws_lambda_function.api"]),
    ],
    connections: [
      {
        from: "users",
        to: "aws_lambda_function.api[0]",
        kind: "request",
        label: "HTTPS",
      },
      {
        from: "aws_lambda_function.api[2]",
        to: "aws_lambda_function.worker",
        kind: "event",
        label: "Processar",
      },
    ],
    layout: {
      overview: { "aws_lambda_function.api": { x: 10, y: 20 } },
      resources: {
        "aws_lambda_function.api[0]": { x: 40, y: 60 },
        "aws_lambda_function.api[2]": { x: 80, y: 90 },
      },
    },
  };
}

test("should add every palette service with an existing icon and ready-to-save defaults", () => {
  // Arrange
  const target = DIAGRAM_SERVICES.map((service) => ({
    service,
    resource: newDiagramResource(service, []),
  }));
  // Act / Assert
  for (const { service, resource } of target) {
    const icon = awsResourceIcon(service.type);
    assert.ok(icon);
    assert.ok(existsSync(new URL(`../public${icon}`, import.meta.url)));
    assert.equal(
      diagramEditError({ resources: [resource], connections: [], layout: {} }),
      null,
    );
    assert.equal(
      newDiagramResource(service, [resource]).name,
      `${service.name}_2`,
    );
  }
  assert.equal(target.length, 24);
});

test("should rename resource references without altering the input or deleting unrelated resources", () => {
  // Arrange
  const initial = fixture();
  const snapshot = structuredClone(initial);
  // Act
  const target = replaceDiagramResource(initial, 0, {
    ...initial.resources![0]!,
    name: "backend",
  });
  // Assert
  assert.deepEqual(initial, snapshot);
  assert.deepEqual(target.resources![1]!.dependsOn, [
    "aws_lambda_function.backend",
  ]);
  assert.equal(target.connections[0]!.to, "aws_lambda_function.backend[0]");
  assert.equal(target.connections[1]!.from, "aws_lambda_function.backend[2]");
  assert.deepEqual(target.layout.overview, {
    "aws_lambda_function.backend": { x: 10, y: 20 },
  });
  assert.deepEqual(target.layout.resources!["aws_lambda_function.backend[2]"], {
    x: 80,
    y: 90,
  });
});

test("should remove links to removed replicas and preserve the surviving instance and overview", () => {
  // Arrange
  const initial = fixture();
  // Act
  const target = replaceDiagramResource(initial, 0, {
    ...initial.resources![0]!,
    quantity: 1,
  });
  // Assert
  assert.deepEqual(target.connections, [
    {
      from: "users",
      to: "aws_lambda_function.api",
      kind: "request",
      label: "HTTPS",
    },
  ]);
  assert.deepEqual(target.layout.resources, {
    "aws_lambda_function.api": { x: 40, y: 60 },
  });
  assert.deepEqual(target.layout.overview, initial.layout.overview);
  assert.equal(diagramEditError(target), null);
});

test("should remove resource links and dependencies without confusing address prefixes", () => {
  // Arrange
  const initial = fixture();
  initial.resources!.push(resource("api_extra"));
  initial.connections.push({
    from: "users",
    to: "aws_lambda_function.api_extra",
    kind: "request",
    label: "Outra API",
  });
  // Act
  const target = replaceDiagramResource(initial, 0, null);
  // Assert
  assert.deepEqual(
    target.resources!.map((value) => value.name),
    ["worker", "api_extra"],
  );
  assert.deepEqual(target.resources![0]!.dependsOn, []);
  assert.deepEqual(target.connections, [
    {
      from: "users",
      to: "aws_lambda_function.api_extra",
      kind: "request",
      label: "Outra API",
    },
  ]);
  assert.deepEqual(target.layout, { overview: {}, resources: {} });
});

test("should index existing singleton connections when increasing replicas", () => {
  // Arrange
  const initial = replaceDiagramResource(fixture(), 0, {
    ...fixture().resources![0]!,
    quantity: 1,
  });
  // Act
  const target = replaceDiagramResource(initial, 0, {
    ...initial.resources![0]!,
    quantity: 2,
  });
  // Assert
  assert.equal(target.connections[0]!.to, "aws_lambda_function.api[0]");
  assert.deepEqual(target.layout.resources, {
    "aws_lambda_function.api[0]": { x: 40, y: 60 },
  });
  assert.equal(diagramEndpoints(target.resources!).length, 4);
});

test("should reject incomplete, duplicate and orphan connections before saving", () => {
  // Arrange
  const initial = fixture();
  const first = initial.connections[0]!;
  // Act / Assert
  assert.match(
    diagramEditError({
      ...initial,
      connections: [first, { ...first, label: "Outro nome" }],
    })!,
    /Já existe/,
  );
  assert.match(
    diagramEditError({ ...initial, connections: [{ ...first, to: "users" }] })!,
    /diferentes/,
  );
  assert.match(
    diagramEditError({
      ...initial,
      connections: [{ ...first, to: "aws_lambda_function.api[3]" }],
    })!,
    /existentes/,
  );
  assert.match(
    diagramEditError({ ...initial, connections: [{ ...first, label: "" }] })!,
    /descrição/,
  );
  assert.match(diagramEditError({ ...initial, resources: [] })!, /pelo menos/);
});

test("should reroute connected edges and expand the canvas without changing topology or approvals", () => {
  // Arrange
  const initial = fixture();
  const proposal = proposalFromDraft({
    plan: {
      productType: "API",
      stack: ["Node.js"],
      estimatedUsers: 100,
      monthlyBudget: 0,
      summary: "API assíncrona",
      assumptions: [],
      requirements: [],
      resources: initial.resources!,
      connections: initial.connections,
    },
    quote: null,
  });
  const original = buildDiagram(proposal, {}, "100 pessoas", "resources");
  const snapshot = structuredClone(original);
  // Act
  const target = positionDiagram(original, {
    "aws_lambda_function.api[0]": { x: 2400, y: 1800 },
  });
  // Assert
  assert.deepEqual(original, snapshot);
  assert.deepEqual(
    target.edges.map(({ from, to, kind, label }) => ({
      from,
      to,
      kind,
      label,
    })),
    original.edges.map(({ from, to, kind, label }) => ({
      from,
      to,
      kind,
      label,
    })),
  );
  assert.ok(target.width >= 2662);
  assert.ok(target.height >= 1932);
  assert.notEqual(
    target.edges.find((edge) => edge.to === "aws_lambda_function.api[0]")!.path,
    original.edges.find((edge) => edge.to === "aws_lambda_function.api[0]")!
      .path,
  );
  assert.equal(
    sameProposal(proposal, { ...proposal, diagramLayout: initial.layout }),
    true,
  );
  assert.deepEqual(positionDiagram(original, {}).nodes, original.nodes);
});

test("should accept singleton zero-index aliases and detect duplicates against their base address", () => {
  // Arrange
  const edit: DiagramEdit = {
    resources: [resource("api")],
    connections: [
      {
        from: "users",
        to: "aws_lambda_function.api[0]",
        kind: "request",
        label: "HTTPS",
      },
    ],
    layout: {},
  };
  // Act / Assert
  assert.equal(diagramEditError(edit), null);
  assert.match(
    diagramEditError({
      ...edit,
      connections: [
        ...edit.connections,
        { ...edit.connections[0]!, to: "aws_lambda_function.api" },
      ],
    })!,
    /Já existe/,
  );
});
