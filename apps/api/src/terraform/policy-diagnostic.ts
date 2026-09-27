export const MAX_POLICY_HINT_BYTES = 12000;
const diagnosticCodes = new Set([
  "DEPENDENCIES_NOT_APPROVED",
  "FUNCTION_NOT_ALLOWED",
  "PROVIDER_FUNCTION_NOT_ALLOWED",
]);

/** Only bounded diagnostics produced by explicitly supported policy checks cross the process boundary. */
export function policyRepairHint(code: unknown, hint: unknown) {
  return typeof code === "string" &&
    diagnosticCodes.has(code) &&
    typeof hint === "string" &&
    hint.length > 0 &&
    Buffer.byteLength(hint) <= MAX_POLICY_HINT_BYTES
    ? hint
    : undefined;
}
