import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  eligibleSource,
  sanitizeSource,
} from "../dist/source/source-policy.js";
import { SourceService } from "../dist/source/source.service.js";
import { awsTemplate, digest } from "../dist/terraform/aws-template.js";
import { GitHubPublisher } from "../dist/terraform/github-publisher.js";
import { GitHubRequestError } from "../dist/github/github-api.service.js";
import { TerraformService } from "../dist/terraform/terraform.service.js";
import { TerraformController } from "../dist/terraform/terraform.controller.js";
import { validArtifactFiles } from "../dist/terraform/artifact-files.js";

const sha = "a".repeat(40);
const treeSha = "b".repeat(40);
const headSha = "c".repeat(40);
const id = "d62cc6ad-04e6-4c91-a817-efdfd4b90fcb";
const branch = `infrai/terraform-${id}`;
const files = awsTemplate(
  [
    { slug: "amazon-ec2", quantity: 1 },
    { slug: "amazon-rds-postgresql", quantity: 1 },
    { slug: "amazon-s3", quantity: 20 },
    { slug: "amazon-cloudwatch", quantity: 1 },
  ],
  sha,
);
const publication = {
  installationId: 1,
  repositoryId: 2,
  owner: "owner",
  repo: "repo",
  branch: "main",
  baseSha: sha,
  headBranch: branch,
  files,
  contentHash: digest(files),
};
const pull = {
  number: 42,
  html_url: "https://github.com/owner/repo/pull/42",
  head: { sha: headSha, ref: branch, repo: { id: 2 } },
  base: { ref: "main" },
};

for (const path of [
  ".env",
  ".env.example",
  "src/credentials.ts",
  "secrets/package.json",
  "node_modules/package.json",
  "../package.json",
  "fixtures/app.controller.ts",
  "terraform.tfstate",
  ".github/secrets.json",
]) {
  test(`should not read sensitive or excluded source path ${path}`, () => {
    assert.equal(
      eligibleSource({ path, type: "blob", mode: "100644", size: 30 }),
      false,
    );
  });
}
test("should ignore symlinks and oversized source files", () => {
  assert.equal(
    eligibleSource({
      path: "package.json",
      type: "blob",
      mode: "120000",
      size: 30,
    }),
    false,
  );
  assert.equal(
    eligibleSource({
      path: "package.json",
      type: "blob",
      mode: "100644",
      size: 256001,
    }),
    false,
  );
  assert.equal(
    eligibleSource({
      path: "apps/api/package.json",
      type: "blob",
      mode: "100644",
      size: 200,
    }),
    true,
  );
});
test("should expose dependency names only and redact code secrets", () => {
  const actual = sanitizeSource(
    "package.json",
    JSON.stringify({
      scripts: { start: "SECRET" },
      dependencies: { next: "https://token@registry" },
    }),
  );
  assert.deepEqual(JSON.parse(actual), {
    dependencies: ["next"],
    devDependencies: [],
  });
  assert.equal(
    sanitizeSource(
      "src/main.ts",
      'const password = "secret-value";\nconst port = 3000;',
    ),
    "[LINHA SENSÍVEL REMOVIDA]\nconst port = 3000;",
  );
});
test("should inspect a legacy pinned commit without reading excluded files", async (t) => {
  // Arrange
  const previousMode = process.env.REPOSITORY_ANALYSIS_MODE;
  process.env.REPOSITORY_ANALYSIS_MODE = "legacy-full-context";
  t.after(() => {
    if (previousMode === undefined) delete process.env.REPOSITORY_ANALYSIS_MODE;
    else process.env.REPOSITORY_ANALYSIS_MODE = previousMode;
  });
  const connection = {
    id,
    fullName: "owner/repo",
    ownerLogin: "owner",
    name: "repo",
    defaultBranch: "main",
    githubRepositoryId: 2n,
    installation: { githubInstallationId: 1n },
  };
  const mockRequest = t.mock.fn(async (path) => {
    if (path === "") return { id: 2 };
    if (path === "/commits/main")
      return { sha, commit: { tree: { sha: treeSha } } };
    if (path.startsWith("/git/trees/"))
      return {
        truncated: false,
        tree: [
          {
            path: ".env",
            mode: "100644",
            type: "blob",
            size: 20,
            sha: "secret",
          },
          {
            path: "package.json",
            mode: "100644",
            type: "blob",
            size: 50,
            sha: headSha,
          },
        ],
      };
    assert.equal(path, `/git/blobs/${headSha}`);
    return {
      encoding: "base64",
      size: 50,
      content: Buffer.from('{"dependencies":{"next":"latest"}}').toString(
        "base64",
      ),
    };
  });
  const stored = [];
  const mockRepository = {
    checkpoint: t.mock.fn(),
    files: async () => stored,
    storeFiles: async (_id, _lease, files) => stored.push(...files),
    finish: t.mock.fn(async (_id, _lease, data) => data),
  };
  const target = new SourceService(
    { connectedProject: async () => connection },
    { repositoryClient: async () => mockRequest },
    mockRepository,
  );
  // Act
  const actual = await target.process(
    {
      id,
      projectId: "project",
      project: { ownerId: "user" },
      repositoryConnectionId: id,
      repositoryId: 2n,
      repository: "owner/repo",
      branch: "main",
      leaseId: "lease",
      expiresAt: new Date(Date.now() + 86400000),
    },
    new AbortController().signal,
  );
  // Assert
  assert.equal(actual.commitSha, sha);
  assert.equal(actual.inspectionReport.coverage.indexedFiles, 1);
  assert.equal(stored[0].path, "package.json");
  assert.equal(mockRequest.mock.callCount(), 4);
  assert.equal(mockRepository.finish.mock.callCount(), 1);
});
test("should deny inspection before calling GitHub for an unowned project", async (t) => {
  const mockApi = { repositoryClient: t.mock.fn() };
  const target = new SourceService(
    { connectedProject: async () => null },
    mockApi,
    {
      enqueue: async () => {
        throw Object.assign(new Error("Not found"), { status: 404 });
      },
    },
  );
  await assert.rejects(target.inspect("outsider", "project"), { status: 404 });
  assert.equal(mockApi.repositoryClient.mock.callCount(), 0);
});
test("should generate only controlled AWS resources without credentials or execution hooks", () => {
  const content = (name) =>
    files.find((file) => file.path === `infra/terraform/${name}`).content;
  assert.deepEqual(
    files.map((file) => file.path),
    [
      "main.tf",
      "variables.tf",
      "ec2.tf",
      "rds.tf",
      "s3.tf",
      "cloudwatch.tf",
      ".gitignore",
      "README.md",
    ].map((name) => `infra/terraform/${name}`),
  );
  assert.match(
    content("main.tf"),
    /provider "aws" \{\s+region = var.aws_region/,
  );
  assert.match(content("variables.tf"), /type = list\(string\)/);
  assert.match(content("ec2.tf"), /associate_public_ip_address = false/);
  assert.match(
    content("ec2.tf"),
    /metadata_options \{\s+http_tokens = "required"/,
  );
  assert.match(content("ec2.tf"), /root_block_device \{\s+encrypted = true/);
  assert.match(
    content("ec2.tf"),
    /tags = \{ Name = "\$\{var.project_name\}-app" \}/,
  );
  assert.match(content("rds.tf"), /publicly_accessible = false/);
  assert.match(content("rds.tf"), /manage_master_user_password = true/);
  assert.match(content("rds.tf"), /lifecycle \{\s+prevent_destroy = true/);
  assert.match(content("s3.tf"), /block_public_policy = true/);
  assert.match(content("s3.tf"), /bucket = aws_s3_bucket.files.id/);
  assert.match(
    content("s3.tf"),
    /rule \{\s+apply_server_side_encryption_by_default \{\s+sse_algorithm = "AES256"/,
  );
  assert.match(content("cloudwatch.tf"), /retention_in_days = 30/);
  assert.equal(
    files.some((file) =>
      /provisioner|local-exec|remote-exec|access_key|secret_key/.test(
        file.content,
      ),
    ),
    false,
  );
});
test("should emit only selected resource files and their variables", () => {
  // Arrange / Act
  const target = awsTemplate([{ slug: "amazon-s3", quantity: 1 }], sha);
  // Assert
  assert.deepEqual(
    target.map((file) => file.path),
    ["main.tf", "variables.tf", "s3.tf", ".gitignore", "README.md"].map(
      (name) => `infra/terraform/${name}`,
    ),
  );
  assert.doesNotMatch(
    target.find((file) => file.path.endsWith("variables.tf")).content,
    /ami_id|db_storage_gb/,
  );
  assert.equal(validArtifactFiles(target, false), true);
  assert.equal(validArtifactFiles(target, true), false);
});
test("should reject duplicate, unexpected, missing and mixed artifact files", () => {
  // Arrange
  const target = validArtifactFiles;
  const legacy = [
    "main.tf.json",
    "README.md",
    ".gitignore",
    ".terraform.lock.hcl",
  ].map((name) => ({ path: `infra/terraform/${name}`, content: "" }));
  // Act / Assert
  assert.equal(target(files, false), true);
  assert.equal(target([...files, files[0]], false), false);
  assert.equal(
    target(
      [...files, { path: "infra/terraform/../../evil.tf", content: "" }],
      false,
    ),
    false,
  );
  assert.equal(
    target(
      files.filter((file) => !file.path.endsWith("main.tf")),
      false,
    ),
    false,
  );
  assert.equal(
    target(
      files.filter((file) => !/\/(ec2|rds|s3|cloudwatch)\.tf$/.test(file.path)),
      false,
    ),
    false,
  );
  assert.equal(target(legacy, true, true), true);
  assert.equal(target(legacy, true), false);
  assert.equal(target([...legacy, files[0]], true, true), false);
});
test("should reject unsupported services and invalid compute quantities", () => {
  assert.throws(
    () => awsTemplate([{ slug: "google-cloud-run", quantity: 1 }], sha),
    { status: 400 },
  );
  assert.throws(
    () => awsTemplate([{ slug: "amazon-ec2", quantity: 0.5 }], sha),
    { status: 400 },
  );
  assert.throws(
    () => awsTemplate([{ slug: "amazon-rds-postgresql", quantity: 2 }], sha),
    { status: 400 },
  );
});

function publisherFixture(t, options = {}) {
  let created = options.existingBranch ?? false;
  const mockRequest = t.mock.fn(async (path, init = {}) => {
    if (path === "") return { id: 2 };
    if (path.startsWith("/pulls?")) return options.existingPull ? [pull] : [];
    if (path === "/git/ref/heads/main")
      return { object: { sha: options.changedBase ? headSha : sha } };
    if (path === `/git/commits/${sha}`)
      return { sha, tree: { sha: "base-tree" }, parents: [] };
    if (path === "/git/trees/base-tree?recursive=1")
      return {
        truncated: options.truncated ?? false,
        tree: options.collision
          ? [{ path: "infra/terraform", type: "tree" }]
          : [{ path: "src/main.ts", type: "blob" }],
      };
    if (path === "/git/trees") {
      assert.equal(JSON.parse(init.body).base_tree, "base-tree");
      return { sha: treeSha };
    }
    if (path === `/git/ref/heads/${encodeURIComponent(branch)}`) {
      if (!created) throw new GitHubRequestError(404);
      return { object: { sha: headSha } };
    }
    if (path === "/git/commits") {
      assert.deepEqual(JSON.parse(init.body).parents, [sha]);
      return { sha: headSha };
    }
    if (path === "/git/refs") {
      assert.deepEqual(JSON.parse(init.body), {
        ref: `refs/heads/${branch}`,
        sha: headSha,
      });
      created = true;
      return {};
    }
    if (path === `/git/commits/${headSha}`)
      return {
        sha: headSha,
        tree: { sha: options.changedHead ? "different-tree" : treeSha },
        parents: [{ sha }],
      };
    if (path === "/pulls") {
      assert.equal(JSON.parse(init.body).draft, true);
      return pull;
    }
    throw new Error(`Unexpected path ${path}`);
  });
  const mockApi = { repositoryClient: t.mock.fn(async () => mockRequest) };
  return { target: new GitHubPublisher(mockApi), mockRequest, mockApi };
}
test("should create an additive tree and draft PR without patching any branch", async (t) => {
  // Arrange
  const { target, mockRequest, mockApi } = publisherFixture(t);
  // Act
  const actual = await target.publish(publication);
  // Assert
  assert.deepEqual(actual, { number: 42, url: pull.html_url, headSha });
  assert.equal(mockApi.repositoryClient.mock.calls[0].arguments[4], true);
  const writes = mockRequest.mock.calls.filter(
    (entry) => entry.arguments[1]?.method,
  );
  assert.deepEqual(
    writes.map((entry) => entry.arguments[0]),
    ["/git/trees", "/git/commits", "/git/refs", "/pulls"],
  );
  assert.equal(
    writes.some((entry) => entry.arguments[1].method !== "POST"),
    false,
  );
});
for (const failure of [
  "changedBase",
  "collision",
  "truncated",
  "changedHead",
]) {
  test(`should refuse publication on ${failure}`, async (t) => {
    const { target, mockRequest } = publisherFixture(t, {
      [failure]: true,
      existingBranch: true,
    });
    await assert.rejects(target.publish(publication), { status: 409 });
    assert.equal(
      mockRequest.mock.calls.some((entry) => entry.arguments[0] === "/pulls"),
      false,
    );
  });
}
test("should resume a matching branch after an interrupted publication", async (t) => {
  const { target, mockRequest } = publisherFixture(t, { existingBranch: true });
  const actual = await target.publish(publication);
  assert.equal(actual.number, 42);
  assert.equal(
    mockRequest.mock.calls.some((entry) => entry.arguments[0] === "/git/refs"),
    false,
  );
});
test("should return an existing PR without creating another", async (t) => {
  const { target, mockRequest } = publisherFixture(t, { existingPull: true });
  const actual = await target.publish(publication);
  assert.equal(actual.url, pull.html_url);
  assert.equal(
    mockRequest.mock.calls.some((entry) => entry.arguments[1]?.method),
    false,
  );
});
test("should require literal approval for code analysis and PR publication", async () => {
  const target = new TerraformController({}, {}, {});
  await assert.rejects(
    target.inspect({ id: "user" }, "project", { consentToAnalyzeCode: false }),
    { status: 400 },
  );
  assert.throws(
    () =>
      target.publish({ id: "user" }, "project", id, {
        confirm: false,
        contentHash: "a".repeat(64),
      }),
    { status: 400 },
  );
});
test("should reject a different reviewed hash before any GitHub write", async (t) => {
  const storedFiles = [
    ...files,
    { path: "infra/terraform/.terraform.lock.hcl", content: "# lock" },
  ];
  const mockPublisher = { publish: t.mock.fn() };
  const target = new TerraformService(
    {
      get: async () => ({
        id,
        infrastructurePlan: { alternative: { recommendationId: "rec" } },
        validationReport: {
          valid: true,
          contentHash: digest(storedFiles),
          files: storedFiles,
        },
      }),
    },
    {},
    {},
    {},
    mockPublisher,
  );
  await assert.rejects(target.publish("user", "project", id, "0".repeat(64)), {
    status: 409,
  });
  assert.equal(mockPublisher.publish.mock.callCount(), 0);
});
