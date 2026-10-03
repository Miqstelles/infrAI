import "reflect-metadata";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { ValidationPipe } from "@nestjs/common";
import { GitHubCallbackQueryDto } from "../dist/github/dto/github-callback-query.dto.js";
import {
  GitHubApiService,
  GitHubRequestError,
} from "../dist/github/github-api.service.js";
import { GitHubIntegrationService } from "../dist/github/github-integration.service.js";
import { GitHubRepository } from "../dist/github/github.repository.js";
import { ProjectsRepository } from "../dist/projects/projects.repository.js";
import { GitHubController } from "../dist/github/github.controller.js";

const installation = {
  id: 202,
  account: { id: 77, login: "example", type: "User" },
  repository_selection: "selected",
  permissions: { contents: "read" },
  created_at: "2026-01-01T00:00:00Z",
  suspended_at: null,
};
const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();
const config = {
  apiPublicUrl: "https://api.example.com",
  require: (name) =>
    ({
      GITHUB_APP_ID: "123",
      GITHUB_CLIENT_ID: "test-client",
      GITHUB_APP_PRIVATE_KEY_BASE64: Buffer.from(privateKey).toString("base64"),
    })[name],
  apiVersion: "2026-03-10",
};

function validateCallback(query) {
  const pipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return pipe.transform(query, {
    type: "query",
    metatype: GitHubCallbackQueryDto,
  });
}

test("strict callback validation accepts GitHub's OAuth issuer", async () => {
  const query = await validateCallback({
    code: "oauth-code",
    state: "state",
    iss: "https://github.com/login/oauth",
    installation_id: "202",
    setup_action: "install",
  });
  assert.equal(query.iss, "https://github.com/login/oauth");
  assert.equal(query.installation_id, 202);
});

test("callback without issuer or installation ID remains compatible with reconnection", async () => {
  const query = await validateCallback({ code: "oauth-code", state: "state" });
  assert.equal(query.code, "oauth-code");
  assert.equal(query.iss, undefined);
  assert.equal(query.installation_id, undefined);
});

test("callback rejects another issuer and repeated issuer parameters", async () => {
  for (const iss of [
    "https://example.com",
    "https://github.com/login/oauth.attacker.test",
    ["https://github.com/login/oauth"],
  ]) {
    await assert.rejects(
      validateCallback({ code: "oauth-code", state: "state", iss }),
      (error) => {
        assert.equal(error.getStatus(), 400);
        assert.ok(
          error
            .getResponse()
            .message.some((message) => message.startsWith("iss ")),
        );
        return true;
      },
    );
  }
});

test("callback still rejects unknown properties", async () => {
  await assert.rejects(
    validateCallback({
      code: "oauth-code",
      state: "state",
      unexpected: "value",
    }),
    (error) => {
      assert.deepEqual(error.getResponse().message, [
        "property unexpected should not exist",
      ]);
      return true;
    },
  );
});

test("callback still requires the OAuth state", async () => {
  await assert.rejects(
    validateCallback({
      code: "oauth-code",
      iss: "https://github.com/login/oauth",
    }),
    (error) => {
      assert.ok(error.getResponse().message.includes("state must be a string"));
      return true;
    },
  );
});

test("missing installation token returns a reconnection error, not an empty repository list", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("{}", { status: 404 }),
  );
  await assert.rejects(
    new GitHubApiService(config).listRepositories(101),
    (error) => {
      assert.equal(error.getStatus(), 409);
      assert.equal(error.getResponse().code, "GITHUB_INSTALLATION_UNAVAILABLE");
      return true;
    },
  );
});

test("403 is preserved and is not mislabeled as an uninstalled App", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("{}", { status: 403 }),
  );
  await assert.rejects(
    new GitHubApiService(config).listRepositories(101),
    (error) =>
      error instanceof GitHubRequestError && error.upstreamStatus === 403,
  );
});

test("authorized installation with zero repositories returns a genuine empty result", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) =>
    Response.json(
      url.endsWith("access_tokens")
        ? { token: "test-token" }
        : { repositories: [] },
    ),
  );
  assert.deepEqual(
    await new GitHubApiService(config).listRepositories(202),
    [],
  );
});

test("reconnection paginates installations using the user's OAuth token", async (t) => {
  const pages = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.headers.Authorization, "Bearer user-token");
    pages.push(url);
    return Response.json({
      installations: pages.length === 1 ? Array(100).fill(installation) : [],
    });
  });
  assert.equal(
    (await new GitHubApiService(config).listUserInstallations("user-token"))
      .length,
    100,
  );
  assert.equal(
    pages[1],
    "https://api.github.com/user/installations?per_page=100&page=2",
  );
});

function fixture({ installations = [installation], otherOwner = false } = {}) {
  const writes = [];
  const prisma = {
    gitHubInstallation: {
      findUnique: async () => (otherOwner ? { ownerId: "another-user" } : null),
      upsert: async (args) => {
        writes.push(["save", args]);
        return { id: "new-local-id", accountLogin: args.create.accountLogin };
      },
      updateMany: async (args) => {
        writes.push(["retire", args]);
        return { count: 1 };
      },
    },
    repositoryConnection: {
      updateMany: async (args) => {
        writes.push(["disconnect", args]);
        return { count: 1 };
      },
    },
    $transaction: async (callback) => callback(prisma),
  };
  const api = {
    exchangeOAuthCode: async (code) => {
      assert.equal(code, "oauth-code");
      return { access_token: "user-token" };
    },
    listUserInstallations: async (token) => {
      assert.equal(token, "user-token");
      return installations;
    },
    assertUserCanAccessInstallation: async () => {},
    getInstallation: async () => installation,
  };
  return {
    target: new GitHubIntegrationService(
      new GitHubRepository(prisma),
      api,
      new ProjectsRepository(prisma),
    ),
    writes,
    api,
  };
}

test("reconnection saves the current ID and retires only older IDs for the same account and owner", async () => {
  const { target, writes } = fixture();
  assert.deepEqual(await target.reconnect("owner", "oauth-code"), {
    installationId: "new-local-id",
    accountLogin: "example",
  });
  assert.deepEqual(writes[0][1].where, {
    githubInstallationId: 202n,
    ownerId: "owner",
  });
  assert.deepEqual(writes[1][1].where, {
    installation: {
      ownerId: "owner",
      accountId: 77n,
      githubInstallationId: { not: 202n },
    },
    disconnectedAt: null,
  });
  assert.deepEqual(writes[2][1].where, {
    ownerId: "owner",
    accountId: 77n,
    githubInstallationId: { not: 202n },
    status: { not: "REMOVED" },
  });
  assert.equal(writes[2][1].data.status, "REMOVED");
  assert.equal(
    Object.values(writes[0][1].update).includes("user-token"),
    false,
  );
});

test("no active installation leaves persisted links unchanged", async () => {
  for (const installations of [
    [],
    [{ ...installation, suspended_at: "2026-01-02T00:00:00Z" }],
  ]) {
    const { target, writes } = fixture({ installations });
    await assert.rejects(
      target.reconnect("owner", "oauth-code"),
      (error) => error.getStatus() === 400,
    );
    assert.deepEqual(writes, []);
  }
});

test("reconnection never takes an installation already linked to another user", async () => {
  const { target, writes } = fixture({ otherOwner: true });
  await assert.rejects(
    target.reconnect("owner", "oauth-code"),
    (error) => error.getStatus() === 400,
  );
  assert.deepEqual(writes, []);
});

test("installation callback cannot persist before verifying user access", async () => {
  const { target, writes, api } = fixture();
  api.assertUserCanAccessInstallation = async () => {
    throw new Error("access denied");
  };
  await assert.rejects(
    target.finishInstallation("owner", "oauth-code", 202),
    /access denied/,
  );
  assert.deepEqual(writes, []);
});

test("OAuth callback without installation_id uses reconnection and still requires the state cookie", async () => {
  const calls = [];
  const target = new GitHubController(
    { webAppUrl: "https://web.example.com" },
    {},
    {
      consumeContext: async () => {
        calls.push("consume");
        return { ownerId: "owner", context: null };
      },
    },
    {
      reconnect: async (owner, code) => {
        calls.push([owner, code]);
        return { accountLogin: "example" };
      },
    },
  );
  const response = {
    status: (status) => {
      calls.push(status);
      return response;
    },
    json: () => {},
    clearCookie: () => {},
    redirect: (status, url) => calls.push([status, url]),
  };
  await target.callback(
    { state: "state", code: "oauth-code" },
    { cookies: {} },
    response,
  );
  assert.deepEqual(calls, [401]);
  calls.length = 0;
  await target.callback(
    { state: "state", code: "oauth-code" },
    { cookies: { infrai_github_state: "state" } },
    response,
  );
  assert.deepEqual(calls, [
    "consume",
    ["owner", "oauth-code"],
    [
      302,
      "https://web.example.com/integracoes/github/callback?account=example",
    ],
  ]);
});
