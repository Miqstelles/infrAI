-- AlterTable
ALTER TABLE "aws_connections" ADD COLUMN     "auth_mode" VARCHAR(10) NOT NULL DEFAULT 'OIDC',
ADD COLUMN     "sso_role_name" VARCHAR(256),
ADD COLUMN     "sso_session_id" UUID,
ALTER COLUMN "role_arn" DROP NOT NULL,
ALTER COLUMN "execution_policy_arn" DROP NOT NULL;

-- CreateTable
CREATE TABLE "aws_sso_sessions" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "reconnect_id" UUID,
    "start_url" VARCHAR(512) NOT NULL,
    "region" VARCHAR(30) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "encrypted_data" TEXT,
    "interval_seconds" INTEGER NOT NULL,
    "next_poll_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "lease_id" UUID,
    "locked_until" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "aws_sso_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "aws_sso_sessions_owner_id_project_id_status_idx" ON "aws_sso_sessions"("owner_id", "project_id", "status");

-- CreateIndex
CREATE INDEX "aws_sso_sessions_expires_at_idx" ON "aws_sso_sessions"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "aws_connections_sso_session_id_key" ON "aws_connections"("sso_session_id");

-- AddForeignKey
ALTER TABLE "aws_connections" ADD CONSTRAINT "aws_connections_sso_session_id_fkey" FOREIGN KEY ("sso_session_id") REFERENCES "aws_sso_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aws_sso_sessions" ADD CONSTRAINT "aws_sso_sessions_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE public.aws_sso_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.aws_sso_sessions FROM anon, authenticated;
ALTER TABLE public.aws_connections ADD CONSTRAINT aws_connections_auth_mode_check CHECK (auth_mode IN ('OIDC','SSO'));
ALTER TABLE public.aws_sso_sessions ADD CONSTRAINT aws_sso_sessions_status_check CHECK (status IN ('PENDING','GRANTED','CONNECTED','CANCELLED','EXPIRED','DENIED','RETIRED'));

ALTER TABLE public.aws_connections ADD CONSTRAINT aws_connections_auth_fields_check CHECK ((auth_mode='OIDC' AND role_arn IS NOT NULL) OR (auth_mode='SSO' AND sso_role_name IS NOT NULL AND sso_session_id IS NOT NULL));
