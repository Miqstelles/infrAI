import { redactAiText } from "../observability/ai-output.js";
import { planLogMaxBytes } from "./deployment.contracts.js";

const secretKey =
  /password|passwd|senha|secret|credential|private[_-]?key|api[_-]?key|access[_-]?key|authorization|cookie|token|database[_-]?url|connection[_-]?string/i;

export function redactTerraformPlan(
  text: string,
  plan: {
    variables?: unknown;
    configuration?: {
      root_module?: {
        variables?: Record<string, { sensitive?: boolean; default?: unknown }>;
      };
    };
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
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      if (mask === true && value !== "") secrets.add(String(value));
      if (secrets.size > 500) throw new Error("PLAN_LOG_SECRET_LIMIT");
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
  for (const [key, variable] of Object.entries(
    plan.configuration?.root_module?.variables ?? {},
  )) {
    if (!variable.sensitive && !secretKey.test(key)) continue;
    collect(variable.default, true);
    if (plan.variables && typeof plan.variables === "object")
      collect((plan.variables as Record<string, unknown>)[key], true);
  }
  for (const resource of plan.resource_changes ?? [])
    collectChange(resource.change);
  for (const [key, change] of Object.entries(plan.output_changes ?? {}))
    collectChange(change, secretKey.test(key));

  for (const value of [...secrets]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)) {
    text = text.replaceAll(JSON.stringify(value), "(sensitive value)");
    if (value.length >= 8) {
      text = text.replaceAll(value, "(sensitive value)");
    } else {
      const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      text = text.replace(
        new RegExp(`(?<!\\w)${escaped}(?!\\w)`, "g"),
        "(sensitive value)",
      );
    }
  }
  return redactAiText(text, true);
}

export function terraformApplyErrors(stdout: string, stderr: string) {
  const diagnostics = new Set<string>();
  for (const line of [stdout, stderr].join("\n").split("\n")) {
    let event: {
      type?: string;
      diagnostic?: { severity?: string; summary?: unknown; detail?: unknown };
    };
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const diagnostic = event?.diagnostic;
    if (event?.type !== "diagnostic" || diagnostic?.severity !== "error")
      continue;
    const message = [diagnostic.summary, diagnostic.detail]
      .filter(
        (part): part is string => typeof part === "string" && !!part.trim(),
      )
      .join("\n");
    if (message) diagnostics.add(message);
  }
  if (!diagnostics.size) {
    for (const line of stderr.split("\n")) {
      if (/^\s*Error: .+/.test(line)) diagnostics.add(line.trim());
    }
  }
  return [...diagnostics].join("\n\n");
}
