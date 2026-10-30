-- AlterTable
ALTER TABLE "aws_connections" ADD COLUMN     "onboarding_method" VARCHAR(10) NOT NULL DEFAULT 'MANUAL';

-- CreateTable
CREATE TABLE "aws_console_authorizations" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "region" VARCHAR(30) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "connection_id" UUID,
    "encrypted_data" TEXT,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "lease_id" UUID,
    "locked_until" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "aws_console_authorizations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "aws_console_authorizations_owner_id_project_id_status_idx" ON "aws_console_authorizations"("owner_id", "project_id", "status");

-- CreateIndex
CREATE INDEX "aws_console_authorizations_expires_at_idx" ON "aws_console_authorizations"("expires_at");

-- AddForeignKey
ALTER TABLE "aws_console_authorizations" ADD CONSTRAINT "aws_console_authorizations_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE public.aws_console_authorizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.aws_console_authorizations FROM anon, authenticated;
ALTER TABLE public.aws_console_authorizations ADD CONSTRAINT aws_console_authorizations_status_check CHECK (status IN ('PENDING','GRANTED','CONNECTED','CANCELLED','EXPIRED'));
ALTER TABLE public.aws_connections ADD CONSTRAINT aws_connections_onboarding_method_check CHECK (onboarding_method IN ('MANUAL','CONSOLE'));
