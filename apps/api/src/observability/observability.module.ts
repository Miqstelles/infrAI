import { Injectable, Module, type OnModuleInit } from "@nestjs/common";
import { DiscoveryModule, DiscoveryService } from "@nestjs/core";
import { logEvent, observeOperation } from "./logging.js";

const domainModules = new Set([
  "AgentModule",
  "TerraformModule",
  "GitHubModule",
  "RepositoriesModule",
  "AuthModule",
  "HealthModule",
]);
const instrumented = new WeakSet<object>();

export function instrumentProvider(instance: object): number {
  if (instrumented.has(instance)) return 0;
  instrumented.add(instance);
  const prototype = Object.getPrototypeOf(instance);
  if (!prototype || prototype === Object.prototype) return 0;
  let count = 0;
  for (const method of Object.getOwnPropertyNames(prototype)) {
    if (
      method === "constructor" ||
      method.startsWith("onModule") ||
      method.startsWith("onApplication") ||
      method === "beforeApplicationShutdown"
    )
      continue;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, method);
    if (typeof descriptor?.value !== "function") continue;
    const original = descriptor.value;
    const operation = `${prototype.constructor.name}.${method}`;
    Object.defineProperty(instance, method, {
      configurable: true,
      writable: true,
      value: function (this: object, ...args: unknown[]) {
        return observeOperation(operation, () => original.apply(this, args));
      },
    });
    count++;
  }
  return count;
}

@Injectable()
export class OperationInstrumentation implements OnModuleInit {
  constructor(private readonly discovery: DiscoveryService) {}
  onModuleInit() {
    let operationsCount = 0;
    for (const provider of this.discovery.getProviders()) {
      if (
        domainModules.has(provider.host?.metatype?.name ?? "") &&
        provider.instance &&
        typeof provider.instance === "object" &&
        /(?:Repository|Service|Tools|Runner|Worker|Generator|Validator|Publisher|Provider|Guard)$/.test(
          provider.instance.constructor?.name ?? "",
        )
      )
        operationsCount += instrumentProvider(provider.instance);
    }
    logEvent("info", "observability.ready", { operationsCount });
  }
}

@Module({ imports: [DiscoveryModule], providers: [OperationInstrumentation] })
export class ObservabilityModule {}
