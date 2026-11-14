ALTER TABLE public.deployment_runs
  ADD COLUMN auto_deploy_by UUID,
  ADD COLUMN site_url VARCHAR(512),
  ADD COLUMN site_build_hash CHAR(64);
