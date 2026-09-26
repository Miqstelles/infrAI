import { createHmac, timingSafeEqual } from "node:crypto";

const SIGNATURE_PREFIX = "sha256=";

export function verifyGitHubWebhookSignature(
  rawBody: string | Uint8Array,
  signatureHeader: string | null,
  webhookSecret: string,
): boolean {
  if (!signatureHeader?.startsWith(SIGNATURE_PREFIX) || !webhookSecret) {
    return false;
  }

  const suppliedDigest = signatureHeader.slice(SIGNATURE_PREFIX.length);

  if (!/^[a-f0-9]{64}$/i.test(suppliedDigest)) {
    return false;
  }

  const expectedDigest = createHmac("sha256", webhookSecret)
    .update(rawBody)
    .digest("hex");
  const suppliedBuffer = Buffer.from(suppliedDigest, "hex");
  const expectedBuffer = Buffer.from(expectedDigest, "hex");

  return (
    suppliedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(suppliedBuffer, expectedBuffer)
  );
}
