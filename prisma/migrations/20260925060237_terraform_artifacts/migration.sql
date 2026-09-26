-- CreateEnum
CREATE TYPE "project_origin" AS ENUM ('GREENFIELD', 'EXISTING_CODEBASE');

-- CreateEnum
CREATE TYPE "source_inspection_status" AS ENUM ('PENDENTE', 'PROCESSANDO', 'CONCLUIDA', 'FALHOU');

-- CreateEnum
CREATE TYPE "artifact_generation_kind" AS ENUM ('SCAFFOLD_WITH_TERRAFORM', 'CODEBASE_WITH_TERRAFORM');

-- CreateEnum
CREATE TYPE "artifact_generation_status" AS ENUM ('PENDENTE', 'PROCESSANDO', 'CONCLUIDA', 'FALHOU');

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "origin" "project_origin" NOT NULL DEFAULT 'GREENFIELD';

-- CreateTable
CREATE TABLE "source_snapshots" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "original_file_name" VARCHAR(255) NOT NULL,
    "storage_key" VARCHAR(500) NOT NULL,
    "content_sha256" CHAR(64) NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "inspection_status" "source_inspection_status" NOT NULL DEFAULT 'PENDENTE',
    "detected_stack" JSONB,
    "inspection_report" JSONB,
    "sanitized_error" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "inspected_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "source_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "infrastructure_plans" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "alternative_id" UUID NOT NULL,
    "schema_version" VARCHAR(40) NOT NULL,
    "template_version" VARCHAR(40) NOT NULL,
    "plan_sha256" CHAR(64) NOT NULL,
    "document" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "infrastructure_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "artifact_generations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "infrastructure_plan_id" UUID NOT NULL,
    "source_snapshot_id" UUID,
    "kind" "artifact_generation_kind" NOT NULL,
    "status" "artifact_generation_status" NOT NULL DEFAULT 'PENDENTE',
    "generator_version" VARCHAR(40) NOT NULL,
    "terraform_version" VARCHAR(40) NOT NULL,
    "validation_report" JSONB,
    "sanitized_error" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "artifact_generations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generated_artifacts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "generation_id" UUID NOT NULL,
    "storage_key" VARCHAR(500) NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "content_type" VARCHAR(120) NOT NULL DEFAULT 'application/zip',
    "size_bytes" BIGINT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "generated_artifacts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "source_snapshots_storage_key_key" ON "source_snapshots"("storage_key");

-- CreateIndex
CREATE INDEX "source_snapshots_project_id_created_at_idx" ON "source_snapshots"("project_id", "created_at");

-- CreateIndex
CREATE INDEX "source_snapshots_expires_at_idx" ON "source_snapshots"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "source_snapshots_project_id_content_sha256_key" ON "source_snapshots"("project_id", "content_sha256");

-- CreateIndex
CREATE UNIQUE INDEX "infrastructure_plans_alternative_id_key" ON "infrastructure_plans"("alternative_id");

-- CreateIndex
CREATE UNIQUE INDEX "infrastructure_plans_plan_sha256_key" ON "infrastructure_plans"("plan_sha256");

-- CreateIndex
CREATE INDEX "infrastructure_plans_created_at_idx" ON "infrastructure_plans"("created_at");

-- CreateIndex
CREATE INDEX "artifact_generations_infrastructure_plan_id_created_at_idx" ON "artifact_generations"("infrastructure_plan_id", "created_at");

-- CreateIndex
CREATE INDEX "artifact_generations_source_snapshot_id_idx" ON "artifact_generations"("source_snapshot_id");

-- CreateIndex
CREATE INDEX "artifact_generations_status_created_at_idx" ON "artifact_generations"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "generated_artifacts_generation_id_key" ON "generated_artifacts"("generation_id");

-- CreateIndex
CREATE UNIQUE INDEX "generated_artifacts_storage_key_key" ON "generated_artifacts"("storage_key");

-- CreateIndex
CREATE INDEX "generated_artifacts_expires_at_idx" ON "generated_artifacts"("expires_at");

-- AddForeignKey
ALTER TABLE "source_snapshots" ADD CONSTRAINT "source_snapshots_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "infrastructure_plans" ADD CONSTRAINT "infrastructure_plans_alternative_id_fkey" FOREIGN KEY ("alternative_id") REFERENCES "architecture_alternatives"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "artifact_generations" ADD CONSTRAINT "artifact_generations_infrastructure_plan_id_fkey" FOREIGN KEY ("infrastructure_plan_id") REFERENCES "infrastructure_plans"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "artifact_generations" ADD CONSTRAINT "artifact_generations_source_snapshot_id_fkey" FOREIGN KEY ("source_snapshot_id") REFERENCES "source_snapshots"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "generated_artifacts" ADD CONSTRAINT "generated_artifacts_generation_id_fkey" FOREIGN KEY ("generation_id") REFERENCES "artifact_generations"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- Domain invariants not expressible in Prisma Schema.
ALTER TABLE "public"."source_snapshots"
  ADD CONSTRAINT "source_snapshots_size_check" CHECK ("size_bytes" > 0),
  ADD CONSTRAINT "source_snapshots_sha256_check" CHECK ("content_sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "source_snapshots_expiry_check" CHECK ("expires_at" > "created_at"),
  ADD CONSTRAINT "source_snapshots_detected_stack_check" CHECK (
    "detected_stack" IS NULL OR jsonb_typeof("detected_stack") IN ('array', 'object')
  ),
  ADD CONSTRAINT "source_snapshots_inspection_report_check" CHECK (
    "inspection_report" IS NULL OR jsonb_typeof("inspection_report") = 'object'
  ),
  ADD CONSTRAINT "source_snapshots_status_check" CHECK (
    ("inspection_status" IN ('PENDENTE', 'PROCESSANDO') AND "inspected_at" IS NULL AND "sanitized_error" IS NULL)
    OR ("inspection_status" = 'CONCLUIDA' AND "inspected_at" IS NOT NULL AND "inspection_report" IS NOT NULL AND "sanitized_error" IS NULL)
    OR ("inspection_status" = 'FALHOU' AND "inspected_at" IS NOT NULL AND "sanitized_error" IS NOT NULL)
  );

ALTER TABLE "public"."infrastructure_plans"
  ADD CONSTRAINT "infrastructure_plans_sha256_check" CHECK ("plan_sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "infrastructure_plans_document_check" CHECK (jsonb_typeof("document") = 'object');

ALTER TABLE "public"."artifact_generations"
  ADD CONSTRAINT "artifact_generations_source_check" CHECK (
    ("kind" = 'SCAFFOLD_WITH_TERRAFORM' AND "source_snapshot_id" IS NULL)
    OR ("kind" = 'CODEBASE_WITH_TERRAFORM' AND "source_snapshot_id" IS NOT NULL)
  ),
  ADD CONSTRAINT "artifact_generations_validation_report_check" CHECK (
    "validation_report" IS NULL OR jsonb_typeof("validation_report") = 'object'
  ),
  ADD CONSTRAINT "artifact_generations_status_check" CHECK (
    ("status" = 'PENDENTE' AND "started_at" IS NULL AND "completed_at" IS NULL AND "validation_report" IS NULL AND "sanitized_error" IS NULL)
    OR ("status" = 'PROCESSANDO' AND "started_at" IS NOT NULL AND "completed_at" IS NULL AND "sanitized_error" IS NULL)
    OR ("status" = 'CONCLUIDA' AND "started_at" IS NOT NULL AND "completed_at" IS NOT NULL AND "validation_report" IS NOT NULL AND "sanitized_error" IS NULL)
    OR ("status" = 'FALHOU' AND "started_at" IS NOT NULL AND "completed_at" IS NOT NULL AND "sanitized_error" IS NOT NULL)
  );

ALTER TABLE "public"."generated_artifacts"
  ADD CONSTRAINT "generated_artifacts_size_check" CHECK ("size_bytes" > 0),
  ADD CONSTRAINT "generated_artifacts_sha256_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "generated_artifacts_expiry_check" CHECK ("expires_at" > "created_at");

CREATE FUNCTION "public"."validate_source_snapshot_origin"()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "public"."projects" AS project
    WHERE project."id" = NEW."project_id"
      AND project."origin" = 'EXISTING_CODEBASE'
  ) THEN
    RAISE EXCEPTION 'source snapshots require a project with EXISTING_CODEBASE origin';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "source_snapshots_validate_origin"
BEFORE INSERT OR UPDATE OF "project_id"
ON "public"."source_snapshots"
FOR EACH ROW EXECUTE FUNCTION "public"."validate_source_snapshot_origin"();

CREATE FUNCTION "public"."protect_source_snapshot_identity"()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW."project_id" <> OLD."project_id"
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

CREATE TRIGGER "source_snapshots_protect_identity"
BEFORE UPDATE ON "public"."source_snapshots"
FOR EACH ROW EXECUTE FUNCTION "public"."protect_source_snapshot_identity"();

CREATE FUNCTION "public"."reject_infrastructure_plan_mutation"()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'infrastructure plans are immutable after creation';
END;
$$;

CREATE TRIGGER "infrastructure_plans_immutable"
BEFORE UPDATE OR DELETE ON "public"."infrastructure_plans"
FOR EACH ROW EXECUTE FUNCTION "public"."reject_infrastructure_plan_mutation"();

CREATE FUNCTION "public"."validate_artifact_generation_scope"()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  target_project_id UUID;
  target_project_origin "public"."project_origin";
  snapshot_project_id UUID;
BEGIN
  SELECT project."id", project."origin"
    INTO target_project_id, target_project_origin
  FROM "public"."infrastructure_plans" AS plan
  JOIN "public"."architecture_alternatives" AS alternative ON alternative."id" = plan."alternative_id"
  JOIN "public"."recommendations" AS recommendation ON recommendation."id" = alternative."recommendation_id"
  JOIN "public"."demand_profiles" AS profile ON profile."id" = recommendation."demand_profile_id"
  JOIN "public"."projects" AS project ON project."id" = profile."project_id"
  WHERE plan."id" = NEW."infrastructure_plan_id";

  IF target_project_id IS NULL THEN
    RAISE EXCEPTION 'artifact generation requires a valid infrastructure plan';
  END IF;

  IF NEW."kind" = 'SCAFFOLD_WITH_TERRAFORM' AND target_project_origin <> 'GREENFIELD' THEN
    RAISE EXCEPTION 'scaffold generation requires a GREENFIELD project';
  END IF;

  IF NEW."kind" = 'CODEBASE_WITH_TERRAFORM' THEN
    IF target_project_origin <> 'EXISTING_CODEBASE' THEN
      RAISE EXCEPTION 'codebase generation requires an EXISTING_CODEBASE project';
    END IF;

    SELECT snapshot."project_id"
      INTO snapshot_project_id
    FROM "public"."source_snapshots" AS snapshot
    WHERE snapshot."id" = NEW."source_snapshot_id";

    IF snapshot_project_id IS DISTINCT FROM target_project_id THEN
      RAISE EXCEPTION 'source snapshot and infrastructure plan must belong to the same project';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "artifact_generations_validate_scope"
BEFORE INSERT OR UPDATE OF "infrastructure_plan_id", "source_snapshot_id", "kind"
ON "public"."artifact_generations"
FOR EACH ROW EXECUTE FUNCTION "public"."validate_artifact_generation_scope"();

CREATE FUNCTION "public"."validate_completed_artifact_generation"()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW."status" = 'CONCLUIDA' AND NOT EXISTS (
    SELECT 1
    FROM "public"."generated_artifacts" AS artifact
    WHERE artifact."generation_id" = NEW."id"
  ) THEN
    RAISE EXCEPTION 'a completed artifact generation must have a generated artifact';
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "artifact_generations_completed_integrity"
AFTER INSERT OR UPDATE OF "status" ON "public"."artifact_generations"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "public"."validate_completed_artifact_generation"();

CREATE FUNCTION "public"."reject_generated_artifact_update"()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'generated artifact metadata is immutable';
END;
$$;

CREATE TRIGGER "generated_artifacts_immutable"
BEFORE UPDATE ON "public"."generated_artifacts"
FOR EACH ROW EXECUTE FUNCTION "public"."reject_generated_artifact_update"();

-- Row Level Security follows project ownership through each aggregate.
ALTER TABLE "public"."source_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."infrastructure_plans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."artifact_generations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."generated_artifacts" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "source_snapshots_select_own" ON "public"."source_snapshots"
FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM "public"."projects" AS project
  WHERE project."id" = "project_id" AND project."owner_id" = (SELECT auth.uid())
));

CREATE POLICY "infrastructure_plans_select_own" ON "public"."infrastructure_plans"
FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1
  FROM "public"."architecture_alternatives" AS alternative
  JOIN "public"."recommendations" AS recommendation ON recommendation."id" = alternative."recommendation_id"
  JOIN "public"."demand_profiles" AS profile ON profile."id" = recommendation."demand_profile_id"
  JOIN "public"."projects" AS project ON project."id" = profile."project_id"
  WHERE alternative."id" = "alternative_id" AND project."owner_id" = (SELECT auth.uid())
));

CREATE POLICY "artifact_generations_select_own" ON "public"."artifact_generations"
FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1
  FROM "public"."infrastructure_plans" AS plan
  JOIN "public"."architecture_alternatives" AS alternative ON alternative."id" = plan."alternative_id"
  JOIN "public"."recommendations" AS recommendation ON recommendation."id" = alternative."recommendation_id"
  JOIN "public"."demand_profiles" AS profile ON profile."id" = recommendation."demand_profile_id"
  JOIN "public"."projects" AS project ON project."id" = profile."project_id"
  WHERE plan."id" = "infrastructure_plan_id" AND project."owner_id" = (SELECT auth.uid())
));

CREATE POLICY "generated_artifacts_select_own" ON "public"."generated_artifacts"
FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1
  FROM "public"."artifact_generations" AS generation
  JOIN "public"."infrastructure_plans" AS plan ON plan."id" = generation."infrastructure_plan_id"
  JOIN "public"."architecture_alternatives" AS alternative ON alternative."id" = plan."alternative_id"
  JOIN "public"."recommendations" AS recommendation ON recommendation."id" = alternative."recommendation_id"
  JOIN "public"."demand_profiles" AS profile ON profile."id" = recommendation."demand_profile_id"
  JOIN "public"."projects" AS project ON project."id" = profile."project_id"
  WHERE generation."id" = "generation_id" AND project."owner_id" = (SELECT auth.uid())
));

GRANT SELECT ON
  "public"."source_snapshots",
  "public"."infrastructure_plans",
  "public"."artifact_generations",
  "public"."generated_artifacts"
TO authenticated;

GRANT ALL ON
  "public"."source_snapshots",
  "public"."infrastructure_plans",
  "public"."artifact_generations",
  "public"."generated_artifacts"
TO service_role;

REVOKE ALL ON FUNCTION "public"."validate_source_snapshot_origin"() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION "public"."protect_source_snapshot_identity"() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION "public"."reject_infrastructure_plan_mutation"() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION "public"."validate_artifact_generation_scope"() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION "public"."validate_completed_artifact_generation"() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION "public"."reject_generated_artifact_update"() FROM PUBLIC, anon, authenticated;
