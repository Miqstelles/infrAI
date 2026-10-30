import "reflect-metadata";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { createMaintenanceContext } from "../dist/database/maintenance-context.js";

const url = process.env.AGENT_TEST_DATABASE_URL;
assert.equal(
  url,
  "postgresql://postgres:local_test_only@127.0.0.1:55439/infrai_agent_test",
);
const { repositories: r, disconnect } = createMaintenanceContext(url);
const pool = new pg.Pool({ connectionString: url });
after(async () => {
  await disconnect();
  await pool.end();
});
async function fixture() {
  const ownerId = randomUUID();
  await r.identity.upsertUser({
    id: ownerId,
    email: `${ownerId}@example.test`,
    name: "SSO test",
  });
  const project = await r.projects.create(ownerId, {
    name: "SSO test",
    description: "Disposable",
    origin: "GREENFIELD",
  });
  const input = {
    id: randomUUID(),
    reconnectId: null,
    startUrl: "https://example.awsapps.com/start",
    region: "us-east-1",
    encryptedData: "opaque-ciphertext",
    intervalSeconds: 5,
    expiresAt: new Date(Date.now() + 600000),
  };
  const row = await r.sso.create(ownerId, project.id, input);
  const ready = async () => {
    await pool.query(
      "UPDATE public.aws_sso_sessions SET next_poll_at=now()-interval '1 second' WHERE id=$1",
      [row.id],
    );
    const lease = await r.sso.claim(row.id, 0, "PENDING");
    await r.sso.update(row.id, lease, { status: "GRANTED" });
  };
  return { ownerId, project, row, input, ready };
}
test("should fence concurrent polls and honor the next allowed polling time", async () => {
  // GIVEN: A pending authorization whose interval has elapsed.
  const f = await fixture();
  await pool.query(
    "UPDATE public.aws_sso_sessions SET next_poll_at=now()-interval '1 second' WHERE id=$1",
    [f.row.id],
  );
  // WHEN: Two requests try to exchange the same device authorization.
  const claims = await Promise.all([
    r.sso.claim(f.row.id, 0, "PENDING"),
    r.sso.claim(f.row.id, 0, "PENDING"),
  ]);
  // THEN: One wins; releasing the lease does not bypass the polling interval.
  assert.equal(claims.filter(Boolean).length, 1);
  await r.sso.release(f.row.id, claims.find(Boolean));
  assert.equal(await r.sso.claim(f.row.id, 0, "PENDING"), null);
});
test("should scope SSO authorizations to their authenticated owner and project", async () => {
  // GIVEN: A private authorization.
  const f = await fixture();
  // WHEN / THEN: Another owner or project cannot read it.
  await assert.rejects(
    r.sso.owned(randomUUID(), f.project.id, f.row.id),
    /não encontrado/,
  );
  await assert.rejects(
    r.sso.owned(f.ownerId, randomUUID(), f.row.id),
    /não encontrado/,
  );
});
test("should bind one account and profile idempotently without creating another state bucket identity", async () => {
  // GIVEN: A granted authorization.
  const f = await fixture();
  await f.ready();
  const input = {
    accountId: "123456789012",
    roleName: "Developer",
    region: "sa-east-1",
    sessionExpiresAt: new Date(Date.now() + 86400000),
  };
  // WHEN: The connection response is retried.
  const a = await r.sso.connect(f.ownerId, f.project.id, f.row.id, input),
    b = await r.sso.connect(f.ownerId, f.project.id, f.row.id, input);
  // THEN: It keeps the same ID and refuses a different account on that authorization.
  assert.equal(a.id, b.id);
  assert.equal(a.authMode, "SSO");
  assert.equal(a.roleArn, null);
  assert.equal(a.bucket, `infrai-state-123456789012-${f.row.id}`);
  await assert.rejects(
    r.sso.connect(f.ownerId, f.project.id, f.row.id, {
      ...input,
      accountId: "999999999999",
    }),
    /outro destino/,
  );
});
test("should keep encrypted token data and session IDs out of the public deployment state", async () => {
  // GIVEN: A connected SSO account and an environment.
  const f = await fixture();
  await f.ready();
  const c = await r.sso.connect(f.ownerId, f.project.id, f.row.id, {
    accountId: "123456789012",
    roleName: "Developer",
    region: "sa-east-1",
    sessionExpiresAt: new Date(Date.now() + 86400000),
  });
  await r.deployments.verifyConnection(c.id, null);
  await r.deployments.createEnvironment(f.ownerId, f.project.id, {
    id: randomUUID(),
    connectionId: c.id,
    name: "SSO environment",
  });
  // WHEN: The panel reads its state.
  const state = await r.deployments.list(f.ownerId, f.project.id);
  // THEN: Metadata is available but no cipher or session identifiers leak.
  assert.equal(JSON.stringify(state).includes("opaque-ciphertext"), false);
  assert.equal(Object.hasOwn(state.connections[0], "ssoSessionId"), false);
  assert.deepEqual(state.connections[0].ssoSession, {
    status: "CONNECTED",
    startUrl: "https://example.awsapps.com/start",
    region: "us-east-1",
  });
});
test("should retire old credentials during reconnection while preserving connection and environment identity", async () => {
  // GIVEN: A connected account whose token is being refreshed.
  const f = await fixture();
  await f.ready();
  const input = {
    accountId: "123456789012",
    roleName: "Developer",
    region: "sa-east-1",
    sessionExpiresAt: new Date(Date.now() + 86400000),
  };
  const c = await r.sso.connect(f.ownerId, f.project.id, f.row.id, input);
  const old = await r.sso.internal(f.row.id);
  const oldLease = await r.sso.claim(old.id, old.revision, "CONNECTED");
  const fresh = await r.sso.create(f.ownerId, f.project.id, {
    ...f.input,
    id: randomUUID(),
    reconnectId: c.id,
  });
  await pool.query(
    "UPDATE public.aws_sso_sessions SET status='GRANTED' WHERE id=$1",
    [fresh.id],
  );
  // WHEN: The same account/profile is authorized again.
  const reconnected = await r.sso.connect(
    f.ownerId,
    f.project.id,
    fresh.id,
    input,
  );
  // THEN: The connection is stable and a late refresh cannot restore retired tokens.
  assert.equal(reconnected.id, c.id);
  assert.equal(reconnected.bucket, c.bucket);
  assert.equal(reconnected.ssoSessionId, fresh.id);
  assert.equal((await r.sso.internal(old.id)).encryptedData, null);
  await assert.rejects(
    r.sso.update(old.id, oldLease, { encryptedData: "stale-refresh" }),
    /mudou/,
  );
});
test("should refuse a reconnection that silently changes the AWS destination", async () => {
  // GIVEN: A connection bound to its original target.
  const f = await fixture();
  await f.ready();
  const input = {
    accountId: "123456789012",
    roleName: "Developer",
    region: "sa-east-1",
    sessionExpiresAt: new Date(Date.now() + 86400000),
  };
  const c = await r.sso.connect(f.ownerId, f.project.id, f.row.id, input);
  const fresh = await r.sso.create(f.ownerId, f.project.id, {
    ...f.input,
    id: randomUUID(),
    reconnectId: c.id,
  });
  await pool.query(
    "UPDATE public.aws_sso_sessions SET status='GRANTED' WHERE id=$1",
    [fresh.id],
  );
  // WHEN / THEN: Choosing another profile is rejected and the original binding survives.
  await assert.rejects(
    r.sso.connect(f.ownerId, f.project.id, fresh.id, {
      ...input,
      roleName: "Administrator",
    }),
    /originais/,
  );
  assert.equal(
    (await r.deployments.connection(f.ownerId, f.project.id, c.id))
      .ssoSessionId,
    f.row.id,
  );
});
test("should clear abandoned authorization secrets after expiry", async () => {
  // GIVEN: An abandoned login.
  const f = await fixture();
  await pool.query(
    "UPDATE public.aws_sso_sessions SET expires_at=now()-interval '1 minute' WHERE id=$1",
    [f.row.id],
  );
  // WHEN: The expiry reaper runs.
  await r.sso.expireAbandoned();
  // THEN: Tokens are discarded, while metadata remains for status handling.
  const row = await r.sso.internal(f.row.id);
  assert.equal(row.status, "EXPIRED");
  assert.equal(row.encryptedData, null);
});
