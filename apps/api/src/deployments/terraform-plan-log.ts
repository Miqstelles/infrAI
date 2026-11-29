import { redactAiText } from "../observability/ai-output.js";
import { planLogMaxBytes } from "./deployment.contracts.js";

const secretKey =
  /password|passwd|senha|secret|credential|private[_-]?key|api[_-]?key|access[_-]?key|authorization|cookie|token|database[_-]?url|connection[_-]?string/i;

export function redactTerraformPlan(
  text: string,
  plan: {
    variables?: unknown;
    resource_changes?: Array<{ change?: unknown }>;
    output_changes?: Record<string, unknown>;
  },
  credentials: {
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken: string;
  },
) {
  if (!text || Buffer.byteLength(text) > planLogMaxBytes)
    throw new Error("PLAN_LOG_SIZE");
  const secrets = new Set(Object.values(credentials));
  function collect(value: unknown, mask: unknown = false): void {
    if (typeof value === "string") {
      if (mask === true && value) secrets.add(value);
      return;
    }
    if (!value || typeof value !== "object") return;
    if (secrets.size > 500) throw new Error("PLAN_LOG_SECRET_LIMIT");
    const fields =
      mask && typeof mask === "object" ? (mask as Record<string, unknown>) : {};
    for (const [key, item] of Object.entries(value))
      collect(item, mask === true || secretKey.test(key) ? true : fields[key]);
  }
  function collectChange(change: unknown, sensitive = false) {
    if (!change || typeof change !== "object") return;
    const values = change as Record<string, unknown>;
    collect(values.before, sensitive || values.before_sensitive);
    collect(values.after, sensitive || values.after_sensitive);
  }
  collect(plan.variables);
  for (const resource of plan.resource_changes ?? [])
    collectChange(resource.change);
  for (const [key, change] of Object.entries(plan.output_changes ?? {}))
    collectChange(change, secretKey.test(key));

  for (const value of [...secrets]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)) {
    text = text.replaceAll(JSON.stringify(value), "(sensitive value)");
    if (value.length >= 8) text = text.replaceAll(value, "(sensitive value)");
  }
  return redactAiText(text, true);
}
