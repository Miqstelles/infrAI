import { DescribeImagesCommand, ECRClient } from "@aws-sdk/client-ecr";
import { z } from "zod";
import { SiteError } from "./site-assets.js";

const repositoryName = z
  .string()
  .regex(/^[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*$/)
  .max(256);
const ecrPlanSchema = z.object({
  resource_changes: z.array(
    z.object({
      address: z.string(),
      change: z.object({
        actions: z.array(z.string()),
        before: z.record(z.string(), z.unknown()).nullish(),
        after: z.record(z.string(), z.unknown()).nullish(),
      }),
    }),
  ),
  variables: z.record(z.string(), z.object({ value: z.unknown() })).optional(),
});

type ImageContext = {
  accountId: string;
  region: string;
  credentials: {
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken: string;
  };
};

type RegistryScope = Pick<ImageContext, "accountId" | "region">;

function planRepository(plan: unknown, address: string, scope: RegistryScope) {
  const parsed = ecrPlanSchema.safeParse(plan);
  if (!parsed.success)
    throw new SiteError(
      "CONTAINER_BUILD_FAILED",
      "O Terraform não devolveu um plano válido para o ECR.",
    );
  const change = parsed.data.resource_changes.find(
    (resource) => resource.address === address,
  )?.change;
  const name = repositoryName.safeParse(change?.after?.name);
  if (
    !name.success ||
    !change ||
    change.actions.includes("delete") ||
    (change.before && change.before.name !== name.data)
  )
    throw new SiteError(
      "CONTAINER_BUILD_FAILED",
      "O ECR precisa ter um nome conhecido e estável antes do build da imagem.",
    );
  if (
    [change.before, change.after].some(
      (repository) =>
        (repository?.region && repository.region !== scope.region) ||
        (repository?.registry_id && repository.registry_id !== scope.accountId),
    )
  )
    throw new SiteError(
      "CONTAINER_BUILD_FAILED",
      "O ECR do build precisa pertencer à conta e à região conectadas.",
    );
  return { name: name.data, change, plan: parsed.data };
}

export function registryPreparationPlan(
  plan: unknown,
  address: string,
  scope: RegistryScope,
) {
  const { name, change, plan: parsed } = planRepository(plan, address, scope);
  if (change.before) return { name, create: false };
  if (
    change.actions.length !== 1 ||
    change.actions[0] !== "create" ||
    parsed.resource_changes.some(
      ({ address: resource, change }) =>
        resource !== address &&
        change.actions.some((action) => action !== "no-op"),
    )
  )
    throw new SiteError(
      "CONTAINER_BUILD_FAILED",
      "A preparação do ECR só pode criar o repositório aprovado. Revise as dependências do repositório no Terraform.",
    );
  return { name, create: true };
}

export function ecrRegistry(input: RegistryScope) {
  return `${input.accountId}.dkr.ecr.${input.region}.amazonaws.com`;
}

export async function imageDigest(
  input: ImageContext,
  name: string,
  id: { imageTag: string } | { imageDigest: string },
) {
  const ecr = new ECRClient({
    region: input.region,
    credentials: input.credentials,
    maxAttempts: 2,
  });
  try {
    const result = await ecr.send(
      new DescribeImagesCommand({
        registryId: input.accountId,
        repositoryName: name,
        imageIds: [id],
      }),
    );
    const digest = result.imageDetails?.[0]?.imageDigest?.match(
      /^sha256:([a-f0-9]{64})$/,
    )?.[1];
    if (digest) return digest;
  } catch {
    // The client reports only the missing verified image, not provider internals.
  } finally {
    ecr.destroy();
  }
  throw new SiteError(
    "CONTAINER_BUILD_FAILED",
    "A imagem esperada ainda não está disponível no ECR da conta conectada.",
  );
}

export function verifyEcsImagePlan(
  plan: unknown,
  container: {
    repositoryAddress: string;
    taskAddress: string;
    imageVariable: string;
  },
  digest: string,
  input: RegistryScope,
) {
  const { name, plan: parsed } = planRepository(
    plan,
    container.repositoryAddress,
    input,
  );
  const image = `${ecrRegistry(input)}/${name}@sha256:${digest}`;
  const task = parsed.resource_changes.find(
    ({ address }) => address === container.taskAddress,
  )?.change.after;
  if (!task || parsed.variables?.[container.imageVariable]?.value !== image)
    throw new SiteError(
      "CONTAINER_BUILD_FAILED",
      "O plano Terraform não usa a imagem fixada pelo infrAI.",
    );
  const platform = z
    .array(z.object({ cpu_architecture: z.string().nullish() }))
    .safeParse(task?.runtime_platform);
  if (
    platform.success &&
    platform.data.some(
      (p) => p.cpu_architecture && p.cpu_architecture !== "X86_64",
    )
  )
    throw new SiteError(
      "CONTAINER_BUILD_FAILED",
      "O build automático atual usa Linux x86-64. Configure a arquitetura do serviço ECS para x86-64.",
    );
  if (typeof task?.container_definitions === "string") {
    const definitions = z
      .array(z.object({ image: z.string() }))
      .parse(JSON.parse(task.container_definitions));
    if (!definitions.some((definition) => definition.image === image))
      throw new SiteError(
        "CONTAINER_BUILD_FAILED",
        "A definição da tarefa ECS não aponta para a imagem publicada pelo infrAI.",
      );
  }
  return name;
}
