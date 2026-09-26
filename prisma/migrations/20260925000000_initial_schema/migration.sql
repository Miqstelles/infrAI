-- The auth.users table is externally managed by Supabase Auth.
-- This migration only creates objects owned by infrAI in the public schema.

-- CreateEnum
CREATE TYPE "public"."service_category" AS ENUM (
  'COMPUTACAO',
  'BANCO_DE_DADOS',
  'ARMAZENAMENTO',
  'REDE',
  'OBSERVABILIDADE',
  'HOSPEDAGEM'
);

CREATE TYPE "public"."recommendation_status" AS ENUM (
  'PENDENTE',
  'PROCESSANDO',
  'CONCLUIDA',
  'FALHOU'
);

CREATE TYPE "public"."recommendation_attempt_status" AS ENUM (
  'PROCESSANDO',
  'SUCESSO',
  'FALHOU'
);

-- CreateTable
CREATE TABLE "public"."cloud_providers" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" VARCHAR(120) NOT NULL,
  "slug" VARCHAR(80) NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "cloud_providers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."cloud_services" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "provider_id" UUID NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "slug" VARCHAR(100) NOT NULL,
  "category" "public"."service_category" NOT NULL,
  "description" TEXT NOT NULL,
  "use_cases" JSONB NOT NULL,
  "limitations" JSONB NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "cloud_services_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."service_prices" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "cloud_service_id" UUID NOT NULL,
  "region" VARCHAR(80) NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "billing_unit" VARCHAR(80) NOT NULL,
  "unit_price" DECIMAL(19,8) NOT NULL,
  "valid_from" DATE NOT NULL,
  "valid_to" DATE,
  "collected_at" TIMESTAMPTZ(6) NOT NULL,
  "source_url" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "service_prices_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "service_prices_non_negative_price_check" CHECK ("unit_price" >= 0),
  CONSTRAINT "service_prices_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "service_prices_validity_check" CHECK ("valid_to" IS NULL OR "valid_to" > "valid_from"),
  CONSTRAINT "service_prices_source_url_check" CHECK ("source_url" ~ '^https://')
);

CREATE TABLE "public"."profiles" (
  "id" UUID NOT NULL,
  "email" VARCHAR(320) NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "profiles_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."projects" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "owner_id" UUID NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "description" TEXT NOT NULL,
  "archived_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."demand_profiles" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "project_id" UUID NOT NULL,
  "product_type" VARCHAR(80) NOT NULL,
  "stack" JSONB NOT NULL,
  "estimated_users" INTEGER NOT NULL,
  "monthly_budget" DECIMAL(19,4) NOT NULL,
  "requirements" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "demand_profiles_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "demand_profiles_estimated_users_check" CHECK ("estimated_users" >= 1),
  CONSTRAINT "demand_profiles_monthly_budget_check" CHECK ("monthly_budget" >= 0),
  CONSTRAINT "demand_profiles_stack_check" CHECK (jsonb_typeof("stack") IN ('array', 'object')),
  CONSTRAINT "demand_profiles_requirements_check" CHECK (jsonb_typeof("requirements") IN ('array', 'object'))
);

CREATE TABLE "public"."recommendations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "demand_profile_id" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "status" "public"."recommendation_status" NOT NULL DEFAULT 'PENDENTE',
  "idempotency_key" VARCHAR(128),
  "summary" TEXT,
  "assumptions" JSONB,
  "llm_model" VARCHAR(120),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completed_at" TIMESTAMPTZ(6),
  CONSTRAINT "recommendations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "recommendations_version_check" CHECK ("version" >= 1),
  CONSTRAINT "recommendations_completion_check" CHECK (
    ("status" = 'CONCLUIDA' AND "completed_at" IS NOT NULL AND "summary" IS NOT NULL AND "assumptions" IS NOT NULL)
    OR ("status" <> 'CONCLUIDA' AND "completed_at" IS NULL)
  )
);

CREATE TABLE "public"."architecture_alternatives" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "recommendation_id" UUID NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "description" TEXT NOT NULL,
  "estimated_monthly_cost" DECIMAL(19,4) NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "architecture_alternatives_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "architecture_alternatives_cost_check" CHECK ("estimated_monthly_cost" >= 0),
  CONSTRAINT "architecture_alternatives_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$')
);

CREATE TABLE "public"."infrastructure_items" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "alternative_id" UUID NOT NULL,
  "cloud_service_id" UUID NOT NULL,
  "applied_price_id" UUID NOT NULL,
  "quantity" DECIMAL(19,4) NOT NULL,
  "configuration" JSONB NOT NULL,
  "justification" TEXT NOT NULL,
  "estimated_monthly_cost" DECIMAL(19,4) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "infrastructure_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "infrastructure_items_quantity_check" CHECK ("quantity" > 0),
  CONSTRAINT "infrastructure_items_cost_check" CHECK ("estimated_monthly_cost" >= 0),
  CONSTRAINT "infrastructure_items_configuration_check" CHECK (jsonb_typeof("configuration") = 'object')
);

CREATE TABLE "public"."recommendation_shares" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "recommendation_id" UUID NOT NULL,
  "token_hash" VARCHAR(128) NOT NULL,
  "expires_at" TIMESTAMPTZ(6),
  "revoked_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "recommendation_shares_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "recommendation_shares_expiry_check" CHECK ("expires_at" IS NULL OR "expires_at" > "created_at"),
  CONSTRAINT "recommendation_shares_revocation_check" CHECK ("revoked_at" IS NULL OR "revoked_at" >= "created_at")
);

CREATE TABLE "public"."recommendation_attempts" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "recommendation_id" UUID NOT NULL,
  "correlation_id" UUID NOT NULL,
  "status" "public"."recommendation_attempt_status" NOT NULL DEFAULT 'PROCESSANDO',
  "llm_model" VARCHAR(120) NOT NULL,
  "prompt_version" VARCHAR(40) NOT NULL,
  "schema_version" VARCHAR(40) NOT NULL,
  "duration_ms" INTEGER,
  "sanitized_error" JSONB,
  "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finished_at" TIMESTAMPTZ(6),
  CONSTRAINT "recommendation_attempts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "recommendation_attempts_duration_check" CHECK ("duration_ms" IS NULL OR "duration_ms" >= 0),
  CONSTRAINT "recommendation_attempts_finished_check" CHECK (
    ("status" = 'PROCESSANDO' AND "finished_at" IS NULL AND "duration_ms" IS NULL)
    OR ("status" <> 'PROCESSANDO' AND "finished_at" IS NOT NULL AND "duration_ms" IS NOT NULL)
  )
);

-- CreateIndex
CREATE UNIQUE INDEX "cloud_providers_slug_key" ON "public"."cloud_providers"("slug");
CREATE INDEX "cloud_services_category_active_idx" ON "public"."cloud_services"("category", "active");
CREATE UNIQUE INDEX "cloud_services_provider_id_slug_key" ON "public"."cloud_services"("provider_id", "slug");
CREATE INDEX "service_prices_cloud_service_id_region_valid_from_valid_to_idx" ON "public"."service_prices"("cloud_service_id", "region", "valid_from", "valid_to");
CREATE UNIQUE INDEX "service_prices_cloud_service_id_region_currency_billing_uni_key" ON "public"."service_prices"("cloud_service_id", "region", "currency", "billing_unit", "valid_from");
CREATE UNIQUE INDEX "profiles_email_key" ON "public"."profiles"("email");
CREATE INDEX "projects_owner_id_archived_at_idx" ON "public"."projects"("owner_id", "archived_at");
CREATE INDEX "demand_profiles_project_id_created_at_idx" ON "public"."demand_profiles"("project_id", "created_at");
CREATE INDEX "recommendations_demand_profile_id_created_at_idx" ON "public"."recommendations"("demand_profile_id", "created_at");
CREATE UNIQUE INDEX "recommendations_demand_profile_id_version_key" ON "public"."recommendations"("demand_profile_id", "version");
CREATE UNIQUE INDEX "recommendations_demand_profile_id_idempotency_key_key" ON "public"."recommendations"("demand_profile_id", "idempotency_key");
CREATE INDEX "architecture_alternatives_recommendation_id_idx" ON "public"."architecture_alternatives"("recommendation_id");
CREATE INDEX "infrastructure_items_alternative_id_idx" ON "public"."infrastructure_items"("alternative_id");
CREATE INDEX "infrastructure_items_cloud_service_id_idx" ON "public"."infrastructure_items"("cloud_service_id");
CREATE INDEX "infrastructure_items_applied_price_id_idx" ON "public"."infrastructure_items"("applied_price_id");
CREATE UNIQUE INDEX "recommendation_shares_token_hash_key" ON "public"."recommendation_shares"("token_hash");
CREATE INDEX "recommendation_shares_recommendation_id_idx" ON "public"."recommendation_shares"("recommendation_id");
CREATE INDEX "recommendation_attempts_recommendation_id_started_at_idx" ON "public"."recommendation_attempts"("recommendation_id", "started_at");
CREATE INDEX "recommendation_attempts_correlation_id_idx" ON "public"."recommendation_attempts"("correlation_id");

-- AddForeignKey
ALTER TABLE "public"."cloud_services"
  ADD CONSTRAINT "cloud_services_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "public"."cloud_providers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "public"."service_prices"
  ADD CONSTRAINT "service_prices_cloud_service_id_fkey" FOREIGN KEY ("cloud_service_id") REFERENCES "public"."cloud_services"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "public"."profiles"
  ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "public"."projects"
  ADD CONSTRAINT "projects_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "public"."demand_profiles"
  ADD CONSTRAINT "demand_profiles_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "public"."recommendations"
  ADD CONSTRAINT "recommendations_demand_profile_id_fkey" FOREIGN KEY ("demand_profile_id") REFERENCES "public"."demand_profiles"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "public"."architecture_alternatives"
  ADD CONSTRAINT "architecture_alternatives_recommendation_id_fkey" FOREIGN KEY ("recommendation_id") REFERENCES "public"."recommendations"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "public"."infrastructure_items"
  ADD CONSTRAINT "infrastructure_items_alternative_id_fkey" FOREIGN KEY ("alternative_id") REFERENCES "public"."architecture_alternatives"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "public"."infrastructure_items"
  ADD CONSTRAINT "infrastructure_items_cloud_service_id_fkey" FOREIGN KEY ("cloud_service_id") REFERENCES "public"."cloud_services"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "public"."infrastructure_items"
  ADD CONSTRAINT "infrastructure_items_applied_price_id_fkey" FOREIGN KEY ("applied_price_id") REFERENCES "public"."service_prices"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "public"."recommendation_shares"
  ADD CONSTRAINT "recommendation_shares_recommendation_id_fkey" FOREIGN KEY ("recommendation_id") REFERENCES "public"."recommendations"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "public"."recommendation_attempts"
  ADD CONSTRAINT "recommendation_attempts_recommendation_id_fkey" FOREIGN KEY ("recommendation_id") REFERENCES "public"."recommendations"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- Domain invariants that Prisma Schema cannot express.
CREATE FUNCTION "public"."reject_demand_profile_update"()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'demand_profiles are immutable after creation';
END;
$$;

CREATE TRIGGER "demand_profiles_immutable"
BEFORE UPDATE ON "public"."demand_profiles"
FOR EACH ROW EXECUTE FUNCTION "public"."reject_demand_profile_update"();

CREATE FUNCTION "public"."reject_service_price_update"()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'service_prices are versioned and cannot be updated';
END;
$$;

CREATE TRIGGER "service_prices_immutable"
BEFORE UPDATE ON "public"."service_prices"
FOR EACH ROW EXECUTE FUNCTION "public"."reject_service_price_update"();

CREATE FUNCTION "public"."validate_applied_price_service"()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "public"."service_prices" AS price
    WHERE price."id" = NEW."applied_price_id"
      AND price."cloud_service_id" = NEW."cloud_service_id"
  ) THEN
    RAISE EXCEPTION 'applied price must belong to the selected cloud service';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "infrastructure_items_price_service_match"
BEFORE INSERT OR UPDATE OF "applied_price_id", "cloud_service_id"
ON "public"."infrastructure_items"
FOR EACH ROW EXECUTE FUNCTION "public"."validate_applied_price_service"();

CREATE FUNCTION "public"."validate_completed_recommendation"()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW."status" = 'CONCLUIDA' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM "public"."architecture_alternatives" AS alternative
      WHERE alternative."recommendation_id" = NEW."id"
    ) THEN
      RAISE EXCEPTION 'a completed recommendation must have at least one alternative';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM "public"."architecture_alternatives" AS alternative
      WHERE alternative."recommendation_id" = NEW."id"
        AND NOT EXISTS (
          SELECT 1
          FROM "public"."infrastructure_items" AS item
          WHERE item."alternative_id" = alternative."id"
        )
    ) THEN
      RAISE EXCEPTION 'every alternative in a completed recommendation must have at least one item';
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "recommendations_completed_integrity"
AFTER INSERT OR UPDATE OF "status" ON "public"."recommendations"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "public"."validate_completed_recommendation"();

CREATE FUNCTION "public"."protect_completed_recommendation"()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF OLD."status" = 'CONCLUIDA' THEN
    RAISE EXCEPTION 'completed recommendations are immutable';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "recommendations_protect_completed"
BEFORE UPDATE OR DELETE ON "public"."recommendations"
FOR EACH ROW EXECUTE FUNCTION "public"."protect_completed_recommendation"();

CREATE FUNCTION "public"."protect_completed_alternative"()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  target_recommendation_id UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    target_recommendation_id := OLD."recommendation_id";
  ELSE
    target_recommendation_id := NEW."recommendation_id";
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "public"."recommendations" AS recommendation
    WHERE recommendation."id" = target_recommendation_id
      AND recommendation."status" = 'CONCLUIDA'
  ) THEN
    RAISE EXCEPTION 'alternatives of completed recommendations are immutable';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "architecture_alternatives_protect_completed"
BEFORE INSERT OR UPDATE OR DELETE ON "public"."architecture_alternatives"
FOR EACH ROW EXECUTE FUNCTION "public"."protect_completed_alternative"();

CREATE FUNCTION "public"."protect_completed_infrastructure_item"()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  target_alternative_id UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    target_alternative_id := OLD."alternative_id";
  ELSE
    target_alternative_id := NEW."alternative_id";
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "public"."architecture_alternatives" AS alternative
    JOIN "public"."recommendations" AS recommendation
      ON recommendation."id" = alternative."recommendation_id"
    WHERE alternative."id" = target_alternative_id
      AND recommendation."status" = 'CONCLUIDA'
  ) THEN
    RAISE EXCEPTION 'items of completed recommendations are immutable';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "infrastructure_items_protect_completed"
BEFORE INSERT OR UPDATE OR DELETE ON "public"."infrastructure_items"
FOR EACH ROW EXECUTE FUNCTION "public"."protect_completed_infrastructure_item"();

-- Create a public profile from each Supabase Auth user.
CREATE FUNCTION "public"."handle_new_auth_user"()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO "public"."profiles" ("id", "email", "name", "updated_at")
  VALUES (
    NEW."id",
    NEW."email",
    COALESCE(NEW."raw_user_meta_data" ->> 'name', NEW."raw_user_meta_data" ->> 'full_name', split_part(NEW."email", '@', 1)),
    CURRENT_TIMESTAMP
  );

  RETURN NEW;
END;
$$;

CREATE TRIGGER "on_auth_user_created"
AFTER INSERT ON "auth"."users"
FOR EACH ROW EXECUTE FUNCTION "public"."handle_new_auth_user"();

-- Row Level Security. Application services still enforce authorization before repositories.
ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."projects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."demand_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."recommendations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."architecture_alternatives" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."infrastructure_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."recommendation_shares" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."recommendation_attempts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."cloud_providers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."cloud_services" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."service_prices" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "profiles_select_own" ON "public"."profiles"
FOR SELECT TO authenticated USING ((SELECT auth.uid()) = "id");
CREATE POLICY "profiles_update_own" ON "public"."profiles"
FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = "id") WITH CHECK ((SELECT auth.uid()) = "id");

CREATE POLICY "projects_own_rows" ON "public"."projects"
FOR ALL TO authenticated
USING ((SELECT auth.uid()) = "owner_id")
WITH CHECK ((SELECT auth.uid()) = "owner_id");

CREATE POLICY "demand_profiles_own_rows" ON "public"."demand_profiles"
FOR ALL TO authenticated
USING (EXISTS (
  SELECT 1 FROM "public"."projects" AS project
  WHERE project."id" = "project_id" AND project."owner_id" = (SELECT auth.uid())
))
WITH CHECK (EXISTS (
  SELECT 1 FROM "public"."projects" AS project
  WHERE project."id" = "project_id" AND project."owner_id" = (SELECT auth.uid())
));

CREATE POLICY "recommendations_own_rows" ON "public"."recommendations"
FOR ALL TO authenticated
USING (EXISTS (
  SELECT 1
  FROM "public"."demand_profiles" AS profile
  JOIN "public"."projects" AS project ON project."id" = profile."project_id"
  WHERE profile."id" = "demand_profile_id" AND project."owner_id" = (SELECT auth.uid())
))
WITH CHECK (EXISTS (
  SELECT 1
  FROM "public"."demand_profiles" AS profile
  JOIN "public"."projects" AS project ON project."id" = profile."project_id"
  WHERE profile."id" = "demand_profile_id" AND project."owner_id" = (SELECT auth.uid())
));

CREATE POLICY "architecture_alternatives_own_rows" ON "public"."architecture_alternatives"
FOR ALL TO authenticated
USING (EXISTS (
  SELECT 1
  FROM "public"."recommendations" AS recommendation
  JOIN "public"."demand_profiles" AS profile ON profile."id" = recommendation."demand_profile_id"
  JOIN "public"."projects" AS project ON project."id" = profile."project_id"
  WHERE recommendation."id" = "recommendation_id" AND project."owner_id" = (SELECT auth.uid())
))
WITH CHECK (EXISTS (
  SELECT 1
  FROM "public"."recommendations" AS recommendation
  JOIN "public"."demand_profiles" AS profile ON profile."id" = recommendation."demand_profile_id"
  JOIN "public"."projects" AS project ON project."id" = profile."project_id"
  WHERE recommendation."id" = "recommendation_id" AND project."owner_id" = (SELECT auth.uid())
));

CREATE POLICY "infrastructure_items_own_rows" ON "public"."infrastructure_items"
FOR ALL TO authenticated
USING (EXISTS (
  SELECT 1
  FROM "public"."architecture_alternatives" AS alternative
  JOIN "public"."recommendations" AS recommendation ON recommendation."id" = alternative."recommendation_id"
  JOIN "public"."demand_profiles" AS profile ON profile."id" = recommendation."demand_profile_id"
  JOIN "public"."projects" AS project ON project."id" = profile."project_id"
  WHERE alternative."id" = "alternative_id" AND project."owner_id" = (SELECT auth.uid())
))
WITH CHECK (EXISTS (
  SELECT 1
  FROM "public"."architecture_alternatives" AS alternative
  JOIN "public"."recommendations" AS recommendation ON recommendation."id" = alternative."recommendation_id"
  JOIN "public"."demand_profiles" AS profile ON profile."id" = recommendation."demand_profile_id"
  JOIN "public"."projects" AS project ON project."id" = profile."project_id"
  WHERE alternative."id" = "alternative_id" AND project."owner_id" = (SELECT auth.uid())
));

CREATE POLICY "recommendation_shares_own_rows" ON "public"."recommendation_shares"
FOR ALL TO authenticated
USING (EXISTS (
  SELECT 1
  FROM "public"."recommendations" AS recommendation
  JOIN "public"."demand_profiles" AS profile ON profile."id" = recommendation."demand_profile_id"
  JOIN "public"."projects" AS project ON project."id" = profile."project_id"
  WHERE recommendation."id" = "recommendation_id" AND project."owner_id" = (SELECT auth.uid())
))
WITH CHECK (EXISTS (
  SELECT 1
  FROM "public"."recommendations" AS recommendation
  JOIN "public"."demand_profiles" AS profile ON profile."id" = recommendation."demand_profile_id"
  JOIN "public"."projects" AS project ON project."id" = profile."project_id"
  WHERE recommendation."id" = "recommendation_id" AND project."owner_id" = (SELECT auth.uid())
));

CREATE POLICY "recommendation_attempts_own_rows" ON "public"."recommendation_attempts"
FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1
  FROM "public"."recommendations" AS recommendation
  JOIN "public"."demand_profiles" AS profile ON profile."id" = recommendation."demand_profile_id"
  JOIN "public"."projects" AS project ON project."id" = profile."project_id"
  WHERE recommendation."id" = "recommendation_id" AND project."owner_id" = (SELECT auth.uid())
));

CREATE POLICY "cloud_providers_read_active" ON "public"."cloud_providers"
FOR SELECT TO anon, authenticated USING ("active");
CREATE POLICY "cloud_services_read_active" ON "public"."cloud_services"
FOR SELECT TO anon, authenticated USING (
  "active" AND EXISTS (
    SELECT 1 FROM "public"."cloud_providers" AS provider
    WHERE provider."id" = "provider_id" AND provider."active"
  )
);
CREATE POLICY "service_prices_read" ON "public"."service_prices"
FOR SELECT TO anon, authenticated USING (true);

-- Explicit grants for Supabase Data API roles. RLS remains the authorization boundary.
GRANT USAGE ON SCHEMA "public" TO anon, authenticated, service_role;
GRANT SELECT ON "public"."cloud_providers", "public"."cloud_services", "public"."service_prices" TO anon, authenticated;
GRANT SELECT ON "public"."profiles" TO authenticated;
GRANT UPDATE ("name", "updated_at") ON "public"."profiles" TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  "public"."projects",
  "public"."demand_profiles",
  "public"."recommendations",
  "public"."architecture_alternatives",
  "public"."infrastructure_items",
  "public"."recommendation_shares"
TO authenticated;
GRANT SELECT ON "public"."recommendation_attempts" TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA "public" TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA "public" TO service_role;

REVOKE ALL ON FUNCTION "public"."reject_demand_profile_update"() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION "public"."reject_service_price_update"() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION "public"."validate_applied_price_service"() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION "public"."validate_completed_recommendation"() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION "public"."protect_completed_recommendation"() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION "public"."protect_completed_alternative"() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION "public"."protect_completed_infrastructure_item"() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION "public"."handle_new_auth_user"() FROM PUBLIC, anon, authenticated;
