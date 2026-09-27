CREATE TABLE public.source_inspections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  repository_connection_id UUID NOT NULL REFERENCES public.repository_connections(id) ON DELETE RESTRICT,
  snapshot_id UUID REFERENCES public.source_snapshots(id) ON DELETE SET NULL,
  repository_id BIGINT NOT NULL,
  repository VARCHAR(512) NOT NULL,
  branch VARCHAR(255) NOT NULL,
  commit_sha CHAR(40),
  status public.source_inspection_status NOT NULL DEFAULT 'PENDENTE',
  manifest JSONB,
  total_files INTEGER NOT NULL DEFAULT 0,
  processed_files INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_id UUID,
  locked_until TIMESTAMPTZ(6),
  available_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  error_code VARCHAR(80),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(6) NOT NULL,
  expires_at TIMESTAMPTZ(6) NOT NULL,
  CHECK (processed_files >= 0 AND processed_files <= total_files AND attempts BETWEEN 0 AND 3)
);
CREATE INDEX source_inspections_status_available_at_locked_until_idx ON public.source_inspections(status, available_at, locked_until);
CREATE INDEX source_inspections_project_id_created_at_idx ON public.source_inspections(project_id, created_at);
CREATE INDEX source_inspections_expires_at_idx ON public.source_inspections(expires_at);
CREATE UNIQUE INDEX source_inspections_active_project_key ON public.source_inspections(project_id)
WHERE status IN ('PENDENTE'::public.source_inspection_status, 'PROCESSANDO'::public.source_inspection_status);
CREATE TABLE public.source_inspection_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inspection_id UUID NOT NULL REFERENCES public.source_inspections(id) ON DELETE CASCADE,
  path VARCHAR(1024) NOT NULL,
  sha CHAR(40) NOT NULL,
  content TEXT,
  skipped BOOLEAN NOT NULL DEFAULT false,
  reason VARCHAR(80),
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0)
);
CREATE UNIQUE INDEX source_inspection_files_inspection_id_path_key ON public.source_inspection_files(inspection_id, path);
-- Source code is only served by the authenticated API. No direct Supabase API grants.
ALTER TABLE public.source_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.source_inspection_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.source_inspections, public.source_inspection_files FROM anon, authenticated;
