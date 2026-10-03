import "reflect-metadata";
import test from "node:test";
import assert from "node:assert/strict";
import { ScaffoldGenerator } from "../dist/codebase/scaffold-generator.js";
import { CodebasePublisher } from "../dist/codebase/codebase-publisher.js";
import { CodebaseService } from "../dist/codebase/codebase.service.js";
import {
  prepareCodebaseSchema,
  scaffoldFilesSchema,
  scaffoldHash,
} from "../dist/codebase/codebase.contracts.js";
import {
  GitHubApiService,
  GitHubRequestError,
} from "../dist/github/github-api.service.js";
import { GitHubController } from "../dist/github/github.controller.js";
import { GitHubOAuthStateService } from "../dist/github/github-oauth-state.service.js";
import {
  BUNDLE_VERSION,
  checkedBundle,
  terraformBranch,
} from "../dist/codebase/terraform-bundle.js";
import { awsTemplate } from "../dist/terraform/aws-template.js";

const projectId = "00000000-0000-4000-8000-000000000001";
const artifactId = "00000000-0000-4000-8000-000000000002";
const installationId = "00000000-0000-4000-8000-000000000003";
const stack = {
  frontend: "next",
  backend: "hono",
  runtime: "node",
  database: "postgres",
  orm: "prisma",
  auth: "better-auth",
};
const scaffold = [
  { path: "package.json", content: '{"name":"example"}' },
  { path: "README.md", content: "# example" },
];
const tf = [
  ...awsTemplate([{ slug: "amazon-cloudwatch", quantity: 1 }], "s".repeat(64)),
  { path: "infra/terraform/.terraform.lock.hcl", content: "# test lock" },
];
const files = [...scaffold, ...tf];
const recommendationId = "00000000-0000-4000-8000-000000000004";
const alternativeId = "00000000-0000-4000-8000-000000000005";
const terraformValidation = {
  version: BUNDLE_VERSION,
  valid: true,
  scaffoldHash: scaffoldHash(scaffold),
  terraformHash: scaffoldHash(tf),
  planHash: "f".repeat(64),
  recommendationId,
  alternativeId,
  deliveryMode: "INITIAL",
};
const contentHash = scaffoldHash(files);
const context = { purpose: "codebase", projectId, artifactId, contentHash };
const baseSha = "a".repeat(40),
  commitSha = "b".repeat(40),
  treeSha = "c".repeat(40);

test("should generate real Better-T-Stack files with placeholders and without runtime secrets", async () => {
  // Arrange
  const target = new ScaffoldGenerator();
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "infrai-test-secret-that-must-not-be-published";
  try {
    // Act
    const generated = await target.generate("example", stack);
    // Assert
    assert.equal(generated.contentHash, scaffoldHash(generated.files));
    assert.ok(
      generated.files.every((file) => file.content !== "[Binary file]"),
    );
    assert.ok(
      generated.files.some(
        (file) =>
          file.path === "apps/web/src/app/icon.svg" &&
          file.content.startsWith("<svg"),
      ),
    );
    assert.ok(
      generated.files.some((file) => file.path === "apps/web/package.json"),
    );
    assert.ok(
      generated.files.some((file) => file.path === "apps/server/package.json"),
    );
    assert.ok(
      generated.files.some((file) => file.path.endsWith(".env.example")),
    );
    assert.ok(generated.files.every((file) => !/(^|\/)\.env$/.test(file.path)));
    assert.ok(
      generated.files.every(
        (file) => !file.content.includes(process.env.DATABASE_URL),
      ),
    );
    assert.ok(
      generated.files
        .filter((file) => file.path.endsWith(".env.example"))
        .every((file) => !/^BETTER_AUTH_SECRET=.+/m.test(file.content)),
    );
    assert.equal(
      JSON.parse(
        generated.files.find((file) => file.path === "package.json").content,
      ).name,
      "example",
    );
  } finally {
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});

test("should reject an incompatible stack instead of silently switching technologies", async () => {
  // Arrange
  const target = new ScaffoldGenerator();
  // Act / Assert
  await assert.rejects(
    target.generate("example", { ...stack, frontend: "nuxt", backend: "self" }),
    (error) => {
      assert.equal(error.getStatus(), 400);
      assert.equal(error.getResponse().code, "STACK_INCOMPATIBLE");
      return true;
    },
  );
});

test("should reject unsafe paths, duplicate files, runtime envs and arbitrary generator options", () => {
  // Arrange / Act / Assert
  for (const path of [
    "../outside",
    "/tmp/test",
    "a/../b",
    "a\\b",
    ".git/config",
    ".github/workflows/publish.yml",
    ".env",
    "apps/web/.env.local",
    "node_modules/x",
  ]) {
    assert.equal(
      scaffoldFilesSchema.safeParse([...files, { path, content: "bad" }])
        .success,
      false,
      path,
    );
  }
  assert.equal(
    scaffoldFilesSchema.safeParse([...files, files[0]]).success,
    false,
  );
  assert.equal(
    scaffoldFilesSchema.safeParse([
      ...files,
      { path: "apps/web/.env.example", content: "API_KEY=" },
    ]).success,
    true,
  );
  assert.equal(
    prepareCodebaseSchema.safeParse({
      installationId,
      repositoryName: "../existing",
      private: true,
      stack,
    }).success,
    false,
  );
  assert.equal(
    prepareCodebaseSchema.safeParse({
      installationId,
      repositoryName: "example",
      private: true,
      stack,
      addons: ["mcp"],
    }).success,
    false,
  );
  assert.equal(scaffoldHash([...files].reverse()), contentHash);
});

function publicationFixture() {
  const calls = [];
  const checkpoints = [];
  const artifact = {
    id: artifactId,
    projectId,
    installationId,
    repositoryName: "example",
    private: true,
    stack,
    files,
    contentHash,
    status: "READY",
    repositoryId: null,
    repositoryUrl: null,
    baseCommitSha: null,
    terraformValidation,
    installation: {
      ownerId: "owner",
      githubInstallationId: 17n,
      accountId: 23n,
      accountLogin: "example-user",
      status: "ACTIVE",
    },
  };
  const fresh = {
    account: { id: 23, login: "example-user", type: "User" },
    repository_selection: "all",
    suspended_at: null,
    permissions: {
      administration: "write",
      contents: "write",
      pull_requests: "write",
    },
  };
  let remote = null;
  let head = baseSha;
  let failedCompletion = false;
  const mockRepository = {
    get: async (owner, project, id) =>
      owner === "owner" && project === projectId && id === artifactId
        ? structuredClone(artifact)
        : null,
    claim: async () => {
      artifact.status = "PUBLISHING";
      return "lease";
    },
    checkpoint: async (id, lease, data) => {
      checkpoints.push(data);
      if (data.status === "PUBLISHED" && failedCompletion) {
        failedCompletion = false;
        throw new Error("database interrupted");
      }
      Object.assign(artifact, data);
    },
    fail: async (id, lease, code) => {
      artifact.status = "READY";
      artifact.errorCode = code;
    },
  };
  const request = async (path, init = {}) => {
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ path, method, body });
    if (path === "/user") return { id: 23, login: "example-user" };
    if (path === "/user/repos" || path === "/orgs/example-user/repos") {
      remote = {
        id: 41,
        owner: { id: 23, login: "example-user" },
        name: body.name,
        private: body.private,
        archived: false,
        default_branch: "main",
        html_url: "https://github.com/example-user/example",
        description: body.description,
      };
      return structuredClone(remote);
    }
    if (path.startsWith("/user/installations/")) return undefined;
    if (path === "/repos/example-user/example") {
      if (!remote) throw new GitHubRequestError(404);
      return structuredClone(remote);
    }
    if (path.endsWith("/git/ref/heads/main")) return { object: { sha: head } };
    if (path.endsWith(`/git/commits/${baseSha}`))
      return {
        sha: baseSha,
        tree: { sha: "d".repeat(40) },
        parents: [],
        message: "Initial commit",
      };
    if (path.endsWith(`/git/commits/${commitSha}`))
      return {
        sha: commitSha,
        tree: { sha: treeSha },
        parents: [{ sha: baseSha }],
        message: `feat: scaffold application with Better-T-Stack\n\ninfrai-scaffold: ${contentHash}`,
      };
    if (path.includes("/git/trees/") && path.endsWith("?recursive=1"))
      return { truncated: false, tree: [{ path: "README.md", type: "blob" }] };
    if (path.endsWith("/git/trees") && method === "POST")
      return { sha: treeSha };
    if (path.endsWith("/git/commits") && method === "POST")
      return { sha: commitSha };
    if (path.endsWith("/git/refs/heads/main") && method === "PATCH") {
      assert.equal(body.force, false);
      head = body.sha;
      return { object: { sha: head } };
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  };
  const mockApi = {
    exchangeOAuthCode: async () => ({ access_token: "ephemeral-token" }),
    userClient: () => request,
    assertUserCanAccessInstallation: async () => undefined,
    getInstallation: async () => structuredClone(fresh),
  };
  return {
    target: new CodebasePublisher(mockRepository, mockApi),
    artifact,
    calls,
    checkpoints,
    fresh,
    mockRepository,
    mockApi,
    setRemote: (value) => {
      remote = value;
    },
    setFailure: () => {
      failedCompletion = true;
    },
  };
}

test("should publish the reviewed scaffold to the connected personal account without force push", async () => {
  // Arrange
  const { target, calls, checkpoints, artifact } = publicationFixture();
  // Act
  await target.publish("owner", "oauth-code", context);
  // Assert
  assert.deepEqual(calls.find((call) => call.path === "/user/repos").body, {
    name: "example",
    private: true,
    auto_init: true,
    description: `Created by infrAI [scaffold:${artifactId}]`,
  });
  assert.deepEqual(
    calls
      .find(
        (call) => call.path.endsWith("/git/trees") && call.method === "POST",
      )
      .body.tree.map(({ path, content }) => ({ path, content })),
    files,
  );
  assert.equal(artifact.status, "PUBLISHED");
  assert.equal(artifact.commitSha, commitSha);
  assert.ok(
    checkpoints.every(
      (data) =>
        !JSON.stringify(data, (_, value) =>
          typeof value === "bigint" ? value.toString() : value,
        ).includes("ephemeral-token"),
    ),
  );
});

test("should publish to a connected organization using its endpoint", async () => {
  // Arrange
  const { target, fresh, calls } = publicationFixture();
  fresh.account.type = "Organization";
  // Act
  await target.publish("owner", "oauth-code", context);
  // Assert
  assert.ok(
    calls.some(
      (call) =>
        call.path === "/orgs/example-user/repos" && call.method === "POST",
    ),
  );
  assert.ok(calls.every((call) => call.path !== "/user/repos"));
});

test("should include only the new repository in a selected installation", async () => {
  // Arrange
  const { target, fresh, calls } = publicationFixture();
  fresh.repository_selection = "selected";
  // Act
  await target.publish("owner", "oauth-code", context);
  // Assert
  assert.deepEqual(
    calls.filter((call) => call.method === "PUT").map((call) => call.path),
    ["/user/installations/17/repositories/41"],
  );
});

test("should resume after GitHub succeeds but the local completion checkpoint fails", async () => {
  // Arrange
  const { target, setFailure, calls, artifact } = publicationFixture();
  setFailure();
  // Act
  await assert.rejects(
    target.publish("owner", "code", context),
    /database interrupted/,
  );
  await target.publish("owner", "fresh-code", context);
  // Assert
  assert.equal(artifact.status, "PUBLISHED");
  assert.equal(calls.filter((call) => call.path === "/user/repos").length, 1);
  assert.equal(calls.filter((call) => call.method === "PATCH").length, 1);
});

test("should reject another owner, a changed review hash and a changed GitHub account before creation", async () => {
  // Arrange
  const { target, fresh, calls } = publicationFixture();
  // Act / Assert
  await assert.rejects(
    target.publish("another-owner", "code", context),
    (error) => error.getStatus() === 404,
  );
  await assert.rejects(
    target.publish("owner", "code", {
      ...context,
      contentHash: "f".repeat(64),
    }),
    (error) => error.getStatus() === 409,
  );
  fresh.account.id = 999;
  await assert.rejects(
    target.publish("owner", "code", context),
    (error) => error.code === "GITHUB_ACCOUNT_CHANGED",
  );
  assert.ok(calls.every((call) => call.method === "GET"));
});

test("should reject missing permissions before creating a repository", async () => {
  // Arrange
  const { target, fresh, calls, artifact } = publicationFixture();
  fresh.permissions.administration = "read";
  // Act / Assert
  await assert.rejects(
    target.publish("owner", "code", context),
    (error) => error.code === "GITHUB_PERMISSIONS_REQUIRED",
  );
  assert.equal(artifact.errorCode, "GITHUB_PERMISSIONS_REQUIRED");
  assert.ok(calls.every((call) => call.method === "GET"));
});

test("should never overwrite an existing repository with the same name", async () => {
  // Arrange
  const { target, calls, setRemote } = publicationFixture();
  setRemote({
    id: 41,
    owner: { id: 23, login: "example-user" },
    name: "example",
    private: true,
    archived: false,
    default_branch: "main",
    html_url: "https://github.com/example-user/example",
    description: "My existing application",
  });
  // Act / Assert
  await assert.rejects(
    target.publish("owner", "code", context),
    (error) => error.code === "REPOSITORY_CONFLICT",
  );
  assert.ok(calls.every((call) => call.method === "GET"));
});

test("should reject unauthorized installations before generating or saving files", async () => {
  // Arrange
  const target = new CodebaseService(
    { installation: async () => null },
    { get: async () => ({ origin: "GREENFIELD" }) },
    {
      generate: async () => {
        assert.fail("must not generate");
      },
    },
    {},
    {},
  );
  // Act / Assert
  await assert.rejects(
    target.prepare("owner", projectId, {
      installationId,
      repositoryName: "example",
      private: true,
      stack,
    }),
    (error) => error.getStatus() === 404,
  );
});

test("should bind OAuth publication to one exact artifact, owner and hash", async () => {
  // Arrange
  let saved;
  const target = new CodebaseService(
    {
      get: async () => ({
        contentHash,
        status: "READY",
        files,
        terraformValidation,
        installation: { status: "ACTIVE" },
      }),
    },
    {},
    {},
    {
      create: async (owner, context) => {
        saved = { owner, context };
        return "opaque-state";
      },
    },
    { apiPublicUrl: "https://api.example.com" },
  );
  // Act
  const result = await target.startPublication(
    "owner",
    projectId,
    artifactId,
    contentHash,
  );
  // Assert
  assert.deepEqual(saved, { owner: "owner", context });
  assert.equal(
    result.startUrl,
    "https://api.example.com/v1/integrations/github/install/start?state=opaque-state&mode=reconnect",
  );
  await assert.rejects(
    target.startPublication("owner", projectId, artifactId, "f".repeat(64)),
    (error) => error.getStatus() === 409,
  );
});

test("should consume OAuth state once and preserve its publication context", async () => {
  // Arrange
  let consumed = false;
  const target = new GitHubOAuthStateService({
    findOAuthState: async () => ({ context }),
    consumeOAuthState: async () => {
      if (consumed) throw new Error("already consumed");
      consumed = true;
      return "owner";
    },
  });
  // Act
  const result = await target.consumeContext("opaque-state");
  // Assert
  assert.deepEqual(result, { ownerId: "owner", context });
  await assert.rejects(
    target.consumeContext("opaque-state"),
    /already consumed/,
  );
});

test("should handle publication callback with cookie binding and redirect to the owned delivery", async () => {
  // Arrange
  const calls = [];
  const target = new GitHubController(
    { webAppUrl: "https://web.example.com" },
    {},
    { consumeContext: async () => ({ ownerId: "owner", context }) },
    {},
    {
      publish: async (...args) => {
        calls.push(args);
      },
    },
  );
  const response = {
    clearCookie: () => {},
    redirect: (...args) => calls.push(args),
    status: () => response,
    json: () => calls.push("denied"),
  };
  // Act
  await target.callback(
    { state: "opaque", code: "code" },
    { cookies: {} },
    response,
  );
  await target.callback(
    { state: "opaque", code: "code" },
    { cookies: { infrai_github_state: "opaque" } },
    response,
  );
  // Assert
  assert.deepEqual(calls, [
    "denied",
    ["owner", "code", context],
    [302, `https://web.example.com/projetos/${projectId}/codebase?published=1`],
  ]);
});

test("should support GitHub's empty 204 response without trying to parse JSON", async () => {
  // Arrange
  const previous = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, { status: 204 });
  const target = new GitHubApiService({ apiVersion: "2026-03-10" });
  try {
    // Act
    const value = await target.userClient(
      "test-token",
      AbortSignal.timeout(1000),
    )("/user/installations/17/repositories/41", { method: "PUT" });
    // Assert
    assert.equal(value, undefined);
  } finally {
    globalThis.fetch = previous;
  }
});

test("should generate compatible frontend variants, integrated Next API and MongoDB Prisma 6", async () => {
  // Arrange
  const target = new ScaffoldGenerator();
  const variants = [
    { frontend: "nuxt" },
    { frontend: "svelte" },
    { frontend: "react-router" },
    { frontend: "tanstack-router" },
    { backend: "self", runtime: "none" },
    { database: "mongodb" },
  ];
  // Act / Assert
  for (const variant of variants) {
    const result = await target.generate("example", { ...stack, ...variant });
    assert.ok(result.files.every((file) => file.content !== "[Binary file]"));
    assert.equal(result.contentHash, scaffoldHash(result.files));
    assert.equal(
      JSON.parse(
        result.files.find((file) => file.path === "package.json").content,
      ).packageManager,
      "pnpm@10.29.3",
    );
    assert.ok(
      result.files
        .find((file) => file.path === "README.md")
        .content.includes("cp apps/web/.env.example apps/web/.env"),
    );
    if (variant.database === "mongodb")
      assert.equal(
        JSON.parse(
          result.files.find((file) => file.path === "packages/db/package.json")
            .content,
        ).devDependencies.prisma,
        "6.19.3",
      );
  }
});

test("should retain a created repository when selected access is denied and resume after permission approval", async () => {
  // Arrange
  const { target, fresh, mockApi, artifact, calls } = publicationFixture();
  fresh.repository_selection = "selected";
  const original = mockApi.userClient();
  mockApi.userClient = () => async (path, init) => {
    if (init?.method === "PUT") throw new GitHubRequestError(403);
    return original(path, init);
  };
  // Act
  await assert.rejects(
    target.publish("owner", "code", context),
    (error) => error.code === "GITHUB_REPOSITORY_ACCESS_REQUIRED",
  );
  assert.equal(artifact.repositoryId, 41n);
  assert.equal(artifact.status, "READY");
  mockApi.userClient = () => original;
  await target.publish("owner", "fresh-code", context);
  // Assert
  assert.equal(artifact.status, "PUBLISHED");
  assert.equal(calls.filter((call) => call.path === "/user/repos").length, 1);
});

test("should refuse a repository modified before its first scaffold commit", async () => {
  // Arrange
  const { target, mockApi, artifact, calls } = publicationFixture();
  const original = mockApi.userClient();
  mockApi.userClient = () => async (path, init) => {
    if (path.endsWith("?recursive=1"))
      return {
        truncated: false,
        tree: [
          { path: "README.md", type: "blob" },
          { path: "my-work.txt", type: "blob" },
        ],
      };
    return original(path, init);
  };
  // Act / Assert
  await assert.rejects(
    target.publish("owner", "code", context),
    (error) => error.code === "REPOSITORY_CHANGED",
  );
  assert.equal(artifact.errorCode, "REPOSITORY_CHANGED");
  assert.ok(calls.every((call) => call.method !== "PATCH"));
  assert.ok(calls.every((call) => !call.path.endsWith("/git/trees")));
});

test("should avoid any remote operation when another publication holds the lease", async () => {
  // Arrange
  const { target, mockRepository, calls } = publicationFixture();
  mockRepository.claim = async () => {
    throw new Error("publication in progress");
  };
  // Act / Assert
  await assert.rejects(
    target.publish("owner", "code", context),
    /publication in progress/,
  );
  assert.deepEqual(calls, []);
});

test("should return to the delivery without publishing when OAuth is cancelled", async () => {
  // Arrange
  const calls = [];
  const target = new GitHubController(
    { webAppUrl: "https://web.example.com" },
    {},
    { consumeContext: async () => ({ ownerId: "owner", context }) },
    {},
    { publish: async () => assert.fail("must not publish") },
  );
  const response = {
    clearCookie: () => {},
    redirect: (...args) => calls.push(args),
  };
  // Act
  await target.callback(
    { state: "opaque", error: "access_denied" },
    { cookies: { infrai_github_state: "opaque" } },
    response,
  );
  // Assert
  assert.deepEqual(calls, [
    [
      302,
      `https://web.example.com/projetos/${projectId}/codebase?publication=cancelled`,
    ],
  ]);
});

test("should block publication of a scaffold that has no validated Terraform", async () => {
  // Arrange
  const { target, artifact, calls } = publicationFixture();
  artifact.terraformValidation = null;
  // Act / Assert
  await assert.rejects(
    target.publish("owner", "code", context),
    (error) => error.getStatus() === 409,
  );
  assert.deepEqual(calls, []);
});

test("should block publication while Terraform generation is still running", async () => {
  // Arrange
  const { target, artifact, calls } = publicationFixture();
  artifact.status = "GENERATING";
  // Act / Assert
  await assert.rejects(
    target.publish("owner", "code", context),
    (error) => error.getStatus() === 409,
  );
  assert.deepEqual(calls, []);
});

test("should reject a changed Terraform file even when the overall artifact hash was updated", async () => {
  // Arrange
  const modified = files.map((file) =>
    file.path === "infra/terraform/cloudwatch.tf"
      ? { ...file, content: "changed" }
      : file,
  );
  // Act / Assert
  assert.throws(
    () => checkedBundle(modified, terraformValidation),
    (error) => error.getStatus() === 409,
  );
});

test("should add only Terraform through a draft PR for a previously published codebase", async () => {
  // Arrange
  const { artifact, mockRepository, mockApi, calls, setRemote } =
    publicationFixture();
  setRemote({
    id: 41,
    owner: { id: 23 },
    archived: false,
    permissions: { push: true },
  });
  artifact.repositoryId = 41n;
  artifact.commitSha = baseSha;
  artifact.defaultBranch = "main";
  artifact.terraformValidation = {
    ...terraformValidation,
    deliveryMode: "TERRAFORM_PR",
  };
  let publication;
  const target = new CodebasePublisher(mockRepository, mockApi, {
    publish: async (input) => {
      publication = input;
      return {
        url: "https://github.com/example-user/example/pull/1",
        number: 1,
        headSha: commitSha,
      };
    },
  });
  // Act
  await target.publish("owner", "code", context);
  // Assert
  assert.deepEqual(publication.files, tf);
  assert.equal(publication.baseSha, baseSha);
  assert.equal(publication.headBranch, terraformBranch(contentHash));
  assert.equal(
    artifact.pullRequestUrl,
    "https://github.com/example-user/example/pull/1",
  );
  assert.equal(artifact.commitSha, baseSha);
  assert.ok(calls.every((call) => call.method === "GET"));
});
