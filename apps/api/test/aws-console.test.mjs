import "reflect-metadata";
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import {
  randomUUID,
  randomBytes,
  generateKeyPairSync,
  createPublicKey,
} from "node:crypto";
import { Readable } from "node:stream";
import { jwtVerify } from "jose";
import { SigninClient, CreateOAuth2TokenCommand } from "@aws-sdk/client-signin";
import { IAMClient } from "@aws-sdk/client-iam";
import { STSClient } from "@aws-sdk/client-sts";
import {
  ConsoleService,
  signinWithDpop,
} from "../dist/deployments/console.service.js";
import {
  sealConsole,
  openConsole,
  consoleContext,
  consoleAuthorizationUrl,
  parseConsoleCode,
  CONSOLE_CLIENT_ID,
  CONSOLE_BASE,
  ADMINISTRATOR_ACCESS_ARN,
  ConsoleCodeError,
} from "../dist/deployments/console.contracts.js";

const key = Buffer.alloc(32, 24),
  issuer = "https://infrai.example.test/v1/deployments/oidc";
const privateKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();
const credentials = {
  accessKeyId: "temporary-key",
  secretAccessKey: "temporary-secret",
  sessionToken: "temporary-session",
};
function fixture(stage = "PENDING") {
  const id = randomUUID(),
    ownerId = randomUUID(),
    projectId = randomUUID();
  const data =
    stage === "PENDING"
      ? {
          stage,
          state: randomUUID(),
          verifier: randomBytes(48).toString("base64url"),
          privateKey,
        }
      : {
          stage,
          accountId: "123456789012",
          identityArn: "arn:aws:iam::123456789012:root",
          credentials,
        };
  const row = {
    id,
    ownerId,
    projectId,
    region: "us-east-1",
    status: stage,
    expiresAt: new Date(Date.now() + 600000),
    encryptedData: sealConsole(
      data,
      key,
      consoleContext(id, ownerId, projectId),
    ),
    connectionId: null,
  };
  const repository = {
    create: mock.fn(async (_o, _p, input) => input),
    owned: mock.fn(async () => row),
    claim: mock.fn(async () => "lease"),
    update: mock.fn(async (_id, _lease, input) => Object.assign(row, input)),
    release: mock.fn(async () => {}),
    expire: mock.fn(async () =>
      Object.assign(row, { status: "EXPIRED", encryptedData: null }),
    ),
    cancel: mock.fn(async () => ({ count: 1 })),
    connection: mock.fn(async (_o, _p, _id, _l, input) => ({
      id,
      projectId,
      accountId: input.accountId,
      region: input.region,
      roleArn: `arn:aws:iam::${input.accountId}:role/infrai-${id}`,
      oidcIssuer: input.issuer,
      executionPolicyArn: input.policyArn,
      bucket: `infrai-state-${input.accountId}-${id}`,
      authMode: "OIDC",
      onboardingMethod: "CONSOLE",
    })),
  };
  const projects = { assertOwned: mock.fn(async () => ({ id: projectId })) },
    deployments = {
      connection: mock.fn(async () => ({
        authMode: "OIDC",
        onboardingMethod: "CONSOLE",
        verifiedAt: null,
        accountId: "123456789012",
      })),
      verifyConnection: mock.fn(async () => {}),
    },
    cloud = {
      settings: () => ({ key }),
      oidcIssuer: () => issuer,
      prepareState: mock.fn(async () => {}),
      verify: mock.fn(async () => {}),
    };
  const target = new ConsoleService(
    { get: () => "true" },
    repository,
    projects,
    deployments,
    cloud,
  );
  return {
    id,
    ownerId,
    projectId,
    data,
    row,
    repository,
    projects,
    deployments,
    cloud,
    target,
  };
}
const pasted = (state, code = "authorization-code") =>
  Buffer.from(new URLSearchParams({ state, code }).toString()).toString(
    "base64",
  );
const named = (name) => {
  const error = new Error("provider details omitted");
  error.name = name;
  return error;
};

test("should construct the documented remote console flow with PKCE and state", () => {
  const f = fixture();
  const url = new URL(consoleAuthorizationUrl(f.data.verifier, f.data.state));
  assert.equal(url.hostname, "us-east-1.signin.aws.amazon.com");
  assert.equal(url.searchParams.get("client_id"), CONSOLE_CLIENT_ID);
  assert.equal(url.searchParams.get("code_challenge_method"), "SHA-256");
  assert.equal(url.searchParams.get("state"), f.data.state);
  assert.equal(url.searchParams.get("code_challenge").length, 43);
  assert.equal(
    parseConsoleCode(pasted(f.data.state), f.data.state),
    "authorization-code",
  );
  assert.throws(() => parseConsoleCode(pasted(randomUUID()), f.data.state));
});
test("should reject duplicate state, missing code and malformed pasted values", () => {
  const state = randomUUID();
  for (const raw of [
    "not a code",
    Buffer.from(`state=${state}&state=${state}&code=a`).toString("base64"),
    Buffer.from(`state=${state}`).toString("base64"),
  ]) {
    assert.throws(() => parseConsoleCode(raw, state));
  }
});
test("should accept a complete AWS code copied with whitespace and line wrapping", () => {
  // Arrange
  const state = randomUUID(),
    code = "opaque+code/with=padding",
    target = parseConsoleCode;
  const encoded = pasted(state, code);
  const wrapped = ` \t${encoded.match(/.{1,24}/g).join("\r\n ")}\n`;

  // Act
  const result = target(wrapped, state);

  // Assert
  assert.equal(result, code);
  assert.equal(
    target(
      Buffer.from(new URLSearchParams({ state, code }).toString()).toString(
        "base64url",
      ),
      state,
    ),
    code,
  );
});
test("should accept the AWS confirmation URL while preserving the session and opaque code", () => {
  // Arrange
  const state = randomUUID(),
    code = "opaque+code/with=padding";
  const url = `${CONSOLE_BASE}/v1/sessions/confirmation?${new URLSearchParams({ state, code })}`;
  const target = parseConsoleCode;

  // Act
  const result = target(url, state);

  // Assert
  assert.equal(result, code);
});
test("should preserve long opaque authorization codes like the official remote CLI parser", () => {
  // Arrange
  const state = randomUUID(),
    code = "synthetic." + "a".repeat(2000);
  const value = pasted(state, code),
    target = parseConsoleCode;
  const url = `${CONSOLE_BASE}/v1/sessions/confirmation?${new URLSearchParams({ state, code })}`;

  // Act / Assert
  assert.ok(value.length < 4096);
  assert.equal(target(value, state), code);
  assert.equal(target(url, state), code);
  assert.throws(() => target(value, randomUUID()), {
    code: "CONSOLE_STATE_MISMATCH",
  });
});
test("should classify malformed envelopes without retaining code or state values", () => {
  // Arrange
  const state = randomUUID(),
    target = parseConsoleCode;
  const value = Buffer.from("code=synthetic-secret").toString("base64");

  // Act / Assert
  assert.throws(
    () => target(value, state),
    (error) => {
      assert.equal(error.reason, "PARAMETERS");
      assert.equal(error.decodedCodeLength, "synthetic-secret".length);
      assert.equal(JSON.stringify(error).includes("synthetic-secret"), false);
      assert.equal(JSON.stringify(error).includes(state), false);
      return true;
    },
  );
  assert.throws(() => target("invalid!", state), { reason: "BASE64" });
});
test("should distinguish codes belonging to another login without exposing either state", () => {
  // Arrange
  const state = randomUUID(),
    otherState = randomUUID();
  const params = new URLSearchParams({
    state: otherState,
    code: "synthetic-secret",
  });
  const target = parseConsoleCode;

  // Act / Assert
  for (const value of [
    pasted(otherState),
    `${CONSOLE_BASE}/v1/sessions/confirmation?${params}`,
  ]) {
    assert.throws(() => target(value, state), {
      name: "ConsoleCodeError",
      message: "CONSOLE_STATE_MISMATCH",
      code: "CONSOLE_STATE_MISMATCH",
    });
  }
});
test("should reject foreign URLs, missing state, duplicate parameters and malformed envelopes", () => {
  // Arrange
  const state = randomUUID(),
    target = parseConsoleCode;
  const params = new URLSearchParams({ state, code: "synthetic-secret" });
  const values = [
    `https://example.test/v1/sessions/confirmation?${params}`,
    `https://us-east-1.signin.aws.amazon.com.example.test/v1/sessions/confirmation?${params}`,
    `${CONSOLE_BASE}/v1/authorize?${params}`,
    `https://user@us-east-1.signin.aws.amazon.com/v1/sessions/confirmation?${params}`,
    `${CONSOLE_BASE}/v1/sessions/confirmation?${params}#fragment`,
    `${CONSOLE_BASE}/v1/sessions/confirmation?code=synthetic-secret`,
    `${CONSOLE_BASE}/v1/sessions/confirmation?${params}&code=another`,
    `${CONSOLE_BASE}/v1/sessions/confirmation?${params}&state=${state}`,
    Buffer.from(`state=&code=synthetic-secret`).toString("base64"),
    " ",
    "a".repeat(4097),
    pasted(state) + "!",
  ];

  // Act / Assert
  for (const value of values) {
    assert.throws(() => target(value, state), ConsoleCodeError);
  }
});
test("should keep PKCE, DPoP and console credentials encrypted and owner-bound", () => {
  const f = fixture();
  assert.deepEqual(
    openConsole(
      f.row.encryptedData,
      key,
      consoleContext(f.id, f.ownerId, f.projectId),
    ),
    f.data,
  );
  assert.throws(() =>
    openConsole(
      f.row.encryptedData,
      key,
      consoleContext(f.id, randomUUID(), f.projectId),
    ),
  );
  assert.equal(f.row.encryptedData.includes("PRIVATE KEY"), false);
});
test("should start without account ID, AWS password or an IAM Identity Center portal", async () => {
  const f = fixture();
  const result = await f.target.start(f.ownerId, f.projectId);
  assert.equal(
    new URL(result.authorizationUrl).hostname,
    "us-east-1.signin.aws.amazon.com",
  );
  assert.equal(Object.hasOwn(result, "accountId"), false);
  assert.equal(JSON.stringify(result).includes("PRIVATE KEY"), false);
  assert.equal(f.projects.assertOwned.mock.callCount(), 1);
});
test("should bind new login to an owned pending console connection only", async () => {
  const f = fixture();
  f.deployments.connection = async () => ({
    authMode: "OIDC",
    onboardingMethod: "MANUAL",
    verifiedAt: null,
  });
  await assert.rejects(
    f.target.start(f.ownerId, f.projectId, randomUUID()),
    /não precisa/,
  );
  assert.equal(f.repository.create.mock.callCount(), 0);
});
test("should send DPoP proof through the real SDK without SigV4 operator credentials", async () => {
  const client = signinWithDpop(privateKey);
  const authorizationCode = "synthetic." + "a".repeat(2000);
  let request;
  client.config.requestHandler = {
    handle: async (r) => {
      request = r;
      return {
        response: {
          statusCode: 200,
          headers: { "content-type": "application/json" },
          body: Readable.from([
            JSON.stringify({
              accessToken: credentials,
              expiresIn: 900,
              refreshToken: "discard",
              tokenType: "aws_sigv4",
            }),
          ]),
        },
      };
    },
  };
  const result = await client.send(
    new CreateOAuth2TokenCommand({
      tokenInput: {
        clientId: CONSOLE_CLIENT_ID,
        grantType: "authorization_code",
        code: authorizationCode,
        codeVerifier: "test",
      },
    }),
  );
  assert.equal(result.tokenOutput.accessToken.accessKeyId, "temporary-key");
  assert.equal(request.headers.authorization, undefined);
  assert.equal(JSON.parse(request.body).code, authorizationCode);
  const { payload, protectedHeader } = await jwtVerify(
    request.headers.DPoP,
    createPublicKey(privateKey),
  );
  assert.equal(payload.htm, "POST");
  assert.equal(payload.htu, "https://us-east-1.signin.aws.amazon.com/v1/token");
  assert.equal(protectedHeader.typ, "dpop+jwt");
  assert.equal(Object.hasOwn(protectedHeader.jwk, "d"), false);
});
test("should reject a code from another login before calling AWS", async (t) => {
  const f = fixture();
  const send = t.mock.method(SigninClient.prototype, "send");
  await assert.rejects(
    f.target.exchange(f.ownerId, f.projectId, f.id, pasted(randomUUID())),
    (error) => {
      assert.equal(error.getStatus(), 400);
      assert.equal(error.getResponse().code, "CONSOLE_STATE_MISMATCH");
      assert.match(error.message, /outro login/);
      return true;
    },
  );
  assert.equal(send.mock.callCount(), 0);
  assert.equal(f.repository.claim.mock.callCount(), 0);
});
test("should explain malformed pasted codes without consuming the pending login or contacting AWS", async (t) => {
  // Arrange
  const f = fixture(),
    target = f.target;
  const send = t.mock.method(SigninClient.prototype, "send");

  // Act / Assert
  await assert.rejects(
    target.exchange(f.ownerId, f.projectId, f.id, "not a complete code"),
    (error) => {
      assert.equal(error.getStatus(), 400);
      assert.equal(error.getResponse().code, "INVALID_CONSOLE_CODE_FORMAT");
      assert.match(error.message, /código completo/);
      return true;
    },
  );
  assert.equal(send.mock.callCount(), 0);
  assert.equal(f.repository.claim.mock.callCount(), 0);
  assert.equal(f.repository.expire.mock.callCount(), 0);
});
test("should discover the account from signed AWS credentials and discard refresh material", async (t) => {
  const f = fixture();
  const send = t.mock.method(SigninClient.prototype, "send", async () => ({
    tokenOutput: {
      accessToken: credentials,
      expiresIn: 900,
      refreshToken: "must-discard",
      idToken: "must-discard",
    },
  }));
  t.mock.method(STSClient.prototype, "send", async () => ({
    Account: "123456789012",
    Arn: "arn:aws:iam::123456789012:root",
  }));
  const result = await f.target.exchange(
    f.ownerId,
    f.projectId,
    f.id,
    pasted(f.data.state)
      .match(/.{1,24}/g)
      .join("\r\n"),
  );
  assert.equal(
    send.mock.calls[0].arguments[0].input.tokenInput.code,
    "authorization-code",
  );
  assert.equal(result.accountId, "123456789012");
  assert.equal(JSON.stringify(result).includes("temporary-secret"), false);
  const stored = openConsole(
    f.row.encryptedData,
    key,
    consoleContext(f.id, f.ownerId, f.projectId),
  );
  assert.equal(stored.stage, "GRANTED");
  assert.equal(Object.hasOwn(stored, "refreshToken"), false);
  assert.equal(Object.hasOwn(stored, "privateKey"), false);
  assert.equal(Object.hasOwn(stored, "verifier"), false);
});
test("should expire a denied or already consumed AWS code without exposing provider details", async (t) => {
  const f = fixture();
  t.mock.method(SigninClient.prototype, "send", async () => {
    throw named("AccessDeniedException");
  });
  await assert.rejects(
    f.target.exchange(f.ownerId, f.projectId, f.id, pasted(f.data.state)),
    /não aceitou/,
  );
  assert.equal(f.row.encryptedData, null);
});
test("should list policy names for selection without returning console credentials", async (t) => {
  const f = fixture("GRANTED");
  t.mock.method(IAMClient.prototype, "send", async () => ({
    Policies: [
      {
        Arn: "arn:aws:iam::123456789012:policy/Deploy",
        PolicyName: "Deploy",
        IsAttachable: true,
      },
    ],
    IsTruncated: true,
    Marker: "next",
  }));
  assert.deepEqual(
    await f.target.policies(f.ownerId, f.projectId, f.id, "Local"),
    {
      policies: [
        { arn: "arn:aws:iam::123456789012:policy/Deploy", name: "Deploy" },
      ],
      marker: "next",
    },
  );
});
test("should require explicit delegation consent before any IAM setup", async (t) => {
  const f = fixture("GRANTED");
  const send = t.mock.method(IAMClient.prototype, "send");
  await assert.rejects(
    f.target.connect(f.ownerId, f.projectId, f.id, {
      executionPolicyArn: "arn:aws:iam::123456789012:policy/Deploy",
      region: "sa-east-1",
      confirmDelegation: false,
    }),
    /Confirme/,
  );
  assert.equal(send.mock.callCount(), 0);
});
test("should require account-wide access consent before attaching the administrator preset", async (t) => {
  // Arrange
  const { target, ownerId, projectId, id } = fixture("GRANTED");
  const send = t.mock.method(IAMClient.prototype, "send");
  // Act / Assert
  await assert.rejects(
    target.connect(ownerId, projectId, id, {
      executionPolicyArn: ADMINISTRATOR_ACCESS_ARN,
      region: "sa-east-1",
      confirmDelegation: true,
    }),
    { status: 400 },
  );
  assert.equal(send.mock.callCount(), 0);
});
test("should refuse policies belonging to a different AWS account", async (t) => {
  const f = fixture("GRANTED");
  const send = t.mock.method(IAMClient.prototype, "send");
  await assert.rejects(
    f.target.connect(f.ownerId, f.projectId, f.id, {
      executionPolicyArn: "arn:aws:iam::999999999999:policy/Deploy",
      region: "sa-east-1",
      confirmDelegation: true,
    }),
    /desta conta/,
  );
  assert.equal(send.mock.callCount(), 0);
});
test("should prepare only the consented OIDC role and state then erase console access", async (t) => {
  const f = fixture("GRANTED"),
    calls = [],
    policyArn = ADMINISTRATOR_ACCESS_ARN;
  t.mock.method(IAMClient.prototype, "send", async (command) => {
    calls.push(command);
    switch (command.constructor.name) {
      case "GetPolicyCommand":
        return { Policy: { Arn: policyArn, IsAttachable: true } };
      case "GetOpenIDConnectProviderCommand":
      case "GetRoleCommand":
        throw named("NoSuchEntityException");
      default:
        return {};
    }
  });
  const result = await f.target.connect(f.ownerId, f.projectId, f.id, {
    executionPolicyArn: policyArn,
    region: "sa-east-1",
    confirmDelegation: true,
    confirmAdministratorAccess: true,
  });
  assert.equal(result.id, f.id);
  assert.equal(f.cloud.prepareState.mock.callCount(), 1);
  assert.equal(f.cloud.verify.mock.callCount(), 1);
  assert.equal(f.row.encryptedData, null);
  const role = calls.find((c) => c.constructor.name === "CreateRoleCommand");
  const attach = calls.find(
    (c) => c.constructor.name === "AttachRolePolicyCommand",
  );
  assert.deepEqual(attach.input, {
    RoleName: `infrai-${f.id}`,
    PolicyArn: policyArn,
  });
  const trust = JSON.parse(role.input.AssumeRolePolicyDocument);
  assert.equal(trust.Statement[0].Action, "sts:AssumeRoleWithWebIdentity");
  assert.equal(
    trust.Statement[0].Condition.StringEquals[
      "infrai.example.test/v1/deployments/oidc:sub"
    ],
    `infrai:project:${f.projectId}:connection:${f.id}`,
  );
  const inline = calls.find(
    (c) => c.constructor.name === "PutRolePolicyCommand",
  );
  assert.equal(inline.input.PolicyDocument.includes("Fn::Sub"), false);
  assert.equal(inline.input.PolicyDocument.includes("AWS::AccountId"), false);
  assert.equal(
    calls.some((c) => c.constructor.name.includes("User")),
    false,
  );
});
test("should not overwrite an unrelated IAM role on a name collision", async (t) => {
  const f = fixture("GRANTED"),
    policyArn = "arn:aws:iam::123456789012:policy/Deploy";
  t.mock.method(IAMClient.prototype, "send", async (command) =>
    command.constructor.name === "GetPolicyCommand"
      ? { Policy: { Arn: policyArn } }
      : command.constructor.name === "GetRoleCommand"
        ? { Role: { Tags: [] } }
        : {},
  );
  await assert.rejects(
    f.target.connect(f.ownerId, f.projectId, f.id, {
      executionPolicyArn: policyArn,
      region: "sa-east-1",
      confirmDelegation: true,
    }),
    /não pertence/,
  );
  assert.equal(f.cloud.prepareState.mock.callCount(), 0);
  assert.notEqual(f.row.encryptedData, null);
});
