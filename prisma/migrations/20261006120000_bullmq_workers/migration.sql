ALTER TABLE public.source_inspections ADD COLUMN queue_job_id UUID;
ALTER TABLE public.artifact_generations ADD COLUMN queue_job_id UUID;
ALTER TABLE public.codebase_artifacts ADD COLUMN queue_job_id UUID;
CREATE TABLE public.queue_outbox (
  id UUID PRIMARY KEY,
  queue VARCHAR(20) NOT NULL CHECK (queue IN ('source', 'terraform', 'codebase')),
  entity_id UUID NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  dispatched_at TIMESTAMPTZ(6)
);
CREATE INDEX queue_outbox_pending_idx ON public.queue_outbox(created_at) WHERE dispatched_at IS NULL;
-- Runtime uses the service connection; never expose queue internals to browser roles.
ALTER TABLE public.queue_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.queue_outbox FROM anon, authenticated;
GRANT ALL ON public.queue_outbox TO service_role;
-- Drain/stop old polling workers before applying this migration.
UPDATE public.source_inspections SET queue_job_id=gen_random_uuid()
WHERE status IN ('PENDENTE','PROCESSANDO');
INSERT INTO public.queue_outbox(id,queue,entity_id)
SELECT queue_job_id,'source',id FROM public.source_inspections WHERE queue_job_id IS NOT NULL;
UPDATE public.artifact_generations SET queue_job_id=gen_random_uuid()
WHERE status IN ('PENDENTE','PROCESSANDO') AND generator_version LIKE 'aws-ai%';
INSERT INTO public.queue_outbox(id,queue,entity_id)
SELECT queue_job_id,'terraform',id FROM public.artifact_generations WHERE queue_job_id IS NOT NULL;
UPDATE public.codebase_artifacts SET queue_job_id=gen_random_uuid() WHERE status='GENERATING';
INSERT INTO public.queue_outbox(id,queue,entity_id)
SELECT queue_job_id,'codebase',id FROM public.codebase_artifacts WHERE queue_job_id IS NOT NULL;
