import { z } from "zod";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export const awsRegion = z
  .string()
  .regex(/^(us|eu|ap|sa|ca|me|af|il|mx)-(?:[a-z]+-)+\d$/);
export function validSsoPortal(value: string) {
  try {
    const u = new URL(value);
    return (
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      !u.port &&
      !u.search &&
      !u.hash &&
      /(?:\.awsapps\.com|\.portal\.amazonaws\.com|\.portal\.[a-z0-9-]+\.app\.aws)$/.test(
        u.hostname,
      )
    );
  } catch {
    return false;
  }
}
export const ssoStartInput = z.strictObject({
  startUrl: z.string().url().max(512).refine(validSsoPortal),
  region: awsRegion,
  reconnectId: z.uuid().optional(),
});
export const ssoConnectInput = z.strictObject({
  accountId: z.string().regex(/^\d{12}$/),
  roleName: z.string().min(1).max(256),
  region: awsRegion,
  confirmStateBucket: z.literal(true),
});
export const ssoDataSchema = z.strictObject({
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  registrationExpiresAt: z.number(),
  deviceCode: z.string().optional(),
  accessToken: z.string().optional(),
  refreshToken: z.string().optional(),
  accessExpiresAt: z.number().optional(),
});
export type SsoData = z.infer<typeof ssoDataSchema>;
export const ssoContext = (id: string, ownerId: string, projectId: string) =>
  `aws-sso:${id}:${ownerId}:${projectId}`;
export function sealSso(data: SsoData, key: Buffer, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(data)),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString(
    "base64",
  );
}
export function openSso(value: string, key: Buffer, context: string): SsoData {
  const data = Buffer.from(value, "base64"),
    cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(data.subarray(12, 28));
  return ssoDataSchema.parse(
    JSON.parse(
      Buffer.concat([
        cipher.update(data.subarray(28)),
        cipher.final(),
      ]).toString(),
    ),
  );
}
