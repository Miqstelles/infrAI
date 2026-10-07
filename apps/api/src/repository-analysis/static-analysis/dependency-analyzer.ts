import type { InfrastructureTrait } from "../contracts.js";
import { makeTrait } from "./trait-factory.js";
type Signal = {
  category: InfrastructureTrait["category"];
  technology: string;
  runtime?: string;
  framework?: string;
  provider?: InfrastructureTrait["provider"];
};
export const dependencySignals: Record<string, Signal> = {
  next: {
    category: "compute",
    technology: "nextjs",
    runtime: "node",
    framework: "nextjs",
  },
  react: {
    category: "compute",
    technology: "react",
    runtime: "browser",
    framework: "react",
  },
  "@nestjs/core": {
    category: "compute",
    technology: "nestjs",
    runtime: "node",
    framework: "nestjs",
  },
  express: {
    category: "compute",
    technology: "express",
    runtime: "node",
    framework: "express",
  },
  fastify: {
    category: "compute",
    technology: "fastify",
    runtime: "node",
    framework: "fastify",
  },
  prisma: { category: "external-service", technology: "prisma" },
  "@prisma/client": { category: "external-service", technology: "prisma" },
  typeorm: { category: "external-service", technology: "typeorm" },
  sequelize: { category: "external-service", technology: "sequelize" },
  hono: {
    category: "compute",
    technology: "hono",
    runtime: "node",
    framework: "hono",
  },
  fastapi: {
    category: "compute",
    technology: "fastapi",
    runtime: "python",
    framework: "fastapi",
  },
  django: {
    category: "compute",
    technology: "django",
    runtime: "python",
    framework: "django",
  },
  pg: { category: "database", technology: "postgresql" },
  psycopg2: { category: "database", technology: "postgresql" },
  mysql: { category: "database", technology: "mysql" },
  mysql2: { category: "database", technology: "mysql" },
  mongoose: { category: "database", technology: "mongodb" },
  mongodb: { category: "database", technology: "mongodb" },
  redis: { category: "cache", technology: "redis" },
  ioredis: { category: "cache", technology: "redis" },
  "@elastic/elasticsearch": {
    category: "database",
    technology: "elasticsearch",
  },
  "@opensearch-project/opensearch": {
    category: "database",
    technology: "opensearch",
  },
  bull: { category: "queue", technology: "bull" },
  bullmq: { category: "queue", technology: "bullmq" },
  kafkajs: { category: "queue", technology: "kafka" },
  amqplib: { category: "queue", technology: "rabbitmq" },
  cloudinary: { category: "object-storage", technology: "cloudinary" },
  "@aws-sdk/client-s3": {
    category: "object-storage",
    technology: "s3",
    provider: "aws",
  },
  "@aws-sdk/client-sqs": {
    category: "queue",
    technology: "sqs",
    provider: "aws",
  },
  "@aws-sdk/client-sns": {
    category: "event-bus",
    technology: "sns",
    provider: "aws",
  },
  "@aws-sdk/client-dynamodb": {
    category: "database",
    technology: "dynamodb",
    provider: "aws",
  },
  "@aws-sdk/client-kinesis": {
    category: "event-bus",
    technology: "kinesis",
    provider: "aws",
  },
  "@aws-sdk/client-eventbridge": {
    category: "event-bus",
    technology: "eventbridge",
    provider: "aws",
  },
  "@aws-sdk/client-secrets-manager": {
    category: "external-service",
    technology: "secrets-manager",
    provider: "aws",
  },
  "@aws-sdk/client-ses": {
    category: "external-service",
    technology: "ses",
    provider: "aws",
  },
  "@grpc/grpc-js": { category: "network", technology: "grpc" },
  ws: { category: "network", technology: "websocket" },
  "socket.io": { category: "network", technology: "websocket" },
  multer: { category: "object-storage", technology: "local-uploads" },
  "node-cron": { category: "scheduled-job", technology: "cron" },
  "@nestjs/schedule": { category: "scheduled-job", technology: "cron" },
};
export function dependencyTrait(
  dependency: string,
  component: string,
  file: string,
  line?: number,
  confidence = 0.8,
) {
  const signal = dependencySignals[dependency];
  if (!signal) return undefined;
  return makeTrait(
    component,
    signal.category,
    signal.technology,
    {
      file,
      ...(line ? { line } : {}),
      description: `Dependency/import: ${dependency}`,
    },
    confidence,
    {
      ...(signal.runtime ? { runtime: signal.runtime } : {}),
      ...(signal.framework ? { framework: signal.framework } : {}),
    },
    signal.provider,
  );
}
export function analyzeDependencies(
  path: string,
  content: string,
  component: string,
): InfrastructureTrait[] {
  let dependencies: string[] = [];
  if (path.endsWith("package.json")) {
    try {
      const json = JSON.parse(content) as Record<string, unknown>;
      // Build/test dependencies do not establish deployed infrastructure.
      const deps = json.dependencies;
      dependencies = Array.isArray(deps)
        ? deps.filter((d) => typeof d === "string")
        : deps && typeof deps === "object"
          ? Object.keys(deps)
          : [];
    } catch {
      return [];
    }
  } else {
    dependencies = Object.keys(dependencySignals).filter((d) =>
      new RegExp(
        `(?:^|[\\s"'])${d.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:[\\s"'=<>\\[]|$)`,
        "im",
      ).test(content),
    );
    if (/spring-boot/.test(content))
      return [
        makeTrait(
          component,
          "compute",
          "spring-boot",
          { file: path, description: "Spring Boot dependency" },
          0.9,
          { runtime: "java", framework: "spring-boot" },
        ),
      ];
  }
  return dependencies.flatMap((d) => {
    const trait = dependencyTrait(d, component, path);
    return trait ? [trait] : [];
  });
}
