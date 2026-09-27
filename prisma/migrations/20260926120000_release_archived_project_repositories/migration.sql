BEGIN;

-- Keep historical connections/snapshots, but reserve a repository only while connected.
UPDATE public.repository_connections AS connection
SET disconnected_at = GREATEST(project.archived_at, connection.connected_at),
    updated_at = CURRENT_TIMESTAMP
FROM public.projects AS project
WHERE connection.project_id = project.id
  AND project.archived_at IS NOT NULL
  AND connection.disconnected_at IS NULL;

CREATE UNIQUE INDEX "repository_connections_active_repository_key"
ON public.repository_connections (installation_id, github_repository_id)
WHERE (disconnected_at IS NULL);

DROP INDEX public."repository_connections_installation_id_github_repository_id_key";

COMMIT;
