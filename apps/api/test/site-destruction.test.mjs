import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import {
  prepareSiteDestruction,
  removeApprovedSiteVersions,
  destructionBucket,
  destructionVariable,
  destructionBindingFile,
} from "../dist/deployments/site-destruction.js";

function fixture() {
  const input = {
    runId: randomUUID(),
    bucket: "infrai-state-test",
    accountId: "123456789012",
    stateKey: `environments/${randomUUID()}/terraform.tfstate`,
    contentHash: "a".repeat(64),
    destroyApproved: true,
  };
  const state = {
    values: {
      root_module: {
        resources: [
          {
            address: "aws_s3_bucket.site",
            type: "aws_s3_bucket",
            values: { bucket: "site-to-remove", force_destroy: false },
          },
        ],
      },
    },
  };
  let stateVersion = "state-v1";
  let bucketVersioning = "Enabled";
  const versions = [
    { Key: "index.html", VersionId: "v2" },
    { Key: "index.html", VersionId: "v1" },
  ];
  const markers = [{ Key: "old.html", VersionId: "marker1" }];
  const objects = new Map();
  const s3 = {
    send: mock.fn(async (command) => {
      switch (command.constructor.name) {
        case "HeadObjectCommand":
          return { VersionId: stateVersion };
        case "GetBucketVersioningCommand":
          return { Status: bucketVersioning };
        case "ListObjectVersionsCommand":
          return {
            Versions: versions,
            DeleteMarkers: markers,
            IsTruncated: false,
          };
        case "PutObjectCommand":
          objects.set(command.input.Key, command.input.Body);
          return {};
        case "GetObjectCommand":
          return {
            ContentLength: Buffer.byteLength(objects.get(command.input.Key)),
            Body: {
              transformToByteArray: async () =>
                Buffer.from(objects.get(command.input.Key)),
            },
          };
        case "DeleteObjectsCommand":
          return {};
        default:
          throw Error("Unexpected AWS command");
      }
    }),
  };
  const deletes = () =>
    s3.send.mock.calls
      .filter(
        (call) => call.arguments[0].constructor.name === "DeleteObjectsCommand",
      )
      .map((call) => call.arguments[0].input);
  const plan = (hash) => ({
    variables: { [destructionVariable(input.runId)]: { value: hash } },
    prior_state: state,
    resource_changes: [
      {
        address: "aws_s3_bucket.site",
        type: "aws_s3_bucket",
        change: { actions: ["delete"] },
      },
    ],
  });
  return {
    input,
    state,
    s3,
    versions,
    markers,
    objects,
    deletes,
    plan,
    setStateVersion: (value) => {
      stateVersion = value;
    },
    setBucketVersioning: (value) => {
      bucketVersioning = value;
    },
  };
}

test("should declare the approval binding in a regular Terraform file, never an override", () => {
  // Arrange
  const id = randomUUID();
  // Act
  const target = destructionBindingFile(id);
  // Assert
  assert.equal(target, `infrai_destroy_inventory_${id}.tf`);
  assert.equal(target.endsWith("_override.tf"), false);
  assert.notEqual(target, "override.tf");
});

test("should inventory versions during planning without removing any object", async () => {
  // Arrange
  const f = fixture();
  const progress = mock.fn(async () => {});
  // Act
  const target = await prepareSiteDestruction(f.s3, f.input, f.state, progress);
  // Assert
  assert.equal(target.bucket, "site-to-remove");
  assert.match(target.hash, /^[a-f0-9]{64}$/);
  assert.deepEqual(f.deletes(), []);
  assert.equal(f.objects.size, 1);
  assert.match(progress.mock.calls[0].arguments[0], /2 versão.*1 marcador/);
  assert.ok(
    f.s3.send.mock.calls.every(
      (call) =>
        call.arguments[0].input.ExpectedBucketOwner === f.input.accountId,
    ),
  );
});
test("should delete only the immutable versions bound to the explicitly approved plan", async () => {
  // Arrange
  const f = fixture();
  const prepared = await prepareSiteDestruction(
    f.s3,
    f.input,
    f.state,
    async () => {},
  );
  // Act
  await removeApprovedSiteVersions(
    f.s3,
    f.input,
    f.plan(prepared.hash),
    async () => {},
  );
  // Assert
  assert.deepEqual(f.deletes(), [
    {
      Bucket: "site-to-remove",
      ExpectedBucketOwner: f.input.accountId,
      Delete: {
        Quiet: true,
        Objects: [
          { Key: "index.html", VersionId: "v1" },
          { Key: "index.html", VersionId: "v2" },
          { Key: "old.html", VersionId: "marker1" },
        ],
      },
    },
  ]);
});
test("should refuse cleanup before confirmation", async () => {
  // Arrange
  const f = fixture();
  f.input.destroyApproved = false;
  // Act and Assert
  await assert.rejects(
    removeApprovedSiteVersions(f.s3, f.input, {}, async () => {}),
    /Confirme a destruição/,
  );
  assert.equal(f.s3.send.mock.callCount(), 0);
  assert.deepEqual(f.deletes(), []);
});
test("should reject a changed state before deleting versions", async () => {
  // Arrange
  const f = fixture();
  const prepared = await prepareSiteDestruction(
    f.s3,
    f.input,
    f.state,
    async () => {},
  );
  f.setStateVersion("state-v2");
  // Act and Assert
  await assert.rejects(
    removeApprovedSiteVersions(
      f.s3,
      f.input,
      f.plan(prepared.hash),
      async () => {},
    ),
    /estado mudou/,
  );
  assert.deepEqual(f.deletes(), []);
});
test("should reject new or changed objects after the reviewed inventory", async () => {
  // Arrange
  const f = fixture();
  const prepared = await prepareSiteDestruction(
    f.s3,
    f.input,
    f.state,
    async () => {},
  );
  f.versions.push({ Key: "customer-upload.txt", VersionId: "unapproved" });
  // Act and Assert
  await assert.rejects(
    removeApprovedSiteVersions(
      f.s3,
      f.input,
      f.plan(prepared.hash),
      async () => {},
    ),
    /mudaram depois do plano/,
  );
  assert.deepEqual(f.deletes(), []);
});
test("should refuse a tampered inventory even with the same saved plan", async () => {
  // Arrange
  const f = fixture();
  const prepared = await prepareSiteDestruction(
    f.s3,
    f.input,
    f.state,
    async () => {},
  );
  const key = [...f.objects.keys()][0];
  f.objects.set(
    key,
    f.objects.get(key).replace("site-to-remove", "other-bucket"),
  );
  // Act and Assert
  await assert.rejects(
    removeApprovedSiteVersions(
      f.s3,
      f.input,
      f.plan(prepared.hash),
      async () => {},
    ),
    /plano salvo não autoriza/,
  );
  assert.deepEqual(f.deletes(), []);
});
test("should never inventory the protected state bucket or ambiguous site buckets", async () => {
  // Arrange
  const f = fixture();
  f.state.values.root_module.resources[0].values.bucket = f.input.bucket;
  // Act and Assert
  await assert.rejects(
    prepareSiteDestruction(f.s3, f.input, f.state, async () => {}),
    /bucket de estado nunca/,
  );
  assert.equal(f.s3.send.mock.callCount(), 0);
  f.state.values.root_module.resources.push({
    address: "aws_s3_bucket.extra",
    type: "aws_s3_bucket",
    values: { bucket: "another-site" },
  });
  assert.throws(
    () => destructionBucket(f.state, f.input.bucket),
    /único bucket/,
  );
});
test("should preserve a new unversioned object instead of treating null as an immutable version", async () => {
  // Arrange
  const f = fixture();
  f.versions.push({ Key: "new.txt", VersionId: "null" });
  // Act and Assert
  await assert.rejects(
    prepareSiteDestruction(f.s3, f.input, f.state, async () => {}),
    /identificação imutável/,
  );
  assert.deepEqual(f.deletes(), []);
  assert.equal(f.objects.size, 0);
});

test("should allow an empty unversioned bucket and stop if it receives an object before apply", async () => {
  // Arrange
  const f = fixture();
  f.setBucketVersioning(undefined);
  f.versions.length = 0;
  f.markers.length = 0;
  const progress = mock.fn(async () => {});
  const prepared = await prepareSiteDestruction(
    f.s3,
    f.input,
    f.state,
    progress,
  );
  const plan = f.plan(prepared.hash);

  // Act
  await removeApprovedSiteVersions(f.s3, f.input, plan, progress);

  // Assert
  assert.match(progress.mock.calls.at(-1).arguments[0], /bucket está vazio/);
  assert.equal(f.deletes().length, 0);
  f.versions.push({ Key: "new.txt", VersionId: "null" });
  await assert.rejects(
    removeApprovedSiteVersions(f.s3, f.input, plan, progress),
    /versionamento ativo/,
  );
  assert.equal(f.deletes().length, 0);
});

test("should reject cleanup when the plan does not delete the reviewed bucket", async () => {
  // Arrange
  const f = fixture();
  const prepared = await prepareSiteDestruction(
    f.s3,
    f.input,
    f.state,
    async () => {},
  );
  const plan = f.plan(prepared.hash);
  plan.resource_changes[0].change.actions = ["update"];
  // Act and Assert
  await assert.rejects(
    removeApprovedSiteVersions(f.s3, f.input, plan, async () => {}),
    /plano salvo não autoriza/,
  );
  assert.deepEqual(f.deletes(), []);
});
test("should refuse an inventory for another account even if its digest matches", async () => {
  // Arrange
  const f = fixture();
  await prepareSiteDestruction(f.s3, f.input, f.state, async () => {});
  const key = [...f.objects.keys()][0];
  const value = JSON.parse(f.objects.get(key));
  value.accountId = "999999999999";
  const body = JSON.stringify(value);
  f.objects.set(key, body);
  const hash = createHash("sha256").update(body).digest("hex");
  // Act and Assert
  await assert.rejects(
    removeApprovedSiteVersions(f.s3, f.input, f.plan(hash), async () => {}),
    /inventário.*não corresponde/,
  );
  assert.deepEqual(f.deletes(), []);
});

test("should refuse a state that could force-delete unapproved new objects", async () => {
  // Arrange
  const f = fixture();
  f.state.values.root_module.resources[0].values.force_destroy = true;
  // Act and Assert
  await assert.rejects(
    prepareSiteDestruction(f.s3, f.input, f.state, async () => {}),
    /force_destroy=false/,
  );
  assert.equal(f.s3.send.mock.callCount(), 0);
});
test("should list all version pages and delete batches of at most 1000 immutable versions", async () => {
  // Arrange
  const f = fixture();
  const original = f.s3.send;
  f.s3.send = mock.fn(async (command) => {
    if (command.constructor.name === "ListObjectVersionsCommand")
      return command.input.KeyMarker
        ? { Versions: [{ Key: "last.html", VersionId: "last" }] }
        : {
            Versions: Array.from({ length: 1000 }, (_, i) => ({
              Key: `asset-${i}.js`,
              VersionId: `version-${i}`,
            })),
            IsTruncated: true,
            NextKeyMarker: "asset-999.js",
            NextVersionIdMarker: "version-999",
          };
    return original(command);
  });
  const prepared = await prepareSiteDestruction(
    f.s3,
    f.input,
    f.state,
    async () => {},
  );
  // Act
  await removeApprovedSiteVersions(
    f.s3,
    f.input,
    f.plan(prepared.hash),
    async () => {},
  );
  // Assert
  assert.deepEqual(
    f.deletes().map((d) => d.Delete.Objects.length),
    [1000, 1],
  );
  assert.ok(
    f
      .deletes()
      .flatMap((d) => d.Delete.Objects)
      .every((o) => o.VersionId && o.VersionId !== "null"),
  );
});
