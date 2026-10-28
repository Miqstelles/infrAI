import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { Prisma } from "../generated/prisma/client.js";
import { digest, type ArtifactFile } from "./aws-template.js";
import { awsCostRegion, costEstimateSchema, type CostEstimate } from "./cost-estimate.contracts.js";
import { logEvent } from "../observability/logging.js";
import { sanitizeLlmText } from "../repository-analysis/source-sanitizer.js";

const execute = promisify(execFile);
const money = z.union([z.string().regex(/^\d{1,18}(?:\.\d{1,24})?$/), z.number().finite().nonnegative().max(1e15)]).transform((value) => new Prisma.Decimal(String(value)).toFixed(12)).nullable().optional();
const componentSchema = z.object({ name: z.string().max(200), total_monthly_cost: money, usage_based: z.boolean().default(false), usage_unknown: z.boolean().default(false) });
type RawResource = { name: string; type: string; is_supported: boolean; is_free: boolean; cost_components: z.infer<typeof componentSchema>[]; subresources: RawResource[] };
const resourceSchema: z.ZodType<RawResource> = z.lazy(() => z.object({
  name: z.string().max(240).regex(/^[a-zA-Z0-9_.\[\]"-]+$/),
  type: z.string().max(120).regex(/^[a-zA-Z0-9_-]+$/),
  is_supported: z.boolean(), is_free: z.boolean(),
  cost_components: z.array(componentSchema).max(150).default([]),
  subresources: z.array(resourceSchema).max(150).default([]),
}));
const scanSchema = z.object({
  currency: z.literal("USD"),
  projects: z.array(z.object({
    resources: z.array(resourceSchema).max(300),
    diagnostics: z.array(z.unknown()).max(1000).optional(),
  })).max(10),
});

function sum(values: Array<string | null | undefined>) {
  return values.reduce<Prisma.Decimal>((total, value) => total.plus(value ?? "0"), new Prisma.Decimal(0)).toFixed(6);
}

/** Accepts the pinned v2 CLI format, never arbitrary diagnostics, paths or tags. */
export function parseInfracostScan(raw: unknown, base: CostEstimate, failed = false): CostEstimate {
  const scan = scanSchema.parse(raw);
  let visited = 0;
  const convert = (resource: RawResource): CostEstimate["resources"][number] => {
    if (++visited > 300) throw new Error("INFRACOST_RESOURCE_LIMIT");
    const nested = resource.subresources.map(convert);
    const components = resource.cost_components.map((component) => ({
      name: sanitizeLlmText(component.name).slice(0, 200),
      monthlyCost: component.usage_unknown ? null : component.total_monthly_cost ?? null,
      usageBased: component.usage_based,
      usageUnknown: component.usage_unknown,
    }));
    const values = [...components.map((c) => c.monthlyCost), ...nested.map((r) => r.monthlyCost)];
    const hasKnownCost = values.some((value) => value !== null);
    const incomplete = components.some((c) => c.monthlyCost === null || c.usageBased) || nested.some((r) => !["ESTIMATED", "FREE"].includes(r.status));
    const status = resource.is_free ? "FREE" : !resource.is_supported ? "UNSUPPORTED" : !hasKnownCost ? "UNKNOWN" : incomplete ? "PARTIAL" : "ESTIMATED";
    return { address: resource.name, type: resource.type, status,
      monthlyCost: status === "FREE" ? "0.000000" : ["UNSUPPORTED", "UNKNOWN"].includes(status) ? null : sum(values),
      components: [...components, ...nested.flatMap((r) => r.components)].slice(0, 150),
    };
  };
  const resources = scan.projects.flatMap((p) => p.resources.map(convert));
  const coverage = {
    estimated: resources.filter((r) => ["ESTIMATED", "PARTIAL"].includes(r.status)).length,
    free: resources.filter((r) => r.status === "FREE").length,
    unestimated: resources.filter((r) => ["UNSUPPORTED", "UNKNOWN"].includes(r.status)).length,
  };
  const warnings: CostEstimate["warnings"] = [];
  if (resources.some((r) => r.components.some((c) => c.usageBased))) warnings.push("USAGE_ASSUMPTIONS");
  if (resources.some((r) => r.components.some((c) => c.usageUnknown))) warnings.push("UNKNOWN_USAGE");
  if (resources.some((r) => r.status === "UNSUPPORTED")) warnings.push("UNSUPPORTED_RESOURCES");
  if (failed || scan.projects.some((p) => p.diagnostics?.length)) warnings.push("SCAN_DIAGNOSTICS");
  const known = resources.filter((r) => r.monthlyCost !== null);
  if (!known.length) warnings.push("NO_PRICED_RESOURCES");
  return costEstimateSchema.parse({ ...base, resources, coverage, warnings,
    status: !known.length ? "UNAVAILABLE" : warnings.length || coverage.unestimated || resources.some((r) => r.status === "PARTIAL") ? "PARTIAL" : "ESTIMATED",
    totalMonthlyCost: known.length ? sum(known.map((r) => r.monthlyCost)) : null,
    errorCode: null,
  });
}

@Injectable()
export class InfracostRunner {
  constructor(private readonly config: ConfigService) {}
  async scan(files: ArtifactFile[], token: string, awsRegion: string, signal: AbortSignal) {
    const directory = await mkdtemp(join(tmpdir(), "infrai-infracost-"));
    try {
      const selected = files.filter((file) => file.path.endsWith(".tf"));
      if (!selected.length || selected.length > 28 || selected.reduce((n, f) => n + Buffer.byteLength(f.content), 0) > 300000 ||
          selected.some((file) => !/^infra\/terraform\/[a-z][a-z0-9_-]{0,60}\.tf$/.test(file.path)))
        throw new Error("INVALID_FILES");
      for (const file of selected) await writeFile(join(directory, file.path.slice("infra/terraform/".length)), file.content, { mode: 0o600 });
      await writeFile(join(directory, "estimate.auto.tfvars.json"), JSON.stringify({ aws_region: awsRegion }), { mode: 0o600 });
      const env = {
        PATH: process.env.PATH,
        HOME: directory,
        XDG_CONFIG_HOME: join(directory, "config"),
        XDG_CACHE_HOME: join(directory, "cache"),
        INFRACOST_CLI_PLUGIN_CACHE_DIRECTORY: this.config.get<string>("INFRACOST_CACHE_DIR") ?? join(tmpdir(), "infrai-infracost-plugins"),
        INFRACOST_CLI_AUTHENTICATION_TOKEN: token,
        ...(this.config.get<string>("INFRACOST_CLI_ORG") ? { INFRACOST_CLI_ORG: this.config.get<string>("INFRACOST_CLI_ORG")! } : {}),
        AWS_EC2_METADATA_DISABLED: "true",
        CHECKPOINT_DISABLE: "1",
      };
      const options = { cwd: directory, env, signal, timeout: 45_000, maxBuffer: 4_000_000 };
      let stdout: string;
      let failed = false;
      try {
        stdout = (await execute(this.config.get<string>("INFRACOST_BINARY") ?? "infracost", ["scan", ".", "--json", "--no-color", "--currency", "USD", "--access-token-use-cache=false"], options)).stdout;
      } catch (error) {
        signal.throwIfAborted();
        if ((error as { code?: unknown }).code === "ENOENT") throw new Error("CLI_UNAVAILABLE");
        if (!(error as { stdout?: string }).stdout?.trim()) throw new Error("ESTIMATION_FAILED");
        stdout = (error as { stdout: string }).stdout;
        failed = true;
      }
      return { output: JSON.parse(stdout), failed };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

@Injectable()
export class InfracostService {
  constructor(private readonly config: ConfigService, private readonly runner: InfracostRunner) {}
  async estimate(files: ArtifactFile[], signal?: AbortSignal, region?: string, validated = true): Promise<CostEstimate> {
    const configuredRegion = awsCostRegion.safeParse(region ?? this.config.get<string>("INFRACOST_AWS_REGION") ?? "us-east-1");
    const awsRegion = configuredRegion.success ? configuredRegion.data : "us-east-1";
    const base: CostEstimate = { source: "INFRACOST", cliVersion: "2.18.2", status: "UNAVAILABLE", currency: "USD",
      terraformHash: digest(files), estimatedAt: new Date().toISOString(), awsRegion, totalMonthlyCost: null,
      resources: [], coverage: { estimated: 0, free: 0, unestimated: 0 }, warnings: [], errorCode: null,
    };
    if (!configuredRegion.success) return { ...base, errorCode: "ESTIMATION_FAILED" };
    if (!validated) return { ...base, status: "INVALID_TERRAFORM", errorCode: "INVALID_TERRAFORM" };
    const token = this.config.get<string>("INFRACOST_CLI_AUTHENTICATION_TOKEN")?.trim();
    if (!token || this.config.get<string>("INFRACOST_ENABLED") === "false") return { ...base, status: "NOT_CONFIGURED", errorCode: "NOT_CONFIGURED" };
    signal?.throwIfAborted();
    const deadline = AbortSignal.timeout(45_000);
    const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const started = performance.now();
    try {
      const result = await this.runner.scan(files, token, awsRegion, combined);
      const parsed = parseInfracostScan(result.output, base, result.failed);
      logEvent("info", "infracost.estimate_completed", { durationMs: Math.round(performance.now() - started), filesCount: files.length });
      return parsed;
    } catch (error) {
      signal?.throwIfAborted();
      const code = deadline.aborted ? "ESTIMATION_TIMEOUT" : error instanceof z.ZodError || error instanceof SyntaxError ? "INVALID_RESPONSE" : error instanceof Error && ["CLI_UNAVAILABLE", "INVALID_FILES"].includes(error.message) ? error.message as "CLI_UNAVAILABLE" | "INVALID_FILES" : "ESTIMATION_FAILED";
      logEvent("warn", "infracost.estimate_failed", { code, durationMs: Math.round(performance.now() - started) });
      return { ...base, errorCode: code };
    }
  }
}
