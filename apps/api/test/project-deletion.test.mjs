import "reflect-metadata";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createMaintenanceContext } from "../dist/database/maintenance-context.js";

const url = process.env.AGENT_TEST_DATABASE_URL;
assert.equal(
  url,
  "postgresql://postgres:local_test_only@127.0.0.1:55439/infrai_agent_test",
  "Only the disposable test database is allowed.",
);
const { repositories: r, disconnect } = createMaintenanceContext(url);
after(disconnect);

async function fixture() {
  const ownerId = randomUUID();
  await r.identity.upsertUser({
    id: ownerId,
    email: `${ownerId}@example.test`,
    name: "Deletion test",
  });
  const input = {
    name: "Projeto teste",
    description: "Teste isolado",
    origin: "EXISTING_CODEBASE",
  };
  const project = await r.projects.create(ownerId, input);
  const other = await r.projects.create(ownerId, input);
  const externalId = BigInt(
    `0x${randomUUID().replaceAll("-", "").slice(0, 12)}`,
  );
  const installation = await r.github.seedCreateGitHubInstallation({
    data: {
      ownerId,
      githubInstallationId: externalId,
      accountId: externalId,
      accountLogin: "test",
      accountType: "USER",
      repositorySelection: "SELECTED",
      permissions: { contents: "read" },
      installedAt: new Date(),
    },
  });
  const repository = {
    id: Number(externalId),
    owner: { login: "test" },
    name: "repo",
    full_name: "test/repo",
    default_branch: "main",
    private: true,
    archived: false,
  };
  const connect = (id) =>
    r.github.connectRepository(
      id,
      installation.id,
      String(externalId),
      repository,
    );
  const connection = await connect(project.id);
  const session = await r.agent.createSession(ownerId, project.id);
  return { ownerId, project, other, connect, connection, session };
}

test("should remove only the owned project and disconnect its repository", async () => {
  // GIVEN: Independent owned projects and an active GitHub connection.
  const f = await fixture();
  // WHEN: Removing one project.
  const result = await r.projects.remove(f.ownerId, f.project.id);
  // THEN: It disappears, the other project survives and its connection is inactive.
  assert.deepEqual(result, { id: f.project.id, deleted: true });
  assert.deepEqual(
    (await r.projects.list(f.ownerId)).map((p) => p.id),
    [f.other.id],
  );
  assert.equal(await r.github.connectedProject(f.ownerId, f.project.id), null);
  await assert.rejects(
    r.projects.get(f.ownerId, f.project.id),
    (error) => error.getStatus() === 404,
  );
  await assert.rejects(
    r.agent.getSession(f.ownerId, f.session.id),
    (error) => error.getStatus() === 404,
  );
});

test("should reconnect the repository to another project after deletion", async () => {
  // GIVEN: A removed project, retaining its historical connection.
  const f = await fixture();
  await r.projects.remove(f.ownerId, f.project.id);
  // WHEN: Connecting that repository to a new project.
  const result = await f.connect(f.other.id);
  // THEN: A different connection is persisted and active.
  assert.notEqual(result.id, f.connection.id);
  assert.equal(result.fullName, "test/repo");
  assert.equal(
    (await r.github.connectedProject(f.ownerId, f.other.id)).id,
    result.id,
  );
});

test("should keep enforcing one active project per repository", async () => {
  // GIVEN: A repository still connected to an active project.
  const f = await fixture();
  // WHEN / THEN: A competing connection is rejected without releasing the original.
  await assert.rejects(
    f.connect(f.other.id),
    (error) => error.getStatus() === 409,
  );
  assert.equal(
    (await r.github.connectedProject(f.ownerId, f.project.id)).id,
    f.connection.id,
  );
  assert.equal(await r.github.connectedProject(f.ownerId, f.other.id), null);
});

test("should reject another user's deletion without disconnecting anything", async () => {
  // GIVEN
  const f = await fixture();
  // WHEN / THEN
  await assert.rejects(
    r.projects.remove(randomUUID(), f.project.id),
    (error) => error.getStatus() === 404,
  );
  assert.equal(
    (await r.projects.get(f.ownerId, f.project.id)).id,
    f.project.id,
  );
  assert.equal(
    (await r.github.connectedProject(f.ownerId, f.project.id)).id,
    f.connection.id,
  );
});

test("should reject reconnecting a removed project", async () => {
  // GIVEN
  const f = await fixture();
  await r.projects.remove(f.ownerId, f.project.id);
  // WHEN / THEN
  await assert.rejects(
    f.connect(f.project.id),
    (error) => error.getStatus() === 409,
  );
  assert.equal(await r.github.connectedProject(f.ownerId, f.project.id), null);
});

test("should return not found for repeat deletion", async () => {
  // GIVEN
  const f = await fixture();
  await r.projects.remove(f.ownerId, f.project.id);
  // WHEN / THEN
  await assert.rejects(
    r.projects.remove(f.ownerId, f.project.id),
    (error) => error.getStatus() === 404,
  );
});

test("should allow updating the current active connection", async () => {
  // GIVEN
  const f = await fixture();
  // WHEN
  const result = await f.connect(f.project.id);
  // THEN
  assert.equal(result.id, f.connection.id);
  assert.equal(result.fullName, "test/repo");
});
