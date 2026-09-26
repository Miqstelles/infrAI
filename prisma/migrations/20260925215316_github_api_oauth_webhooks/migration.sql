-- CreateEnum
CREATE TYPE "github_webhook_delivery_status" AS ENUM ('PROCESSANDO', 'PROCESSADO', 'IGNORADO', 'FALHOU');

-- CreateTable
CREATE TABLE "github_oauth_states" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "owner_id" UUID NOT NULL,
    "state_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "consumed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "github_oauth_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "github_webhook_deliveries" (
    "delivery_id" VARCHAR(64) NOT NULL,
    "event_name" VARCHAR(80) NOT NULL,
    "action" VARCHAR(80),
    "status" "github_webhook_delivery_status" NOT NULL DEFAULT 'PROCESSANDO',
    "sanitized_error" JSONB,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(6),

    CONSTRAINT "github_webhook_deliveries_pkey" PRIMARY KEY ("delivery_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "github_oauth_states_state_hash_key" ON "github_oauth_states"("state_hash");

-- CreateIndex
CREATE INDEX "github_oauth_states_owner_id_expires_at_idx" ON "github_oauth_states"("owner_id", "expires_at");

-- CreateIndex
CREATE INDEX "github_oauth_states_expires_at_consumed_at_idx" ON "github_oauth_states"("expires_at", "consumed_at");

-- CreateIndex
CREATE INDEX "github_webhook_deliveries_status_received_at_idx" ON "github_webhook_deliveries"("status", "received_at");

-- CreateIndex
CREATE INDEX "github_webhook_deliveries_received_at_idx" ON "github_webhook_deliveries"("received_at");

-- AddForeignKey
ALTER TABLE "github_oauth_states" ADD CONSTRAINT "github_oauth_states_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
