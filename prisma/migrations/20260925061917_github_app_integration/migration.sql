-- CreateEnum
CREATE TYPE "github_account_type" AS ENUM ('USER', 'ORGANIZATION');

-- CreateEnum
CREATE TYPE "github_installation_status" AS ENUM ('ACTIVE', 'SUSPENDED', 'REMOVED');

-- CreateEnum
CREATE TYPE "github_repository_selection" AS ENUM ('ALL', 'SELECTED');

-- CreateEnum
CREATE TYPE "repository_delivery_status" AS ENUM ('PENDENTE', 'PROCESSANDO', 'PULL_REQUEST_ABERTO', 'CONCLUIDA', 'FALHOU');

-- CreateEnum
CREATE TYPE "source_snapshot_kind" AS ENUM ('ZIP_UPLOAD', 'GITHUB_REPOSITORY');

-- AlterTable
ALTER TABLE "source_snapshots" ADD COLUMN     "commit_sha" CHAR(40),
ADD COLUMN     "git_ref" VARCHAR(255),
ADD COLUMN     "kind" "source_snapshot_kind" NOT NULL DEFAULT 'ZIP_UPLOAD',
ADD COLUMN     "repository_connection_id" UUID;

-- CreateTable
CREATE TABLE "github_installations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "owner_id" UUID NOT NULL,
    "github_installation_id" BIGINT NOT NULL,
    "account_id" BIGINT NOT NULL,
    "account_login" VARCHAR(255) NOT NULL,
    "account_type" "github_account_type" NOT NULL,
    "repository_selection" "github_repository_selection" NOT NULL,
    "status" "github_installation_status" NOT NULL DEFAULT 'ACTIVE',
    "permissions" JSONB NOT NULL,
    "installed_at" TIMESTAMPTZ(6) NOT NULL,
    "suspended_at" TIMESTAMPTZ(6),
    "removed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "github_installations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "repository_connections" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "installation_id" UUID NOT NULL,
    "github_repository_id" BIGINT NOT NULL,
    "owner_login" VARCHAR(255) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "full_name" VARCHAR(512) NOT NULL,
    "default_branch" VARCHAR(255) NOT NULL,
    "private" BOOLEAN NOT NULL,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "connected_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disconnected_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "repository_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "repository_deliveries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "generation_id" UUID NOT NULL,
    "repository_connection_id" UUID NOT NULL,
    "status" "repository_delivery_status" NOT NULL DEFAULT 'PENDENTE',
    "base_branch" VARCHAR(255) NOT NULL,
    "base_commit_sha" CHAR(40) NOT NULL,
    "head_branch" VARCHAR(255) NOT NULL,
    "head_commit_sha" CHAR(40),
    "pull_request_number" INTEGER,
    "pull_request_url" TEXT,
    "sanitized_error" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "repository_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "github_installations_github_installation_id_key" ON "github_installations"("github_installation_id");

-- CreateIndex
CREATE INDEX "github_installations_owner_id_status_idx" ON "github_installations"("owner_id", "status");

-- CreateIndex
CREATE INDEX "github_installations_account_login_idx" ON "github_installations"("account_login");

-- CreateIndex
CREATE UNIQUE INDEX "repository_connections_project_id_key" ON "repository_connections"("project_id");

-- CreateIndex
CREATE INDEX "repository_connections_installation_id_disconnected_at_idx" ON "repository_connections"("installation_id", "disconnected_at");

-- CreateIndex
CREATE UNIQUE INDEX "repository_connections_installation_id_github_repository_id_key" ON "repository_connections"("installation_id", "github_repository_id");

-- CreateIndex
CREATE UNIQUE INDEX "repository_deliveries_generation_id_key" ON "repository_deliveries"("generation_id");

-- CreateIndex
CREATE INDEX "repository_deliveries_repository_connection_id_created_at_idx" ON "repository_deliveries"("repository_connection_id", "created_at");

-- CreateIndex
CREATE INDEX "repository_deliveries_status_created_at_idx" ON "repository_deliveries"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "repository_deliveries_repository_connection_id_pull_request_key" ON "repository_deliveries"("repository_connection_id", "pull_request_number");

-- CreateIndex
CREATE INDEX "source_snapshots_repository_connection_id_created_at_idx" ON "source_snapshots"("repository_connection_id", "created_at");

-- AddForeignKey
ALTER TABLE "github_installations" ADD CONSTRAINT "github_installations_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "repository_connections" ADD CONSTRAINT "repository_connections_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "repository_connections" ADD CONSTRAINT "repository_connections_installation_id_fkey" FOREIGN KEY ("installation_id") REFERENCES "github_installations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "repository_deliveries" ADD CONSTRAINT "repository_deliveries_generation_id_fkey" FOREIGN KEY ("generation_id") REFERENCES "artifact_generations"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "repository_deliveries" ADD CONSTRAINT "repository_deliveries_repository_connection_id_fkey" FOREIGN KEY ("repository_connection_id") REFERENCES "repository_connections"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "source_snapshots" ADD CONSTRAINT "source_snapshots_repository_connection_id_fkey" FOREIGN KEY ("repository_connection_id") REFERENCES "repository_connections"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Domain and security invariants not expressible in Prisma Schema.
ALTER TABLE "public"."github_installations"
  ADD CONSTRAINT "github_installations_external_ids_check" CHECK (
    "github_installation_id" > 0 AND "account_id" > 0
  ),
  ADD CONSTRAINT "github_installations_permissions_check" CHECK (
    jsonb_typeof("permissions") = 'object'
  ),
  ADD CONSTRAINT "github_installations_status_check" CHECK (
    ("status" = 'ACTIVE' AND "suspended_at" IS NULL AND "removed_at" IS NULL)
    OR ("status" = 'SUSPENDED' AND "suspended_at" IS NOT NULL AND "removed_at" IS NULL)
    OR ("status" = 'REMOVED' AND "removed_at" IS NOT NULL)
  );

ALTER TABLE "public"."repository_connections"
  ADD CONSTRAINT "repository_connections_external_id_check" CHECK ("github_repository_id" > 0),
  ADD CONSTRAINT "repository_connections_full_name_check" CHECK (
    "full_name" = "owner_login" || '/' || "name"
  ),
  ADD CONSTRAINT "repository_connections_disconnected_check" CHECK (
    "disconnected_at" IS NULL OR "disconnected_at" >= "connected_at"
  );

ALTER TABLE "public"."source_snapshots"
  ADD CONSTRAINT "source_snapshots_kind_check" CHECK (
    ("kind" = 'ZIP_UPLOAD' AND "repository_connection_id" IS NULL AND "git_ref" IS NULL AND "commit_sha" IS NULL)
    OR ("kind" = 'GITHUB_REPOSITORY' AND "repository_connection_id" IS NOT NULL AND "git_ref" IS NOT NULL AND "commit_sha" IS NOT NULL)
  ),
  ADD CONSTRAINT "source_snapshots_commit_sha_check" CHECK (
    "commit_sha" IS NULL OR "commit_sha" ~ '^[0-9a-f]{40}$'
  );

ALTER TABLE "public"."repository_deliveries"
  ADD CONSTRAINT "repository_deliveries_base_sha_check" CHECK ("base_commit_sha" ~ '^[0-9a-f]{40}$'),
  ADD CONSTRAINT "repository_deliveries_head_sha_check" CHECK (
    "head_commit_sha" IS NULL OR "head_commit_sha" ~ '^[0-9a-f]{40}$'
  ),
  ADD CONSTRAINT "repository_deliveries_pull_request_check" CHECK (
    "pull_request_number" IS NULL OR "pull_request_number" > 0
  ),
  ADD CONSTRAINT "repository_deliveries_url_check" CHECK (
    "pull_request_url" IS NULL OR "pull_request_url" ~ '^https://github[.]com/'
  ),
  ADD CONSTRAINT "repository_deliveries_status_check" CHECK (
    ("status" = 'PENDENTE' AND "started_at" IS NULL AND "completed_at" IS NULL AND "head_commit_sha" IS NULL AND "pull_request_number" IS NULL AND "pull_request_url" IS NULL AND "sanitized_error" IS NULL)
    OR ("status" = 'PROCESSANDO' AND "started_at" IS NOT NULL AND "completed_at" IS NULL AND "pull_request_number" IS NULL AND "pull_request_url" IS NULL AND "sanitized_error" IS NULL)
    OR ("status" = 'PULL_REQUEST_ABERTO' AND "started_at" IS NOT NULL AND "completed_at" IS NULL AND "head_commit_sha" IS NOT NULL AND "pull_request_number" IS NOT NULL AND "pull_request_url" IS NOT NULL AND "sanitized_error" IS NULL)
    OR ("status" = 'CONCLUIDA' AND "started_at" IS NOT NULL AND "completed_at" IS NOT NULL AND "head_commit_sha" IS NOT NULL AND "pull_request_number" IS NOT NULL AND "pull_request_url" IS NOT NULL AND "sanitized_error" IS NULL)
    OR ("status" = 'FALHOU' AND "started_at" IS NOT NULL AND "completed_at" IS NOT NULL AND "sanitized_error" IS NOT NULL)
  );

CREATE FUNCTION "public"."validate_repository_connection_ownership"()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "public"."projects" AS project
    JOIN "public"."github_installations" AS installation
      ON installation."id" = NEW."installation_id"
    WHERE project."id" = NEW."project_id"
      AND project."owner_id" = installation."owner_id"
      AND installation."status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'repository connection requires an active installation owned by the project owner';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "repository_connections_validate_ownership"
BEFORE INSERT OR UPDATE OF "project_id", "installation_id"
ON "public"."repository_connections"
FOR EACH ROW EXECUTE FUNCTION "public"."validate_repository_connection_ownership"();

CREATE FUNCTION "public"."validate_source_snapshot_repository"()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW."kind" = 'GITHUB_REPOSITORY' AND NOT EXISTS (
    SELECT 1
    FROM "public"."repository_connections" AS connection
    WHERE connection."id" = NEW."repository_connection_id"
      AND connection."project_id" = NEW."project_id"
      AND connection."disconnected_at" IS NULL
  ) THEN
    RAISE EXCEPTION 'GitHub snapshot requires an active repository connection for the same project';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "source_snapshots_validate_repository"
BEFORE INSERT OR UPDATE OF "kind", "repository_connection_id", "project_id"
ON "public"."source_snapshots"
FOR EACH ROW EXECUTE FUNCTION "public"."validate_source_snapshot_repository"();

CREATE OR REPLACE FUNCTION "public"."protect_source_snapshot_identity"()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW."project_id" <> OLD."project_id"
    OR NEW."kind" <> OLD."kind"
    OR NEW."repository_connection_id" IS DISTINCT FROM OLD."repository_connection_id"
    OR NEW."git_ref" IS DISTINCT FROM OLD."git_ref"
    OR NEW."commit_sha" IS DISTINCT FROM OLD."commit_sha"
    OR NEW."original_file_name" <> OLD."original_file_name"
    OR NEW."storage_key" <> OLD."storage_key"
    OR NEW."content_sha256" <> OLD."content_sha256"
    OR NEW."size_bytes" <> OLD."size_bytes"
    OR NEW."created_at" <> OLD."created_at"
  THEN
    RAISE EXCEPTION 'source snapshot identity is immutable';
  END IF;

  RETURN NEW;
END;
$$;

CREATE FUNCTION "public"."validate_repository_delivery_scope"()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  generation_project_id UUID;
  connection_project_id UUID;
BEGIN
  SELECT project."id"
    INTO generation_project_id
  FROM "public"."artifact_generations" AS generation
  JOIN "public"."infrastructure_plans" AS plan ON plan."id" = generation."infrastructure_plan_id"
  JOIN "public"."architecture_alternatives" AS alternative ON alternative."id" = plan."alternative_id"
  JOIN "public"."recommendations" AS recommendation ON recommendation."id" = alternative."recommendation_id"
  JOIN "public"."demand_profiles" AS profile ON profile."id" = recommendation."demand_profile_id"
  JOIN "public"."projects" AS project ON project."id" = profile."project_id"
  WHERE generation."id" = NEW."generation_id";

  SELECT connection."project_id"
    INTO connection_project_id
  FROM "public"."repository_connections" AS connection
  WHERE connection."id" = NEW."repository_connection_id"
    AND connection."disconnected_at" IS NULL;

  IF generation_project_id IS NULL OR connection_project_id IS DISTINCT FROM generation_project_id THEN
    RAISE EXCEPTION 'repository delivery and generation must belong to the same project';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "repository_deliveries_validate_scope"
BEFORE INSERT OR UPDATE OF "generation_id", "repository_connection_id"
ON "public"."repository_deliveries"
FOR EACH ROW EXECUTE FUNCTION "public"."validate_repository_delivery_scope"();

-- RLS exposes only metadata owned by the authenticated user. Mutations use the backend service role.
ALTER TABLE "public"."github_installations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."repository_connections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."repository_deliveries" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "github_installations_select_own" ON "public"."github_installations"
FOR SELECT TO authenticated
USING ((SELECT auth.uid()) = "owner_id");

CREATE POLICY "repository_connections_select_own" ON "public"."repository_connections"
FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM "public"."projects" AS project
  WHERE project."id" = "project_id" AND project."owner_id" = (SELECT auth.uid())
));

CREATE POLICY "repository_deliveries_select_own" ON "public"."repository_deliveries"
FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1
  FROM "public"."repository_connections" AS connection
  JOIN "public"."projects" AS project ON project."id" = connection."project_id"
  WHERE connection."id" = "repository_connection_id"
    AND project."owner_id" = (SELECT auth.uid())
));

GRANT SELECT ON
  "public"."github_installations",
  "public"."repository_connections",
  "public"."repository_deliveries"
TO authenticated;

GRANT ALL ON
  "public"."github_installations",
  "public"."repository_connections",
  "public"."repository_deliveries"
TO service_role;

REVOKE ALL ON FUNCTION "public"."validate_repository_connection_ownership"() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION "public"."validate_source_snapshot_repository"() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION "public"."validate_repository_delivery_scope"() FROM PUBLIC, anon, authenticated;
