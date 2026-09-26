import "dotenv/config";
import { defineConfig } from "prisma/config";

// Prisma loads the complete config even for commands that do not access a database,
// such as generate and validate. The local fallback keeps those commands secret-free;
// database commands still fail unless a PostgreSQL server actually exists at this URL.
const migrationDatabaseUrl =
  process.env.DIRECT_URL ??
  "postgresql://prisma:prisma@127.0.0.1:5432/infrai";

export default defineConfig({
  schema: "prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
    initShadowDb: `
      DO $$
      BEGIN
        CREATE ROLE anon NOLOGIN;
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$;
      DO $$
      BEGIN
        CREATE ROLE authenticated NOLOGIN;
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$;
      DO $$
      BEGIN
        CREATE ROLE service_role NOLOGIN BYPASSRLS;
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$;
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE TABLE IF NOT EXISTS auth.users (
        id UUID PRIMARY KEY,
        email TEXT NOT NULL,
        raw_user_meta_data JSONB NOT NULL DEFAULT '{}'::jsonb
      );
      CREATE OR REPLACE FUNCTION auth.uid()
      RETURNS UUID
      LANGUAGE sql
      STABLE
      AS 'SELECT NULLIF(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
    `,
  },
  datasource: {
    url: migrationDatabaseUrl,
    ...(process.env.SHADOW_DATABASE_URL
      ? { shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL }
      : {}),
  },
  experimental: {
    externalTables: true,
  },
  tables: {
    external: ["auth.users"],
  },
});
