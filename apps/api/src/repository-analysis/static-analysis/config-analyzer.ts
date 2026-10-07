import type { InfrastructureTrait } from "../contracts.js";
import { makeTrait } from "./trait-factory.js";
export function analyzeConfiguration(
  path: string,
  content: string,
  component: string,
): InfrastructureTrait[] {
  const traits: InfrastructureTrait[] = [];
  const add = (
    category: InfrastructureTrait["category"],
    technology: string,
    line: number,
    description: string,
    metadata: InfrastructureTrait["metadata"] = {},
  ) =>
    traits.push(
      makeTrait(
        component,
        category,
        technology,
        { file: path, line, description },
        1,
        metadata,
      ),
    );
  // These formats have explicit declarations; JS/TS is handled by the compiler AST.
  if (path.endsWith(".prisma")) {
    for (const m of content.matchAll(/datasource\s+\w+\s*\{([^}]+)\}/g)) {
      const provider =
        /provider\s*=\s*"(postgresql|mysql|sqlite|mongodb|sqlserver|cockroachdb)"/.exec(
          m[1]!,
        );
      if (provider)
        add(
          "database",
          provider[1]!,
          content.slice(0, m.index! + m[0].indexOf("provider")).split("\n")
            .length,
          "Prisma datasource provider",
        );
    }
  }
  if (/Dockerfile(?:\.[^/]+)?$/.test(path))
    content.split("\n").forEach((line, index) => {
      const runtime =
        /^FROM\s+(?:[\w./-]+\/)?(node|python|openjdk|eclipse-temurin|golang)(?::|\s|$)/i.exec(
          line,
        )?.[1];
      if (runtime)
        add("compute", runtime, index + 1, "Container base runtime", {
          runtime: /openjdk|temurin/.test(runtime) ? "java" : runtime,
        });
      const port = /^EXPOSE\s+(\d+)/i.exec(line)?.[1];
      if (port && +port <= 65535)
        add(
          "network",
          "http",
          index + 1,
          "Container exposes port (visibility requires confirmation)",
          { port: +port, protocol: "http" },
        );
    });
  if (/compose.*\.ya?ml$/.test(path))
    content.split("\n").forEach((line, index) => {
      const image =
        /^\s*image:\s*["']?(postgres|mysql|mongo|redis|rabbitmq|(?:bitnami\/)?kafka)(?::|\s|["']|$)/.exec(
          line,
        )?.[1];
      if (image) {
        const technology =
          (
            { postgres: "postgresql", mongo: "mongodb" } as Record<
              string,
              string
            >
          )[image] ?? image.replace("bitnami/", "");
        add(
          ["redis"].includes(image)
            ? "cache"
            : /kafka|rabbit/.test(image)
              ? "queue"
              : "database",
          technology,
          index + 1,
          "Compose service image",
        );
      }
    });
  return traits;
}
