import "reflect-metadata";
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { SSOOIDCClient } from "@aws-sdk/client-sso-oidc";
import { SSOClient } from "@aws-sdk/client-sso";
import { STSClient } from "@aws-sdk/client-sts";
import { S3Client } from "@aws-sdk/client-s3";
import { SsoService } from "../dist/deployments/sso.service.js";
import { DeploymentCloud } from "../dist/deployments/deployment-cloud.js";
import {
  ssoStartInput,
  sealSso,
  openSso,
  ssoContext,
} from "../dist/deployments/sso.contracts.js";

const key = Buffer.alloc(32, 17);
function fixture(status = "PENDING") {
  const id = randomUUID(),
    ownerId = randomUUID(),
    projectId = randomUUID();
  const context = ssoContext(id, ownerId, projectId);
  const data = {
    clientId: "client-id",
    clientSecret: "client-secret",
    registrationExpiresAt: Date.now() + 86400000,
    ...(status === "PENDING"
      ? { deviceCode: "secret-device" }
      : {
          accessToken: "secret-access",
          refreshToken: "secret-refresh",
          accessExpiresAt: Date.now() + 3600000,
        }),
  };
  const row = {
    id,
    ownerId,
    projectId,
    region: "us-east-1",
    startUrl: "https://example.awsapps.com/start",
    status,
    intervalSeconds: 5,
    nextPollAt: new Date(0),
    expiresAt: new Date(Date.now() + 86400000),
    revision: 0,
    encryptedData: sealSso(data, key, context),
  };
  const mockRepository = {
    create: mock.fn(async (_o, _p, input) => input),
    owned: mock.fn(async () => row),
    internal: mock.fn(async () => row),
    claim: mock.fn(async () => "lease"),
    update: mock.fn(async (_id, _lease, input) =>
      Object.assign(row, input, { revision: row.revision + 1 }),
    ),
    release: mock.fn(async () => {}),
    expire: mock.fn(async () => {
      row.status = "EXPIRED";
      row.encryptedData = null;
    }),
    connect: mock.fn(async () => ({ id, authMode: "SSO" })),
    cancel: mock.fn(async () => {}),
  };
  const mockProjects = {
    assertOwned: mock.fn(async () => ({ id: projectId })),
  };
  const mockDeployments = {
    connection: mock.fn(async () => ({ id, authMode: "SSO" })),
  };
  const config = {
    get: (name) =>
      ({
        DEPLOYMENTS_ENABLED: "true",
        DEPLOYMENT_ENCRYPTION_KEY: key.toString("base64"),
      })[name],
  };
  const target = new SsoService(
    config,
    mockRepository,
    mockProjects,
    mockDeployments,
  );
  return {
    id,
    ownerId,
    projectId,
    context,
    data,
    row,
    mockRepository,
    mockProjects,
    mockDeployments,
    target,
    config,
  };
}
function namedError(name) {
  const e = new Error("AWS error omitted");
  e.name = name;
  return e;
}
const credentials = {
  accessKeyId: "temporary",
  secretAccessKey: "temporary-secret",
  sessionToken: "temporary-session",
  expiration: Date.now() + 3600000,
};

test("should accept only HTTPS AWS SSO portals without embedded credentials", () => {
  assert.equal(
    ssoStartInput.safeParse({
      startUrl: "https://example.awsapps.com/start",
      region: "us-east-1",
    }).success,
    true,
  );
  for (const startUrl of [
    "http://example.awsapps.com/start",
    "https://example.com/start",
    "https://example.awsapps.com.evil.test/start",
    "https://user:pass@example.awsapps.com/start",
  ]) {
    assert.equal(
      ssoStartInput.safeParse({ startUrl, region: "us-east-1" }).success,
      false,
    );
  }
});
test("should encrypt device and refresh tokens bound to owner, project and session", () => {
  const f = fixture();
  assert.deepEqual(openSso(f.row.encryptedData, key, f.context), f.data);
  assert.equal(f.row.encryptedData.includes("client-secret"), false);
  assert.throws(() =>
    openSso(
      f.row.encryptedData,
      key,
      ssoContext(f.id, randomUUID(), f.projectId),
    ),
  );
});
test("should start device authorization without exposing SDK secrets to the browser", async (t) => {
  const f = fixture();
  const calls = [];
  t.mock.method(SSOOIDCClient.prototype, "send", async (command) => {
    calls.push(command);
    return command.constructor.name === "RegisterClientCommand"
      ? {
          clientId: "new-client",
          clientSecret: "new-secret",
          clientSecretExpiresAt: Math.floor(Date.now() / 1000) + 86400,
        }
      : {
          deviceCode: "new-device-secret",
          userCode: "USER-CODE",
          verificationUri: "https://device.sso.us-east-1.amazonaws.com/",
          verificationUriComplete:
            "https://device.sso.us-east-1.amazonaws.com/?user_code=USER-CODE",
          interval: 5,
          expiresIn: 600,
        };
  });
  const result = await f.target.start(f.ownerId, f.projectId, {
    startUrl: f.row.startUrl,
    region: f.row.region,
  });
  assert.deepEqual(calls[0].input.scopes, ["sso:account:access"]);
  assert.equal(result.userCode, "USER-CODE");
  assert.equal(JSON.stringify(result).includes("new-secret"), false);
  assert.equal(JSON.stringify(result).includes("new-device-secret"), false);
  const saved = f.mockRepository.create.mock.calls[0].arguments[2];
  assert.equal(
    openSso(
      saved.encryptedData,
      key,
      ssoContext(saved.id, f.ownerId, f.projectId),
    ).deviceCode,
    "new-device-secret",
  );
});
test("should reject an unrelated project before registering any AWS client", async (t) => {
  const f = fixture();
  f.mockProjects.assertOwned = async () => {
    throw new Error("not owned");
  };
  const send = t.mock.method(SSOOIDCClient.prototype, "send");
  await assert.rejects(
    f.target.start(f.ownerId, f.projectId, {
      startUrl: f.row.startUrl,
      region: f.row.region,
    }),
    /not owned/,
  );
  assert.equal(send.mock.callCount(), 0);
});
test("should respect the polling gate before exchanging a device code", async (t) => {
  const f = fixture();
  f.mockRepository.claim = async () => null;
  const send = t.mock.method(SSOOIDCClient.prototype, "send");
  assert.deepEqual(await f.target.poll(f.ownerId, f.projectId, f.id), {
    status: "PENDING",
    intervalSeconds: 5,
  });
  assert.equal(send.mock.callCount(), 0);
});
test("should extend the polling interval when AWS requests slow down", async (t) => {
  const f = fixture();
  t.mock.method(SSOOIDCClient.prototype, "send", async () => {
    throw namedError("SlowDownException");
  });
  assert.deepEqual(await f.target.poll(f.ownerId, f.projectId, f.id), {
    status: "PENDING",
    intervalSeconds: 10,
  });
  assert.equal(f.row.intervalSeconds, 10);
  assert.equal(f.row.status, "PENDING");
});
test("should discard device code after successful authorization", async (t) => {
  const f = fixture();
  t.mock.method(SSOOIDCClient.prototype, "send", async () => ({
    accessToken: "access",
    refreshToken: "refresh",
    expiresIn: 3600,
  }));
  assert.equal(
    (await f.target.poll(f.ownerId, f.projectId, f.id)).status,
    "GRANTED",
  );
  const data = openSso(f.row.encryptedData, key, f.context);
  assert.equal(data.deviceCode, undefined);
  assert.equal(data.refreshToken, "refresh");
});
test("should clear denied and expired authorizations", async (t) => {
  const f = fixture();
  t.mock.method(SSOOIDCClient.prototype, "send", async () => {
    throw namedError("AccessDeniedException");
  });
  assert.equal(
    (await f.target.poll(f.ownerId, f.projectId, f.id)).status,
    "DENIED",
  );
  assert.equal(f.row.encryptedData, null);
});
test("should list only AWS-assigned account metadata without leaking tokens", async (t) => {
  const f = fixture("GRANTED");
  t.mock.method(SSOClient.prototype, "send", async () => ({
    accountList: [
      {
        accountId: "123456789012",
        accountName: "Sandbox",
        emailAddress: "private@example.test",
      },
    ],
    nextToken: "next",
  }));
  assert.deepEqual(await f.target.accounts(f.ownerId, f.projectId, f.id), {
    accounts: [{ id: "123456789012", name: "Sandbox" }],
    nextToken: "next",
  });
});
test("should list role names and paginate through the authorized account", async (t) => {
  const f = fixture("GRANTED");
  const send = t.mock.method(SSOClient.prototype, "send", async () => ({
    roleList: [{ roleName: "Developer" }],
    nextToken: "next-role",
  }));
  assert.deepEqual(
    await f.target.roles(f.ownerId, f.projectId, f.id, "123456789012", "page"),
    { roles: ["Developer"], nextToken: "next-role" },
  );
  assert.equal(send.mock.calls[0].arguments[0].input.accountId, "123456789012");
});
test("should renew connected credentials under an exclusive versioned lease", async (t) => {
  const f = fixture("CONNECTED");
  f.data.accessExpiresAt = Date.now() - 1000;
  f.row.encryptedData = sealSso(f.data, key, f.context);
  const refresh = t.mock.method(
    SSOOIDCClient.prototype,
    "send",
    async (command) => {
      assert.equal(command.input.grantType, "refresh_token");
      return {
        accessToken: "renewed-access",
        refreshToken: "rotated-refresh",
        expiresIn: 3600,
      };
    },
  );
  t.mock.method(SSOClient.prototype, "send", async (command) => {
    assert.equal(command.input.accessToken, "renewed-access");
    return { roleCredentials: credentials };
  });
  const result = await f.target.credentials({
    projectId: f.projectId,
    accountId: "123456789012",
    ssoSessionId: f.id,
    ssoRoleName: "Developer",
  });
  assert.equal(result.accessKeyId, "temporary");
  assert.equal(refresh.mock.callCount(), 1);
  assert.equal(
    openSso(f.row.encryptedData, key, f.context).refreshToken,
    "rotated-refresh",
  );
});
test("should require reconnection and clear revoked refresh credentials", async (t) => {
  const f = fixture("CONNECTED");
  f.data.accessExpiresAt = 0;
  f.row.encryptedData = sealSso(f.data, key, f.context);
  t.mock.method(SSOOIDCClient.prototype, "send", async () => {
    throw namedError("InvalidGrantException");
  });
  await assert.rejects(
    f.target.credentials({
      projectId: f.projectId,
      accountId: "123456789012",
      ssoSessionId: f.id,
      ssoRoleName: "Developer",
    }),
    /expirou/,
  );
  assert.equal(f.row.status, "EXPIRED");
  assert.equal(f.row.encryptedData, null);
});
test("should verify the discovered AWS account before binding a connection", async (t) => {
  const f = fixture("GRANTED");
  t.mock.method(SSOClient.prototype, "send", async () => ({
    roleCredentials: credentials,
  }));
  t.mock.method(STSClient.prototype, "send", async () => ({
    Account: "999999999999",
  }));
  await assert.rejects(
    f.target.connect(f.ownerId, f.projectId, f.id, {
      accountId: "123456789012",
      roleName: "Developer",
      region: "sa-east-1",
      confirmStateBucket: true,
    }),
    /não corresponde/,
  );
  assert.equal(f.mockRepository.connect.mock.callCount(), 0);
});
test("should connect the selected account and role without an account password or policy ARN", async (t) => {
  const f = fixture("GRANTED");
  t.mock.method(SSOClient.prototype, "send", async () => ({
    roleCredentials: credentials,
  }));
  t.mock.method(STSClient.prototype, "send", async () => ({
    Account: "123456789012",
  }));
  const result = await f.target.connect(f.ownerId, f.projectId, f.id, {
    accountId: "123456789012",
    roleName: "Developer",
    region: "sa-east-1",
    confirmStateBucket: true,
  });
  assert.equal(result.authMode, "SSO");
  assert.equal(
    f.mockRepository.connect.mock.calls[0].arguments[3].roleName,
    "Developer",
  );
});
test("should resolve SSO sessions instead of requiring an OIDC role ARN", async () => {
  const f = fixture();
  const service = {
    credentials: mock.fn(async () => ({
      accessKeyId: "sso",
      secretAccessKey: "sso-secret",
      sessionToken: "session",
    })),
  };
  const cloud = new DeploymentCloud(
    f.config,
    {
      settings() {
        throw Error("OIDC not configured");
      },
    },
    service,
  );
  const result = await cloud.assume({
    id: f.id,
    projectId: f.projectId,
    accountId: "123456789012",
    region: "sa-east-1",
    roleArn: null,
    oidcIssuer: null,
    bucket: "state",
    authMode: "SSO",
    ssoSessionId: f.id,
    ssoRoleName: "Developer",
  });
  assert.equal(cloud.available(), true);
  assert.equal(result.accessKeyId, "sso");
  assert.equal(service.credentials.mock.callCount(), 1);
});
test("should prepare only the dedicated state bucket after SSO authorization", async (t) => {
  const f = fixture();
  const commands = [];
  const cloud = new DeploymentCloud(
    f.config,
    {},
    { credentials: async () => credentials },
  );
  t.mock.method(STSClient.prototype, "send", async () => ({
    Account: "123456789012",
  }));
  t.mock.method(S3Client.prototype, "send", async (command) => {
    commands.push(command);
    if (command.constructor.name === "HeadBucketCommand")
      throw namedError("NotFound");
    return {};
  });
  await cloud.ensureSsoState({
    id: f.id,
    projectId: f.projectId,
    accountId: "123456789012",
    region: "sa-east-1",
    roleArn: null,
    oidcIssuer: null,
    bucket: "state",
    authMode: "SSO",
    ssoSessionId: f.id,
    ssoRoleName: "Developer",
  });
  assert.equal(
    commands.filter((c) => c.constructor.name === "CreateBucketCommand").length,
    1,
  );
  assert.equal(
    commands.every((c) => c.input.Bucket === "state"),
    true,
  );
  const policy = JSON.parse(
    commands.find((c) => c.constructor.name === "PutBucketPolicyCommand").input
      .Policy,
  );
  assert.equal(
    policy.Statement.some(
      (s) => s.Action === "s3:DeleteBucket" && s.Effect === "Deny",
    ),
    true,
  );
});
