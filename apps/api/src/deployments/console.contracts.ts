import { z } from "zod";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
  timingSafeEqual,
} from "node:crypto";
import { awsRegion } from "./sso.contracts.js";

export const CONSOLE_CLIENT_ID = "arn:aws:signin:::devtools/cross-device";
export const CONSOLE_AUTH_REGION = "us-east-1";
export const CONSOLE_BASE = "https://us-east-1.signin.aws.amazon.com";
export const ADMINISTRATOR_ACCESS_ARN =
  "arn:aws:iam::aws:policy/AdministratorAccess";
export const consoleStartInput = z.strictObject({
  connectionId: z.uuid().optional(),
});
export const consoleCodeInput = z.strictObject({
  code: z.string().trim().min(1).max(4096),
});
export const consolePolicyPage = z.strictObject({
  scope: z.enum(["Local", "AWS"]).default("Local"),
  marker: z.string().max(4096).optional(),
});
export const consoleConnectInput = z.strictObject({
  executionPolicyArn: z
    .string()
    .regex(/^arn:aws:iam::(?:aws|\d{12}):policy\/[\w+=,.@/\-]+$/),
  region: awsRegion,
  confirmDelegation: z.literal(true),
  confirmAdministratorAccess: z.literal(true).optional(),
});
export type ConsoleConnectInput = z.infer<typeof consoleConnectInput>;
const pendingSchema = z.strictObject({
  stage: z.literal("PENDING"),
  verifier: z.string(),
  state: z.uuid(),
  privateKey: z.string(),
});
const grantedSchema = z.strictObject({
  stage: z.literal("GRANTED"),
  accountId: z.string().regex(/^\d{12}$/),
  identityArn: z.string(),
  credentials: z.strictObject({
    accessKeyId: z.string(),
    secretAccessKey: z.string(),
    sessionToken: z.string(),
  }),
});
export const consoleDataSchema = z.discriminatedUnion("stage", [
  pendingSchema,
  grantedSchema,
]);
export type ConsoleData = z.infer<typeof consoleDataSchema>;
export function consoleContext(id: string, ownerId: string, projectId: string) {
  return `aws-console:${id}:${ownerId}:${projectId}`;
}
export function sealConsole(data: ConsoleData, key: Buffer, context: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(data)),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString(
    "base64",
  );
}
export function openConsole(value: string, key: Buffer, context: string) {
  const bytes = Buffer.from(value, "base64"),
    cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return consoleDataSchema.parse(
    JSON.parse(
      Buffer.concat([
        cipher.update(bytes.subarray(28)),
        cipher.final(),
      ]).toString(),
    ),
  );
}
export function consoleAuthorizationUrl(verifier: string, state: string) {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: CONSOLE_CLIENT_ID,
    state,
    code_challenge_method: "SHA-256",
    scope: "openid",
    redirect_uri: `${CONSOLE_BASE}/v1/sessions/confirmation`,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  return `${CONSOLE_BASE}/v1/authorize?${params}`;
}
export class ConsoleCodeError extends Error {
  constructor(
    readonly code: "INVALID_CONSOLE_CODE_FORMAT" | "CONSOLE_STATE_MISMATCH",
    readonly reason:
      | "INPUT_SIZE"
      | "CONFIRMATION_URL"
      | "BASE64"
      | "PARAMETERS"
      | "STATE" = "PARAMETERS",
    readonly decodedCodeLength?: number,
  ) {
    super(code);
    this.name = "ConsoleCodeError";
  }
}
export function parseConsoleCode(value: string, expectedState: string) {
  if (!value || value.length > 4096)
    throw new ConsoleCodeError("INVALID_CONSOLE_CODE_FORMAT", "INPUT_SIZE");
  let params: URLSearchParams;
  if (value.trim().startsWith("https://")) {
    let url: URL;
    try {
      url = new URL(value.trim());
    } catch {
      throw new ConsoleCodeError(
        "INVALID_CONSOLE_CODE_FORMAT",
        "CONFIRMATION_URL",
      );
    }
    if (
      url.origin !== CONSOLE_BASE ||
      url.pathname !== "/v1/sessions/confirmation" ||
      url.username ||
      url.password ||
      url.hash
    )
      throw new ConsoleCodeError(
        "INVALID_CONSOLE_CODE_FORMAT",
        "CONFIRMATION_URL",
      );
    params = url.searchParams;
  } else {
    // Copying a wrapped code can introduce spaces/newlines. Like aws login,
    // decode the complete base64 envelope before checking its state.
    const encoded = value.replace(/[\t\n\r ]/g, "");
    if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(encoded))
      throw new ConsoleCodeError("INVALID_CONSOLE_CODE_FORMAT", "BASE64");
    params = new URLSearchParams(
      Buffer.from(encoded, "base64").toString("utf8"),
    );
  }
  const state = params.get("state") ?? "",
    code = params.get("code") ?? "";
  const a = Buffer.from(state),
    b = Buffer.from(expectedState);
  if (
    params.getAll("state").length !== 1 ||
    params.getAll("code").length !== 1 ||
    !state ||
    !code
  )
    throw new ConsoleCodeError(
      "INVALID_CONSOLE_CODE_FORMAT",
      "PARAMETERS",
      code.length,
    );
  if (a.length !== b.length || !timingSafeEqual(a, b))
    throw new ConsoleCodeError("CONSOLE_STATE_MISMATCH", "STATE", code.length);
  return code;
}
