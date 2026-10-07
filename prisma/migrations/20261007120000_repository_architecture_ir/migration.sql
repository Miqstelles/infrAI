-- Content-hashed, versioned file analysis. Contains allowlisted metadata only.
ALTER TABLE public.source_inspection_files ADD COLUMN analysis JSONB;
ALTER TABLE public.source_inspections ADD COLUMN analysis_metrics JSONB;
