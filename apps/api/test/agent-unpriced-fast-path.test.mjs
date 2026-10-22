import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { AgentTools } from "../dist/agent/agent.tools.js";
import { ProjectsRepository } from "../dist/projects/projects.repository.js";
import { ToolInputError } from "../dist/agent/tool-validation.js";

const plan = {
  connections: [],
  productType: "Aplicação web",
  stack: ["Next.js"],
  estimatedUsers: 10,
  monthlyBudget: 20,
  requirements: [],
  summary: "Hospedar aplicação AWS com banco existente externo.",
  assumptions: ["Banco externo existente."],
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
const ownershipQuery = {
  where: { id: "project", ownerId: "owner", archivedAt: null },
  select: { id: true },
};
function fixture(t, findProject = async () => ({ id: "project" })) {
  const mockFindProject = t.mock.fn(findProject);
  const projects = new ProjectsRepository({
    project: { findFirst: mockFindProject },
  });
  const mockRepository = {
    readContext: t.mock.fn(async () => {
      throw Object.assign(new Error("Cold transaction failed"), {
        code: "P2028",
      });
    }),
  };
  const target = new AgentTools(mockRepository, projects, {});
  return { target, mockRepository, mockFindProject };
}

test("should build an unpriced draft with an owner-scoped id lookup and no read transaction", async (t) => {
  // Arrange
  const { target, mockRepository, mockFindProject } = fixture(t);

  // Act
  const actual = await target.execute(
    "propor_arquitetura_sem_custo",
    plan,
    "owner",
    "project",
    new AbortController().signal,
  );

  // Assert
  assert.deepEqual(actual, { plan, quote: null, requiresConfirmation: true });
  assert.equal(mockFindProject.mock.callCount(), 1);
  assert.deepEqual(mockFindProject.mock.calls[0].arguments, [ownershipQuery]);
  assert.equal(mockRepository.readContext.mock.callCount(), 0);
});

test("should deny missing, archived or foreign projects without opening a read transaction", async (t) => {
  // Arrange
  const { target, mockRepository, mockFindProject } = fixture(
    t,
    async () => null,
  );

  // Act / Assert
  await assert.rejects(
    target.execute(
      "propor_arquitetura_sem_custo",
      plan,
      "owner",
      "project",
      new AbortController().signal,
    ),
    (error) =>
      error.getStatus() === 404 && error.message === "Projeto não encontrado.",
  );
  assert.deepEqual(mockFindProject.mock.calls[0].arguments, [ownershipQuery]);
  assert.equal(mockRepository.readContext.mock.callCount(), 0);
});

test("should stop a cancelled unpriced proposal after its ownership lookup", async (t) => {
  // Arrange
  const controller = new AbortController();
  const { target, mockRepository, mockFindProject } = fixture(t, async () => {
    controller.abort();
    return { id: "project" };
  });

  // Act / Assert
  await assert.rejects(
    target.execute(
      "propor_arquitetura_sem_custo",
      plan,
      "owner",
      "project",
      controller.signal,
    ),
    (error) => error.name === "AbortError",
  );
  assert.equal(mockFindProject.mock.callCount(), 1);
  assert.equal(mockRepository.readContext.mock.callCount(), 0);
});

test("should keep tool schema validation and sanitize secrets in unpriced drafts", async (t) => {
  // Arrange
  const { target, mockRepository } = fixture(t);
  const signal = new AbortController().signal;

  // Act / Assert
  await assert.rejects(
    target.execute(
      "propor_arquitetura_sem_custo",
      { ...plan, resources: [{ ...plan.resources[0], quantity: "1" }] },
      "owner",
      "project",
      signal,
    ),
    (error) =>
      error instanceof ToolInputError &&
      error.issues[0].field === "resources.0.quantity",
  );
  const actual = await target.execute(
    "propor_arquitetura_sem_custo",
    { ...plan, assumptions: ['token = "PRIVATE_SENTINEL"'] },
    "owner",
    "project",
    signal,
  );
  assert.deepEqual(actual.plan.assumptions, ["token = [REMOVIDO]"]);
  assert.doesNotMatch(JSON.stringify(actual), /PRIVATE_SENTINEL/);
  assert.equal(actual.quote, null);
  assert.equal(mockRepository.readContext.mock.callCount(), 0);
});
