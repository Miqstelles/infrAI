import { z } from "zod";
import {
  CloudFrontClient,
  GetCachePolicyCommand,
  GetResponseHeadersPolicyCommand,
} from "@aws-sdk/client-cloudfront";
import { sha256 } from "./deployment.contracts.js";
import type { inspectDeploymentFiles } from "../terraform/hcl-policy.js";

type DeploymentFiles = Awaited<ReturnType<typeof inspectDeploymentFiles>>;

export class InvalidAwsConfiguration extends Error {}

export function automaticBucketVariables(configuration: DeploymentFiles) {
  return configuration.requiredVariables.filter(
    ({ name, type, sensitive }) =>
      type === "string" &&
      !sensitive &&
      configuration.bucketVariables.has(name),
  );
}

function validBucketName(name: string) {
  return (
    /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(name) &&
    !name.includes("..") &&
    !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(name) &&
    !/^(?:xn--|sthree-|amzn-s3-demo-|infrai-state-\d{12}-[a-f0-9-]{36}$)/.test(
      name,
    ) &&
    !/(?:-s3alias|--ol-s3|\.mrap|--x-s3|--table-s3)$/.test(name)
  );
}

export function fillBucketNames(
  configuration: DeploymentFiles,
  environment: { id: string; connection: { accountId: string } },
  variables: Record<string, unknown>,
  previous: Record<string, unknown>,
) {
  const names = new Set<string>();
  for (const { name } of automaticBucketVariables(configuration)) {
    const addresses = configuration.bucketVariables.get(name)!;
    if (addresses.length !== 1)
      throw new InvalidAwsConfiguration(
        "Cada bucket S3 precisa de uma variável de nome própria. Revise o Terraform e gere outro pacote.",
      );
    const suffix = sha256(
      `${environment.connection.accountId}:${environment.id}:${addresses[0]}`,
    ).slice(0, 24);
    const value = Object.hasOwn(variables, name)
      ? variables[name]
      : Object.hasOwn(previous, name)
        ? previous[name]
        : `infrai-s3-${suffix}`;
    if (typeof value !== "string" || !validBucketName(value))
      throw new InvalidAwsConfiguration(
        `O nome informado em ${name} é inválido ou reservado para o estado do infrAI.`,
      );
    if (names.has(value))
      throw new InvalidAwsConfiguration(
        "Dois recursos S3 usam o mesmo nome de bucket. Use nomes distintos. Se o ambiente já foi aplicado, revise o estado antes de trocar os nomes.",
      );
    names.add(value);
    variables[name] = value;
  }
}

const plannedResources = z.object({
  resource_changes: z
    .array(
      z.object({
        mode: z.string().optional(),
        type: z.string().optional(),
        change: z.object({
          before: z.record(z.string(), z.unknown()).nullish(),
          after: z.record(z.string(), z.unknown()).nullish(),
          after_unknown: z
            .union([z.boolean(), z.record(z.string(), z.unknown())])
            .nullish(),
          actions: z.array(z.string()).optional(),
        }),
      }),
    )
    .default([]),
});

function validPublicDomain(value: string) {
  const name = value.replace(/^\*\./, "").replace(/\.$/, "");
  const labels = name.split(".");
  return (
    name.length <= 253 &&
    labels.length >= 2 &&
    /[a-z]/i.test(labels.at(-1) ?? "") &&
    labels.every((label) =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label),
    )
  );
}

export function validateAwsDeploymentPlan(plan: unknown) {
  const { resource_changes: changes } = plannedResources.parse(plan);
  const existingBuckets = new Set<string>();
  const plannedBuckets = new Set<string>();
  for (const {
    type,
    mode,
    change: { before, after, after_unknown },
  } of changes) {
    if (mode === "data") continue;
    if (type === "aws_s3_bucket") {
      if (typeof before?.bucket === "string") {
        if (existingBuckets.has(before.bucket))
          throw new InvalidAwsConfiguration(
            "O estado já vincula dois recursos ao mesmo bucket S3. Reconcilie o estado antes de reaplicar ou substituir um deles.",
          );
        existingBuckets.add(before.bucket);
      }
      if (typeof after?.bucket === "string" && after.bucket) {
        if (plannedBuckets.has(after.bucket))
          throw new InvalidAwsConfiguration(
            "O plano usa o mesmo nome em dois buckets S3. Configure nomes distintos ou use os nomes automáticos.",
          );
        if (!validBucketName(after.bucket))
          throw new InvalidAwsConfiguration(
            "O plano contém um nome de bucket S3 inválido ou reservado para o estado do infrAI.",
          );
        plannedBuckets.add(after.bucket);
      }
    }
    const domain =
      type === "aws_acm_certificate"
        ? after?.domain_name
        : type === "aws_route53_zone" &&
            after_unknown !== true &&
            (typeof after_unknown !== "object" ||
              after_unknown?.vpc !== true) &&
            (after?.vpc == null ||
              (Array.isArray(after.vpc) && !after.vpc.length))
          ? after?.name
          : undefined;
    if (typeof domain === "string" && !validPublicDomain(domain))
      throw new InvalidAwsConfiguration(
        "Informe um domínio público completo, como exemplo.com.br, para configurar o DNS e o certificado.",
      );
  }
}

const cloudFrontPolicyFields = [
  {
    field: "cache_policy_id",
    kind: "de cache",
    missing: "NoSuchCachePolicy",
    check: (client: CloudFrontClient, id: string) =>
      client.send(new GetCachePolicyCommand({ Id: id })),
  },
  {
    field: "response_headers_policy_id",
    kind: "de cabeçalhos",
    missing: "NoSuchResponseHeadersPolicy",
    check: (client: CloudFrontClient, id: string) =>
      client.send(new GetResponseHeadersPolicyCommand({ Id: id })),
  },
] as const;
const cloudFrontCacheBehavior = z.object({
  cache_policy_id: z.string().nullish(),
  response_headers_policy_id: z.string().nullish(),
});

export async function validateCloudFrontPolicies(
  plan: unknown,
  credentials: {
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken: string;
  },
  onWarning: (message: string) => Promise<void>,
) {
  const { resource_changes: changes } = plannedResources.parse(plan);
  const checks = cloudFrontPolicyFields.map((policy) => ({
    ...policy,
    ids: new Set<string>(),
  }));
  for (const { mode, type, change } of changes) {
    if (
      mode === "data" ||
      type !== "aws_cloudfront_distribution" ||
      !change.actions?.some(
        (action) => action === "create" || action === "update",
      )
    )
      continue;
    for (const key of ["default_cache_behavior", "ordered_cache_behavior"]) {
      const behaviors: unknown = change.after?.[key];
      if (!Array.isArray(behaviors)) continue;
      for (const behavior of behaviors) {
        const parsed = cloudFrontCacheBehavior.safeParse(behavior);
        if (!parsed.success) continue;
        for (const check of checks) {
          const id = parsed.data[check.field];
          if (id) check.ids.add(id);
        }
      }
    }
  }
  if (!checks.some(({ ids }) => ids.size)) return;
  const cloudFront = new CloudFrontClient({
    region: "us-east-1",
    credentials,
    maxAttempts: 2,
    requestHandler: { connectionTimeout: 5000, requestTimeout: 10000 },
  });
  try {
    for (const check of checks) {
      for (const id of check.ids) {
        try {
          await check.check(cloudFront, id);
        } catch (error) {
          if (error instanceof Error && error.name === check.missing)
            throw new InvalidAwsConfiguration(
              `O CloudFront não encontrou a política ${check.kind} do Terraform. Confira ${check.field} e gere um novo pacote.`,
            );
          await onWarning(
            `A AWS não confirmou a política ${check.kind} do CloudFront durante o plano. Confira ${check.field} antes de aplicar.`,
          );
          break;
        }
      }
    }
  } finally {
    cloudFront.destroy();
  }
}
