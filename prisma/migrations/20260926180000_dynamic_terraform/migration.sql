ALTER TABLE public.artifact_generations
  ADD COLUMN job_input JSONB,
  ADD COLUMN stage VARCHAR(40),
  ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0 AND attempts <= 2),
  ADD COLUMN lease_id UUID,
  ADD COLUMN locked_until TIMESTAMPTZ;

CREATE INDEX artifact_generations_queue_idx ON public.artifact_generations(status, locked_until)
  WHERE generator_version = 'aws-ai@1';

ALTER TABLE public.architecture_alternatives DROP CONSTRAINT architecture_alternatives_cost_or_spec_check;
ALTER TABLE public.architecture_alternatives ADD CONSTRAINT architecture_alternatives_cost_or_spec_check CHECK (
  (estimated_monthly_cost IS NOT NULL AND architecture_spec IS NULL) OR
  (estimated_monthly_cost IS NULL AND architecture_spec IS NOT NULL AND
    jsonb_typeof(architecture_spec) = 'object' AND
    (architecture_spec ->> 'provider') IS NOT DISTINCT FROM 'aws' AND
    jsonb_typeof(architecture_spec -> 'services') IS NOT DISTINCT FROM 'array' AND
    jsonb_array_length(architecture_spec -> 'services') BETWEEN 1 AND 30 AND
    (NOT (architecture_spec ? 'resources') OR (
      jsonb_typeof(architecture_spec -> 'resources') IS NOT DISTINCT FROM 'array' AND
      jsonb_array_length(architecture_spec -> 'resources') BETWEEN 1 AND 60)))
);
