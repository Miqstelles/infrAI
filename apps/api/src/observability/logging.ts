import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { HttpException, type LoggerService } from "@nestjs/common";
import { humanLogMessage } from "./log-messages.js";
import { aiOutputPreview } from "./ai-output.js";

type Level = "debug" | "info" | "warn" | "error";
type Fields = Record<string, unknown>;
const levels = { debug: 10, info: 20, warn: 30, error: 40, silent: Infinity };
const context = new AsyncLocalStorage<Fields>();
const textFields = new Set([
  "requestId",
  "operationId",
  "parentOperationId",
  "operation",
  "jobId",
  "queueJobId",
  "queue",
  "projectId",
  "runId",
  "worker",
  "stage",
  "code",
  "causeCode",
  "errorType",
  "errorLocation",
  "model",
  "tool",
  "method",
  "route",
  "functionName",
  "replacement",
  "component",
  "field",
  "validationRule",
  "analysisMode",
]);
const numberFields = new Set([
  "durationMs",
  "queueWaitMs",
  "singletonEndpoints",
  "duplicateConnections",
  "dependencyAddresses",
  "proposalAttempts",
  "concurrency",
  "queues",
  "status",
  "upstreamStatus",
  "attempt",
  "inputTokens",
  "outputTokens",
  "inputChars",
  "outputChars",
  "batchFiles",
  "repairFileCount",
  "preservedFileCount",
  "schemaTypeCount",
  "contextBytes",
  "filesCount",
  "processedFiles",
  "totalFiles",
  "port",
  "operationsCount",
  "fileIndex",
  "line",
  "outputPart",
  "outputParts",
  "loggedBytes",
  "repositoryFiles",
  "relevantFiles",
  "ignoredFiles",
  "totalBytes",
  "analyzedBytes",
  "cacheHits",
  "cacheMisses",
  "extractedTraits",
  "deduplicatedTraits",
  "llmInputTokens",
  "llmOutputTokens",
  "staticAnalysisMs",
  "semanticAnalysisMs",
  "totalAnalysisMs",
  "legacyContextBytes",
  "semanticContextBytes",
]);
const boolFields = new Set([
  "retryable",
  "providerCase",
  "pricingCase",
  "numericBudget",
  "proposalAccepted",
  "firstAttemptSuccess",
  "cacheHit",
  "repeatedOutput",
  "enabled",
  "jsonOutput",
  "valid",
  "focused",
  "truncated",
]);

// Deliberate allowlist: never serialize arbitrary objects, messages, arguments or response bodies.
export function safeLogFields(fields: Fields) {
  const result: Fields = {};
  for (const [key, value] of Object.entries(fields)) {
    if (
      numberFields.has(key) &&
      typeof value === "number" &&
      Number.isFinite(value)
    )
      result[key] = value;
    else if (boolFields.has(key) && typeof value === "boolean")
      result[key] = value;
    else if (
      textFields.has(key) &&
      typeof value === "string" &&
      value.length <= 200 &&
      /^[a-zA-Z0-9_./:(){}* -]+$/.test(value) &&
      !/Bearer|gh[pousr]_|github_pat_|AKIA|PRIVATE.KEY|postgres(?:ql)?:|https?:|sb_secret_/i.test(
        value,
      )
    )
      result[key] = value;
  }
  return result;
}

export function withLogContext<T>(fields: Fields, work: () => T): T {
  return context.run({ ...context.getStore(), ...safeLogFields(fields) }, work);
}

function writeEvent(
  level: Level,
  event: string,
  fields: Fields,
  outputMessage?: string,
) {
  const configured = process.env.LOG_LEVEL ?? "info";
  if (configured === "silent") return;
  if (
    levels[level] < (levels[configured as keyof typeof levels] ?? levels.info)
  )
    return;
  try {
    const safe = safeLogFields({ ...context.getStore(), ...fields });
    const message = outputMessage ?? humanLogMessage(event, safe);
    const record = {
      timestamp: new Date().toISOString(),
      level,
      service: "infrai-api",
      event: /^[a-z][a-z0-9_.]{0,100}$/.test(event) ? event : "invalid_event",
      ...safe,
      ...(message ? { message } : {}),
    };
    // Logging is best-effort and must never change application results.
    process.stdout.write(`${JSON.stringify(record)}\n`);
  } catch {
    /* Never throw or recurse when the log sink fails. */
  }
}

export function logEvent(level: Level, event: string, fields: Fields = {}) {
  writeEvent(level, event, fields);
}

/** Explicit opt-in: only model output, sanitized before UTF-8 bounds/chunking. */
export function logAiOutput(content: string | null | undefined) {
  if (
    process.env.LOG_LEVEL === "silent" ||
    process.env.LOG_LEVEL === "error" ||
    process.env.LOG_LEVEL === "warn"
  )
    return;
  const mode = process.env.LOG_AI_OUTPUT ?? "off";
  if ((mode !== "preview" && mode !== "full") || !content?.trim()) return;
  try {
    const preview = aiOutputPreview(content, mode);
    preview.parts.forEach((part, index) =>
      writeEvent(
        "info",
        "glm.output",
        {
          outputChars: content.length,
          loggedBytes: preview.loggedBytes,
          outputPart: index + 1,
          outputParts: preview.parts.length,
          truncated: preview.truncated,
        },
        `Resposta da IA (${index + 1}/${preview.parts.length})${preview.truncated ? " — saída limitada" : ""}:\n${part}`,
      ),
    );
  } catch {
    // Previewing a response must never alter generation or expose a raw fallback.
    logEvent("warn", "glm.output_unavailable");
  }
}

export function errorFields(error: unknown): Fields {
  if (!error || typeof error !== "object") return { code: "UNKNOWN_ERROR" };
  const item = error as {
    code?: unknown;
    name?: unknown;
    stack?: unknown;
    cause?: { code?: unknown };
    upstreamStatus?: unknown;
  };
  const code =
    typeof item.code === "string" &&
    /^[A-Za-z][A-Za-z0-9_]{0,79}(?::|$)/.test(item.code)
      ? item.code.split(":")[0]
      : error instanceof HttpException
        ? `HTTP_${error.getStatus()}`
        : "UNEXPECTED_ERROR";
  // Keep a code location, not exception prose, paths, SQL, subprocess output or a full stack.
  const location =
    typeof item.stack === "string"
      ? item.stack
          .split("\n")
          .slice(1)
          .join("\n")
          .match(/([a-zA-Z0-9_.-]+\.(?:js|ts)):(\d+):(\d+)/)?.[0]
      : undefined;
  return safeLogFields({
    code,
    errorType: item.name,
    errorLocation: location,
    causeCode: item.cause?.code,
    upstreamStatus: item.upstreamStatus,
    status: error instanceof HttpException ? error.getStatus() : undefined,
  });
}

export function observeOperation<T>(operation: string, work: () => T): T {
  const parent = context.getStore()?.operationId;
  return withLogContext(
    { operation, operationId: randomUUID(), parentOperationId: parent },
    () => {
      const started = performance.now();
      logEvent("debug", "operation.started");
      const finish = () => {
        const durationMs = Math.round(performance.now() - started);
        logEvent(durationMs >= 1000 ? "info" : "debug", "operation.completed", {
          durationMs,
        });
      };
      const fail = (error: unknown) =>
        logEvent(
          error instanceof HttpException && error.getStatus() < 500
            ? "warn"
            : "error",
          "operation.failed",
          {
            ...errorFields(error),
            durationMs: Math.round(performance.now() - started),
          },
        );
      try {
        const result = work();
        // Do NOT assimilate thenables: PrismaPromise may be lazy and passed to $transaction.
        if (result instanceof Promise) void result.then(finish, fail);
        else logEvent("debug", "operation.returned");
        return result;
      } catch (error) {
        fail(error);
        throw error;
      }
    },
  );
}

/** Nest's own messages can contain arbitrary errors; keep only severity and safe component. */
export class SafeNestLogger implements LoggerService {
  log(_message: unknown, component?: string) {
    logEvent("debug", "nest.runtime", { component });
  }
  warn(_message: unknown, component?: string) {
    logEvent("warn", "nest.runtime", { component });
  }
  debug(_message: unknown, component?: string) {
    logEvent("debug", "nest.runtime", { component });
  }
  verbose(_message: unknown, component?: string) {
    logEvent("debug", "nest.runtime", { component });
  }
  error(message: unknown, _stack?: string, component?: string) {
    logEvent("error", "nest.runtime", { ...errorFields(message), component });
  }
  fatal(message: unknown, component?: string) {
    logEvent("error", "nest.fatal", { ...errorFields(message), component });
  }
}
