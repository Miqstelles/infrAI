import {
  architectureIRSchema,
  type ArchitectureIR,
  type InfrastructureTrait,
  type CachedFileAnalysis,
} from "../contracts.js";
import { uniqueEvidence } from "../traits/trait-deduplicator.js";
export function buildArchitectureIR(
  repository: ArchitectureIR["repository"],
  analyses: CachedFileAnalysis[],
  traits: InfrastructureTrait[],
): ArchitectureIR {
  const questions: ArchitectureIR["unresolvedQuestions"] = [];
  const components = [...new Set(analyses.map((a) => a.component))]
    .sort()
    .map((id) => {
      const own = traits.filter((t) => t.usedBy.includes(id));
      const compute = own
        .filter((t) => t.category === "compute")
        .sort(
          (a, b) =>
            (b.metadata?.framework === "react" ? 0 : 1) -
            (a.metadata?.framework === "react" ? 0 : 1),
        );
      const framework = compute.find((t) => t.metadata?.framework)?.metadata
        ?.framework;
      const runtime =
        compute.find((t) => t.metadata?.runtime)?.metadata?.runtime ??
        (/\.[cm]?[jt]s$/.test(id) ? "node" : undefined);
      const network = own.find(
        (t) => t.category === "network" && t.metadata?.port,
      );
      const type = /worker|consumer|processor/.test(id)
        ? ("worker" as const)
        : framework && ["nextjs", "react"].includes(framework)
          ? ("frontend" as const)
          : framework &&
              [
                "nestjs",
                "express",
                "fastify",
                "hono",
                "fastapi",
                "django",
                "spring-boot",
              ].includes(framework)
            ? ("api" as const)
            : ("service" as const);
      questions.push({
        id: `visibility:${id}`,
        question: `Is ${id} publicly accessible or internal?`,
        relevantSymbols: [],
        confidence: 0.5,
      });
      return {
        id,
        name: id.split("/").at(-1)!,
        path: id,
        type,
        ...(runtime ? { runtime } : {}),
        ...(framework ? { framework } : {}),
        ...(network?.metadata?.port ? { port: network.metadata.port } : {}),
        public: false,
        confidence: framework || type === "worker" ? 0.8 : 0.6,
        traits: own.map((t) => t.id),
        evidence: uniqueEvidence(own.flatMap((t) => t.evidence)),
      };
    });
  const resources: ArchitectureIR["resources"] = [],
    dependencies: ArchitectureIR["dependencies"] = [];
  for (const trait of traits) {
    if (trait.confidence < 0.6) {
      questions.push({
        id: `uncertain:${trait.id}`,
        question: `Confirm ${trait.technology ?? trait.category} inferred from ${trait.evidence[0]!.file}`,
        relevantSymbols: trait.evidence
          .flatMap((e) => (e.symbol ? [e.symbol] : []))
          .slice(0, 20),
        confidence: trait.confidence,
      });
      continue;
    }
    const type = resourceType(trait);
    if (!type) continue;
    resources.push({
      id: trait.id,
      type,
      ...(trait.technology ? { technology: trait.technology } : {}),
      usedBy: trait.usedBy,
      confidence: trait.confidence,
      evidence: trait.evidence,
    });
    for (const component of trait.usedBy) {
      const evidence = trait.evidence.filter((e) =>
        analyses.some((a) => a.component === component && a.path === e.file),
      );
      if (!evidence.length) continue;
      const consumer = evidence.some((e) =>
        /consumer|ReceiveMessage|Processor|Consumer|Worker/.test(e.description),
      );
      const producer = evidence.some((e) =>
        /producer|SendMessage|Publish|PutRecord/.test(e.description),
      );
      const messaging = ["queue", "event-stream"].includes(type);
      const connectionType =
        type === "object-storage"
          ? ("storage" as const)
          : type === "event-stream"
            ? ("event" as const)
            : type === "cache"
              ? ("cache" as const)
              : type === "queue"
                ? ("queue" as const)
                : ("database" as const);
      if (consumer && messaging)
        dependencies.push({
          from: trait.id,
          to: component,
          type: connectionType,
          confidence: trait.confidence,
          evidence,
        });
      if (!consumer || producer || !messaging)
        dependencies.push({
          from: component,
          to: trait.id,
          type: connectionType,
          confidence: trait.confidence,
          evidence,
        });
    }
    if (!trait.metadata?.resourceKey && trait.usedBy.length > 1)
      questions.push({
        id: `identity:${trait.id}`,
        question: `Do ${trait.usedBy.slice(0, 8).join(", ")} use the same ${trait.technology} resource? Identity is unspecified.`,
        relevantSymbols: [],
        confidence: 0.5,
      });
  }
  for (const component of components.filter((c) => c.type === "worker"))
    questions.push({
      id: `worker:${component.id}`,
      question: `How does ${component.name} receive work? Verify polling, queues and scheduling.`,
      relevantSymbols: [component.name.replace(/\.[cm]?[jt]s$/, "")],
      confidence: 0.5,
    });
  for (const trait of traits.filter(
    (t) =>
      t.category === "external-service" &&
      ["prisma", "typeorm", "sequelize"].includes(t.technology ?? ""),
  ))
    if (
      !resources.some(
        (r) =>
          r.usedBy.some((id) => trait.usedBy.includes(id)) &&
          /database/.test(r.type),
      )
    )
      questions.push({
        id: `database:${trait.id}`,
        question: `Which database provider is configured for ${trait.technology}? The ORM alone does not determine it.`,
        relevantSymbols: [],
        confidence: 0.5,
      });
  return architectureIRSchema.parse({
    version: "architecture-ir@1",
    repository,
    components,
    resources,
    dependencies,
    environmentVariables: [
      ...new Set(analyses.flatMap((a) => a.environmentVariables)),
    ].sort(),
    unresolvedQuestions: questions,
    confidence: traits.length
      ? traits.reduce((n, t) => n + t.confidence, 0) / traits.length
      : 0,
  });
}
export function resourceType(
  trait: InfrastructureTrait,
): ArchitectureIR["resources"][number]["type"] | undefined {
  if (trait.category === "database")
    return [
      "postgresql",
      "mysql",
      "sqlite",
      "sqlserver",
      "cockroachdb",
    ].includes(trait.technology ?? "")
      ? "relational-database"
      : "nosql-database";
  return (
    {
      cache: "cache",
      queue: "queue",
      "object-storage": "object-storage",
      "event-bus": "event-stream",
    } as const
  )[trait.category as "cache" | "queue" | "object-storage" | "event-bus"];
}
