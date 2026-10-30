import "reflect-metadata";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createMaintenanceContext } from "../dist/database/maintenance-context.js";
const url = process.env.AGENT_TEST_DATABASE_URL;
assert.equal(
  url,
  "postgresql://postgres:local_test_only@127.0.0.1:55439/infrai_agent_test",
);
const { repositories: r, disconnect } = createMaintenanceContext(url);
after(disconnect);
async function fixture() {
  const ownerId = randomUUID();
  await r.identity.upsertUser({
    id: ownerId,
    email: `${ownerId}@example.test`,
    name: "Console test",
  });
  const project = await r.projects.create(ownerId, {
    name: "Console test",
    description: "Disposable",
    origin: "GREENFIELD",
  });
  const row = await r.consoleLogin.create(ownerId, project.id, {
    id: randomUUID(),
    connectionId: null,
    region: "us-east-1",
    encryptedData: "opaque",
    expiresAt: new Date(Date.now() + 600000),
  });
  return { ownerId, project, row };
}
const input = {
  accountId: "123456789012",
  region: "sa-east-1",
  policyArn: "arn:aws:iam::123456789012:policy/Deploy",
  issuer: "https://infrai.example.test/v1/deployments/oidc",
};
async function granted(f) {
  const lease = await r.consoleLogin.claim(f.row.id, "PENDING");
  await r.consoleLogin.update(f.row.id, lease, { status: "GRANTED" });
  return r.consoleLogin.claim(f.row.id, "GRANTED");
}
test("should claim a pasted authorization at most once", async () => {
  const f = await fixture();
  const claims = await Promise.all([
    r.consoleLogin.claim(f.row.id, "PENDING"),
    r.consoleLogin.claim(f.row.id, "PENDING"),
  ]);
  assert.equal(claims.filter(Boolean).length, 1);
  await r.consoleLogin.update(f.row.id, claims.find(Boolean), {
    status: "GRANTED",
  });
  assert.equal(await r.consoleLogin.claim(f.row.id, "PENDING"), null);
});
test("should keep console authorization owner and project scoped", async () => {
  const f = await fixture();
  await assert.rejects(
    r.consoleLogin.owned(randomUUID(), f.project.id, f.row.id),
    /não encontrada/,
  );
  await assert.rejects(
    r.consoleLogin.owned(f.ownerId, randomUUID(), f.row.id),
    /não encontrada/,
  );
});
test("should reuse the same role and bucket identifiers when initial AWS setup is retried", async () => {
  const f = await fixture();
  const lease = await granted(f);
  const a = await r.consoleLogin.connection(
      f.ownerId,
      f.project.id,
      f.row.id,
      lease,
      input,
    ),
    b = await r.consoleLogin.connection(
      f.ownerId,
      f.project.id,
      f.row.id,
      lease,
      input,
    );
  assert.equal(a.id, b.id);
  assert.equal(a.onboardingMethod, "CONSOLE");
  assert.equal(a.bucket, `infrai-state-123456789012-${f.row.id}`);
  assert.equal(
    (await r.consoleLogin.owned(f.ownerId, f.project.id, f.row.id))
      .connectionId,
    a.id,
  );
});
test("should reject destination or permission changes on a partially prepared connection", async () => {
  const f = await fixture();
  const lease = await granted(f);
  await r.consoleLogin.connection(
    f.ownerId,
    f.project.id,
    f.row.id,
    lease,
    input,
  );
  await assert.rejects(
    r.consoleLogin.connection(f.ownerId, f.project.id, f.row.id, lease, {
      ...input,
      accountId: "999999999999",
    }),
    /originais/,
  );
  await assert.rejects(
    r.consoleLogin.connection(f.ownerId, f.project.id, f.row.id, lease, {
      ...input,
      policyArn: "arn:aws:iam::123456789012:policy/Administrator",
    }),
    /originais/,
  );
});
test("should clear the privileged console session after setup without deleting the connection", async () => {
  const f = await fixture();
  const lease = await granted(f);
  const c = await r.consoleLogin.connection(
    f.ownerId,
    f.project.id,
    f.row.id,
    lease,
    input,
  );
  await r.consoleLogin.update(f.row.id, lease, {
    status: "CONNECTED",
    encryptedData: null,
  });
  assert.equal(
    (await r.consoleLogin.owned(f.ownerId, f.project.id, f.row.id))
      .encryptedData,
    null,
  );
  assert.equal(
    (await r.deployments.connection(f.ownerId, f.project.id, c.id)).id,
    c.id,
  );
  assert.equal(await r.consoleLogin.claim(f.row.id, "GRANTED"), null);
});
