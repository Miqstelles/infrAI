import {
  S3Client,
  GetBucketVersioningCommand,
  ListObjectVersionsCommand,
  DeleteObjectsCommand,
  HeadObjectCommand,
  PutObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";
import { z } from "zod";
import { sha256 } from "./deployment.contracts.js";
import { SiteError } from "./site-assets.js";

type Context = {
  runId: string;
  bucket: string;
  accountId: string;
  stateKey: string;
  destroyApproved?: boolean;
};
type Progress = (message: string) => Promise<void>;
const inventorySchema = z.strictObject({
  version: z.literal(1),
  runId: z.uuid(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  accountId: z.string().regex(/^\d{12}$/),
  bucket: z.string().min(3).max(63),
  address: z.string().max(300),
  stateVersion: z.string().min(1).max(1024),
  objects: z
    .array(
      z.strictObject({
        key: z.string().min(1).max(1024),
        versionId: z.string().min(1).max(1024),
        marker: z.boolean(),
      }),
    )
    .max(10000),
});
type Inventory = z.infer<typeof inventorySchema>;
function fail(message: string): never {
  throw new SiteError("SITE_DESTRUCTION_FAILED", message);
}
export const destructionVariable = (runId: string) =>
  `infrai_destroy_inventory_${runId.replaceAll("-", "_")}`;
export const destructionBindingFile = (runId: string) =>
  `infrai_destroy_inventory_${runId}.tf`;
const inventoryKey = (runId: string) =>
  `runs/${runId}/plan/site-destruction.json`;

export function destructionBucket(state: unknown, stateBucket: string) {
  type Resource = {
    address: string;
    type: string;
    values: { bucket?: string; force_destroy?: boolean };
  };
  const resources: Resource[] = [];
  const visit = (module: {
    resources?: Resource[];
    child_modules?: unknown[];
  }) => {
    resources.push(...(module.resources ?? []));
    for (const child of module.child_modules ?? [])
      visit(child as typeof module);
  };
  visit(
    (state as { values?: { root_module?: Parameters<typeof visit>[0] } })
      ?.values?.root_module ?? {},
  );
  const buckets = resources.filter((r) => r.type === "aws_s3_bucket");
  if (!buckets.length) return null;
  if (buckets.length !== 1)
    fail(
      "A destruição automática dos arquivos exige um único bucket do site no estado. Revise o ambiente.",
    );
  const resource = buckets[0]!;
  const bucket = resource.values.bucket;
  if (
    !bucket ||
    bucket === stateBucket ||
    !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) ||
    !/^[a-zA-Z0-9_.\[\]"-]{1,300}$/.test(resource.address)
  )
    fail(
      "O destino da limpeza do site não corresponde a um bucket gerenciado seguro. O bucket de estado nunca é esvaziado.",
    );
  if (resource.values.force_destroy !== false)
    fail(
      "A limpeza revisada exige force_destroy=false no estado do bucket. Revise a configuração antes de destruir para preservar arquivos novos não aprovados.",
    );
  return { bucket, address: resource.address };
}

async function objectVersions(
  s3: S3Client,
  input: Context,
  bucket: string,
): Promise<Inventory["objects"]> {
  const versioning = await s3.send(
    new GetBucketVersioningCommand({
      Bucket: bucket,
      ExpectedBucketOwner: input.accountId,
    }),
  );
  const objects: Inventory["objects"] = [];
  let keyMarker: string | undefined, versionMarker: string | undefined;
  const pages = new Set<string>();
  while (true) {
    const page = await s3.send(
      new ListObjectVersionsCommand({
        Bucket: bucket,
        ExpectedBucketOwner: input.accountId,
        ...(versioning.Status !== "Enabled" ? { MaxKeys: 1 } : {}),
        ...(keyMarker ? { KeyMarker: keyMarker } : {}),
        ...(versionMarker ? { VersionIdMarker: versionMarker } : {}),
      }),
    );
    if (
      versioning.Status !== "Enabled" &&
      (page.Versions?.length || page.DeleteMarkers?.length || page.IsTruncated)
    )
      fail(
        "O bucket precisa manter o versionamento ativo para revisar e remover somente as versões autorizadas. Nenhum arquivo foi removido.",
      );
    for (const [items, marker] of [
      [page.Versions ?? [], false],
      [page.DeleteMarkers ?? [], true],
    ] as const) {
      for (const item of items) {
        if (!item.Key || !item.VersionId || item.VersionId === "null")
          fail(
            "O bucket contém uma versão sem identificação imutável. Revise os arquivos antes da destruição.",
          );
        objects.push({ key: item.Key, versionId: item.VersionId, marker });
        if (objects.length > 10000)
          fail(
            "O bucket excede o limite de 10.000 versões para destruição pelo painel. Nenhum arquivo foi removido.",
          );
      }
    }
    if (!page.IsTruncated) break;
    const next = JSON.stringify([page.NextKeyMarker, page.NextVersionIdMarker]);
    if (!page.NextKeyMarker || pages.has(next))
      fail(
        "Não foi possível listar todas as versões do bucket com segurança. Nenhum arquivo foi removido.",
      );
    pages.add(next);
    keyMarker = page.NextKeyMarker;
    versionMarker = page.NextVersionIdMarker;
  }
  return objects.sort(
    (a, b) =>
      Number(a.marker) - Number(b.marker) ||
      (a.key < b.key
        ? -1
        : a.key > b.key
          ? 1
          : a.versionId < b.versionId
            ? -1
            : a.versionId > b.versionId
              ? 1
              : 0),
  );
}
async function stateVersion(s3: S3Client, input: Context) {
  const object = await s3.send(
    new HeadObjectCommand({
      Bucket: input.bucket,
      ExpectedBucketOwner: input.accountId,
      Key: input.stateKey,
    }),
  );
  if (!object.VersionId || object.VersionId === "null")
    fail(
      "Não foi possível identificar a versão do estado remoto. Gere outro plano antes de destruir.",
    );
  return object.VersionId;
}

export async function prepareSiteDestruction(
  s3: S3Client,
  input: Context & { contentHash: string },
  state: unknown,
  progress: Progress,
) {
  const target = destructionBucket(state, input.bucket);
  if (!target) return null;
  const before = await stateVersion(s3, input);
  const objects = await objectVersions(s3, input, target.bucket);
  if ((await stateVersion(s3, input)) !== before)
    fail(
      "O estado mudou durante o planejamento da destruição. Gere outro plano.",
    );
  const inventory = inventorySchema.parse({
    version: 1,
    runId: input.runId,
    contentHash: input.contentHash,
    accountId: input.accountId,
    ...target,
    stateVersion: before,
    objects,
  });
  const body = JSON.stringify(inventory);
  if (Buffer.byteLength(body) > 12_000_000)
    fail(
      "O inventário da destruição excede o limite permitido. Nenhum arquivo foi removido.",
    );
  await s3.send(
    new PutObjectCommand({
      Bucket: input.bucket,
      ExpectedBucketOwner: input.accountId,
      Key: inventoryKey(input.runId),
      Body: body,
      ServerSideEncryption: "AES256",
      ContentType: "application/json",
    }),
  );
  await progress(
    `Destruição permanente do bucket ${target.bucket}: ${objects.filter((o) => !o.marker).length} versão(ões) de arquivo(s) e ${objects.filter((o) => o.marker).length} marcador(es). A remoção exige confirmação do plano.`,
  );
  const inventoryUrl = new URL(
    `https://s3.console.aws.amazon.com/s3/buckets/${input.bucket}`,
  );
  inventoryUrl.searchParams.set("prefix", inventoryKey(input.runId));
  await progress(
    `Inventário privado da destruição: ${inventoryUrl.toString()}`,
  );
  return {
    hash: sha256(body),
    variable: destructionVariable(input.runId),
    bucket: target.bucket,
  };
}

export function validateDestructionPlan(
  plan: unknown,
  input: Context,
  hash: string,
) {
  const parsed = z
    .object({
      variables: z.record(z.string(), z.object({ value: z.unknown() })),
      prior_state: z.unknown(),
      resource_changes: z
        .array(
          z.object({
            address: z.string(),
            type: z.string(),
            change: z.object({ actions: z.array(z.string()) }),
          }),
        )
        .default([]),
    })
    .parse(plan);
  const target = destructionBucket(parsed.prior_state, input.bucket);
  if (
    !target ||
    parsed.variables[destructionVariable(input.runId)]?.value !== hash ||
    !parsed.resource_changes.some(
      (r) =>
        r.type === "aws_s3_bucket" &&
        r.address === target.address &&
        r.change.actions.length === 1 &&
        r.change.actions[0] === "delete",
    )
  )
    fail(
      "O plano salvo não autoriza a remoção das versões revisadas do bucket do site.",
    );
  return target;
}

export async function removeApprovedSiteVersions(
  s3: S3Client,
  input: Context & { contentHash: string },
  plan: unknown,
  progress: Progress,
) {
  if (!input.destroyApproved)
    fail(
      "Confirme a destruição dos recursos e de todas as versões dos arquivos antes de executar.",
    );
  const prior = (plan as { prior_state?: unknown }).prior_state;
  if (!destructionBucket(prior, input.bucket)) return;
  const object = await s3.send(
    new GetObjectCommand({
      Bucket: input.bucket,
      ExpectedBucketOwner: input.accountId,
      Key: inventoryKey(input.runId),
    }),
  );
  if ((object.ContentLength ?? 0) > 12_000_000)
    fail("O inventário da destruição excede o limite permitido.");
  const body = await object.Body!.transformToByteArray();
  const target = validateDestructionPlan(plan, input, sha256(body));
  const inventory = inventorySchema.parse(
    JSON.parse(Buffer.from(body).toString("utf8")),
  );
  if (
    inventory.runId !== input.runId ||
    inventory.contentHash !== input.contentHash ||
    inventory.accountId !== input.accountId ||
    inventory.bucket !== target.bucket ||
    inventory.address !== target.address ||
    inventory.bucket === input.bucket
  )
    fail(
      "O inventário dos arquivos não corresponde à destruição aprovada. Nenhum arquivo foi removido.",
    );
  if ((await stateVersion(s3, input)) !== inventory.stateVersion)
    fail(
      "O estado mudou depois do plano aprovado. Gere outro plano; nenhum arquivo foi removido.",
    );
  const current = await objectVersions(s3, input, target.bucket);
  if (JSON.stringify(current) !== JSON.stringify(inventory.objects))
    fail(
      "Os arquivos ou versões do bucket mudaram depois do plano. Gere outro plano; nenhum arquivo foi removido.",
    );
  if (!inventory.objects.length) {
    await progress(
      "O bucket está vazio. O Terraform removerá os recursos do plano salvo.",
    );
    return;
  }
  await progress(
    `Removendo ${inventory.objects.length} versão(ões) e marcador(es) de arquivos confirmados no plano de destruição.`,
  );
  for (let offset = 0; offset < inventory.objects.length; offset += 1000) {
    const batch = inventory.objects.slice(offset, offset + 1000);
    const result = await s3.send(
      new DeleteObjectsCommand({
        Bucket: target.bucket,
        ExpectedBucketOwner: input.accountId,
        Delete: {
          Quiet: true,
          Objects: batch.map((o) => ({ Key: o.key, VersionId: o.versionId })),
        },
      }),
    );
    if (result.Errors?.length)
      fail(
        "A AWS recusou a remoção de versões autorizadas. Revise as permissões e a retenção dos objetos antes de gerar outro plano.",
      );
  }
  await progress(
    "Versões dos arquivos autorizados removidas. O Terraform removerá os recursos do plano salvo.",
  );
}
