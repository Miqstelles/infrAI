-- Preserve previous connections and history; no legacy execution is resumed.
ALTER TABLE public.aws_connections ADD COLUMN oidc_issuer VARCHAR(512);
ALTER TABLE public.deployment_runs
  ADD COLUMN queue_job_id UUID,
  ADD COLUMN executor VARCHAR(20) NOT NULL DEFAULT 'LEGACY',
  ADD COLUMN execution_id UUID,
  ADD COLUMN execution_started_at TIMESTAMPTZ(6),
  ADD COLUMN heartbeat_at TIMESTAMPTZ(6),
  ADD COLUMN executor_stopped_at TIMESTAMPTZ(6);
ALTER TABLE public.deployment_runs ADD CONSTRAINT deployment_runs_executor_check CHECK (executor IN ('LEGACY', 'RAILWAY'));
ALTER TABLE public.queue_outbox DROP CONSTRAINT queue_outbox_queue_check;
ALTER TABLE public.queue_outbox ADD CONSTRAINT queue_outbox_queue_check CHECK (queue IN ('source', 'terraform', 'codebase', 'deployment'));
