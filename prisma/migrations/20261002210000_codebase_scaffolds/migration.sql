ALTER TABLE public.github_oauth_states ADD COLUMN context JSONB;
CREATE TABLE public.codebase_artifacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL UNIQUE REFERENCES public.projects(id) ON DELETE CASCADE,
  installation_id UUID NOT NULL REFERENCES public.github_installations(id) ON DELETE RESTRICT,
  repository_name VARCHAR(100) NOT NULL,
  private BOOLEAN NOT NULL DEFAULT true,
  stack JSONB NOT NULL,
  files JSONB NOT NULL,
  content_hash CHAR(64) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'READY' CHECK (status IN ('READY', 'PUBLISHING', 'PUBLISHED')),
  error_code VARCHAR(80),
  repository_id BIGINT,
  repository_url TEXT,
  default_branch VARCHAR(255),
  base_commit_sha CHAR(40),
  commit_sha CHAR(40),
  lease_id UUID,
  locked_until TIMESTAMPTZ(6),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(6) NOT NULL,
  CHECK (repository_name ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  CHECK (content_hash ~ '^[a-f0-9]{64}$')
);
CREATE INDEX codebase_artifacts_installation_id_idx ON public.codebase_artifacts(installation_id);
ALTER TABLE public.codebase_artifacts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.codebase_artifacts FROM anon, authenticated;
