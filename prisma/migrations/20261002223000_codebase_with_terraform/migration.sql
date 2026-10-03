ALTER TABLE public.codebase_artifacts
  ADD COLUMN generation_input JSONB,
  ADD COLUMN terraform_validation JSONB,
  ADD COLUMN stage VARCHAR(40),
  ADD COLUMN generation_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN pull_request_url TEXT;
ALTER TABLE public.codebase_artifacts DROP CONSTRAINT codebase_artifacts_status_check;
ALTER TABLE public.codebase_artifacts ADD CONSTRAINT codebase_artifacts_status_check
  CHECK (status IN ('GENERATING', 'FAILED', 'READY', 'PUBLISHING', 'PUBLISHED'));
CREATE INDEX codebase_artifacts_generation_queue_idx ON public.codebase_artifacts(status, locked_until, created_at)
  WHERE status = 'GENERATING';
