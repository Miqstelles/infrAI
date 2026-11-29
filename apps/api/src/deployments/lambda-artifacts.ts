import {
  CreateBucketCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutBucketEncryptionCommand,
  PutObjectCommand,
  PutPublicAccessBlockCommand,
  type BucketLocationConstraint,
  type S3Client,
} from "@aws-sdk/client-s3";
import { unzipSync } from "fflate";
import { sha256 } from "./deployment.contracts.js";

export const maxLambdaZipBytes = 20_000_000;

export class InvalidLambdaArtifact extends Error {}

export function validateLambdaZip(bytes: Uint8Array, nodeHandlers: string[]) {
  if (bytes.byteLength > maxLambdaZipBytes)
    throw new InvalidLambdaArtifact("O ZIP da Lambda excede 20 MB.");
  let unpacked = 0;
  const paths = new Set<string>();
  try {
    unzipSync(bytes, {
      filter({ name, originalSize }) {
        const path = name.replace(/\/$/, "");
        if (
          !path ||
          /[\\\x00-\x1f]/.test(path) ||
          path
            .split("/")
            .some((part) => !part || part === "." || part === "..") ||
          paths.has(path) ||
          paths.size >= 16000 ||
          (unpacked += originalSize) > 250 * 1024 * 1024
        )
          throw new Error("INVALID_LAMBDA_ZIP_ENTRY");
        if (!name.endsWith("/")) paths.add(path);
        // Inspect the archive directory without expanding or executing the code.
        return false;
      },
    });
  } catch {
    throw new InvalidLambdaArtifact(
      "O pacote da Lambda precisa ser um ZIP válido, com caminhos relativos e até 250 MB descompactados.",
    );
  }
  if (!paths.size)
    throw new InvalidLambdaArtifact("O ZIP da Lambda está vazio.");
  for (const handler of nodeHandlers) {
    const module = handler.slice(0, handler.lastIndexOf("."));
    if (
      !["js", "mjs", "cjs"].some((extension) =>
        paths.has(`${module}.${extension}`),
      )
    )
      throw new InvalidLambdaArtifact(
        `O ZIP da Lambda não contém o módulo do handler ${handler} no caminho esperado.`,
      );
  }
}

function httpCode(error: unknown) {
  return (error as { $metadata?: { httpStatusCode?: number } } | null)
    ?.$metadata?.httpStatusCode;
}

export function lambdaBucketName(scope: {
  accountId: string;
  environmentId: string;
  region: string;
}) {
  const suffix = sha256(
    `${scope.accountId}:${scope.environmentId}:${scope.region}`,
  ).slice(0, 24);
  return `infrai-lambda-${scope.accountId}-${suffix}`;
}

export class LambdaArtifactBucket {
  private readonly bucket: string;
  constructor(
    private readonly s3: S3Client,
    private readonly scope: {
      accountId: string;
      environmentId: string;
      region: string;
    },
  ) {
    this.bucket = lambdaBucketName(scope);
  }

  async publish(
    bytes: Uint8Array,
    nodeHandlers: string[],
    packageKey?: string,
  ) {
    validateLambdaZip(bytes, nodeHandlers);
    const base = {
      Bucket: this.bucket,
      ExpectedBucketOwner: this.scope.accountId,
    };
    try {
      await this.s3.send(new HeadBucketCommand(base));
    } catch (error) {
      if (httpCode(error) !== 404) throw error;
      try {
        await this.s3.send(
          new CreateBucketCommand({
            Bucket: this.bucket,
            ObjectOwnership: "BucketOwnerEnforced",
            ...(this.scope.region === "us-east-1"
              ? {}
              : {
                  CreateBucketConfiguration: {
                    LocationConstraint: this.scope
                      .region as BucketLocationConstraint,
                  },
                }),
          }),
        );
      } catch (createError) {
        if (
          !(createError instanceof Error) ||
          createError.name !== "BucketAlreadyOwnedByYou"
        )
          throw createError;
      }
    }
    const bucket = await this.s3.send(new HeadBucketCommand(base));
    if (bucket.BucketRegion !== this.scope.region)
      throw new InvalidLambdaArtifact(
        "O bucket de código precisa estar na mesma região da Lambda.",
      );
    await this.s3.send(
      new PutPublicAccessBlockCommand({
        ...base,
        PublicAccessBlockConfiguration: {
          BlockPublicAcls: true,
          BlockPublicPolicy: true,
          IgnorePublicAcls: true,
          RestrictPublicBuckets: true,
        },
      }),
    );
    await this.s3.send(
      new PutBucketEncryptionCommand({
        ...base,
        ServerSideEncryptionConfiguration: {
          Rules: [
            { ApplyServerSideEncryptionByDefault: { SSEAlgorithm: "AES256" } },
          ],
        },
      }),
    );
    const hash = sha256(bytes);
    const key = packageKey ?? `packages/${hash}.zip`;
    const checksum = Buffer.from(hash, "hex").toString("base64");
    try {
      await this.s3.send(
        new PutObjectCommand({
          ...base,
          Key: key,
          Body: bytes,
          ContentType: "application/zip",
          ServerSideEncryption: "AES256",
          ChecksumSHA256: checksum,
          IfNoneMatch: "*",
        }),
      );
    } catch (error) {
      if (httpCode(error) !== 412) throw error;
      await verifyLambdaArtifact(this.s3, this.scope.accountId, {
        bucket: this.bucket,
        key,
        hash,
      });
    }
    return { bucket: this.bucket, key, hash };
  }
}

export async function verifyLambdaArtifact(
  s3: S3Client,
  accountId: string,
  artifact: { bucket: string; key: string; hash: string },
) {
  const object = await s3.send(
    new HeadObjectCommand({
      Bucket: artifact.bucket,
      ExpectedBucketOwner: accountId,
      Key: artifact.key,
      ChecksumMode: "ENABLED",
    }),
  );
  if (
    object.ChecksumSHA256 !==
    Buffer.from(artifact.hash, "hex").toString("base64")
  )
    throw new InvalidLambdaArtifact(
      "O objeto de código no S3 tem conteúdo diferente do ZIP enviado.",
    );
}
