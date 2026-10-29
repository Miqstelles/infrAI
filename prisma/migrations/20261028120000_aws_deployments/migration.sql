-- CreateTable
CREATE TABLE "aws_connections" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "account_id" CHAR(12) NOT NULL,
    "region" VARCHAR(30) NOT NULL,
    "role_arn" VARCHAR(512) NOT NULL,
    "external_id" UUID NOT NULL,
    "execution_policy_arn" VARCHAR(512) NOT NULL,
    "bucket" VARCHAR(63) NOT NULL,
    "verified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "aws_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deployment_environments" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "has_resources" BOOLEAN NOT NULL DEFAULT false,
    "needs_review" BOOLEAN NOT NULL DEFAULT false,
    "last_snapshot" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deployment_environments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deployment_runs" (
    "id" UUID NOT NULL,
    "environment_id" UUID NOT NULL,
    "operation" VARCHAR(10) NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'PLANNING',
    "snapshot" TEXT NOT NULL,
    "content_hash" CHAR(64) NOT NULL,
    "plan_hash" CHAR(64),
    "changes" JSONB,
    "task_arn" VARCHAR(512),
    "phase" VARCHAR(10) NOT NULL DEFAULT 'plan',
    "logs" JSONB NOT NULL DEFAULT '[]',
    "error_code" VARCHAR(80),
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "plan_expires_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "phase_started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "deployment_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "aws_connections_bucket_key" ON "aws_connections"("bucket");

-- CreateIndex
CREATE INDEX "aws_connections_project_id_idx" ON "aws_connections"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "deployment_environments_project_id_name_key" ON "deployment_environments"("project_id", "name");

-- CreateIndex
CREATE INDEX "deployment_runs_status_phase_started_at_idx" ON "deployment_runs"("status", "phase_started_at");

-- CreateIndex
CREATE INDEX "deployment_runs_environment_id_created_at_idx" ON "deployment_runs"("environment_id", "created_at");

-- AddForeignKey
ALTER TABLE "aws_connections" ADD CONSTRAINT "aws_connections_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment_environments" ADD CONSTRAINT "deployment_environments_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment_environments" ADD CONSTRAINT "deployment_environments_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "aws_connections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment_runs" ADD CONSTRAINT "deployment_runs_environment_id_fkey" FOREIGN KEY ("environment_id") REFERENCES "deployment_environments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX deployment_runs_active_environment_key ON public.deployment_runs(environment_id)
  WHERE status IN ('PLANNING', 'AWAITING_APPROVAL', 'APPLYING', 'RECOVERY_REQUIRED');
ALTER TABLE public.deployment_runs ADD CONSTRAINT deployment_runs_operation_check CHECK (operation IN ('DEPLOY', 'DESTROY'));
ALTER TABLE public.deployment_runs ADD CONSTRAINT deployment_runs_phase_check CHECK (phase IN ('plan', 'apply'));
ALTER TABLE public.deployment_runs ADD CONSTRAINT deployment_runs_status_check CHECK (status IN ('PLANNING', 'AWAITING_APPROVAL', 'APPLYING', 'RECOVERY_REQUIRED', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'EXPIRED'));
ALTER TABLE public.deployment_runs ADD CONSTRAINT deployment_runs_approval_check CHECK (phase <> 'apply' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL AND plan_hash IS NOT NULL));
ALTER TABLE public.aws_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deployment_environments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deployment_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.aws_connections, public.deployment_environments, public.deployment_runs FROM anon, authenticated;

