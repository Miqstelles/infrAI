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
  protectedInputs?: unknown,
) {
  if (!text || Buffer.byteLength(text) > 2_000_000)
    throw new Error("PLAN_LOG_SIZE");
  const secrets = new Set([
    credentials.accessKeyId,
    credentials.secretAccessKey,
    credentials.sessionToken,
  ]);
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
  collect(protectedInputs, true);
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
  return limitPlanLog(redactAiText(text, true));
}

export function limitPlanLog(text: string) {
  if (Buffer.byteLength(text) <= planLogMaxBytes) return text;
  return (
    Buffer.from(text)
      .subarray(0, planLogMaxBytes - 64)
      .toString("utf8")
      .replace(/\uFFFD$/, "") + "\n[Saída truncada pelo infrAI]"
  );
}

export function terraformErrors(stdout: string, stderr: string) {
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
      const message = line.replace(/^\s*│\s*/, "").trim();
      if (/^Error: .+/.test(message)) diagnostics.add(message);
    }
  }
  return [...diagnostics].join("\n\n");
}

export function summarizeTerraformPlan(stdout: string) {
  const lines: string[] = [];
  const actions: Record<string, string> = {
    create: "Criar",
    update: "Alterar",
    delete: "Excluir",
    replace: "Substituir",
    read: "Consultar",
    forget: "Remover do estado",
  };
  for (const line of stdout.split("\n")) {
    try {
      const event = JSON.parse(line) as {
        type?: string;
        change?: { action?: string; resource?: { addr?: string } };
      };
      if (event?.type !== "planned_change") continue;
      const action = event.change?.action;
      const address = event.change?.resource?.addr;
      if (
        action &&
        Object.hasOwn(actions, action) &&
        typeof address === "string" &&
        /^[A-Za-z0-9_.-]+(?:\[\d+\])?(?:\.[A-Za-z0-9_-]+(?:\[\d+\])?)*$/.test(
          address,
        ) &&
        address.length <= 300
      )
        lines.push(`${actions[action]} ${address}`);
      if (lines.length === 1000) break;
    } catch {
      // Only the structured Terraform events contribute to the summary.
    }
  }
  return lines;
}
