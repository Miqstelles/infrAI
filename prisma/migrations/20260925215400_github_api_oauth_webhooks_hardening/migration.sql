-- OAuth state is backend-only, short-lived and immutable after consumption.
ALTER TABLE "public"."github_oauth_states"
  ADD CONSTRAINT "github_oauth_states_hash_check" CHECK (
    "state_hash" ~ '^[0-9a-f]{64}$'
  ),
  ADD CONSTRAINT "github_oauth_states_expiration_check" CHECK (
    "expires_at" > "created_at"
  ),
  ADD CONSTRAINT "github_oauth_states_consumption_check" CHECK (
    "consumed_at" IS NULL
    OR ("consumed_at" >= "created_at" AND "consumed_at" < "expires_at")
  );

-- Delivery IDs make webhook processing idempotent. Lifecycle fields must agree
-- with the terminal status so failures cannot look successfully processed.
ALTER TABLE "public"."github_webhook_deliveries"
  ADD CONSTRAINT "github_webhook_deliveries_event_check" CHECK (
    length(trim("event_name")) > 0
  ),
  ADD CONSTRAINT "github_webhook_deliveries_lifecycle_check" CHECK (
    ("status" = 'PROCESSANDO' AND "processed_at" IS NULL AND "sanitized_error" IS NULL)
    OR ("status" IN ('PROCESSADO', 'IGNORADO') AND "processed_at" IS NOT NULL AND "sanitized_error" IS NULL)
    OR ("status" = 'FALHOU' AND "processed_at" IS NOT NULL AND "sanitized_error" IS NOT NULL)
  );

ALTER TABLE "public"."github_oauth_states" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."github_webhook_deliveries" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON
  "public"."github_oauth_states",
  "public"."github_webhook_deliveries"
FROM PUBLIC, anon, authenticated;

GRANT ALL ON
  "public"."github_oauth_states",
  "public"."github_webhook_deliveries"
TO service_role;
