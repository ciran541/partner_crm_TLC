-- Record of the database backups taken from a computer (npm run db:backup /
-- npm run db:push), for Admin → Recovery (agreed 2026-12-22).
--
-- The backup FILE stays on the computer that took it (backups/, client data);
-- this table only says that it exists: when, which file, how big, and which
-- migrations it protected. Never client data.
--
-- Written by scripts/db-backup.mjs and scripts/db-push.mjs through the Supabase
-- Management API; read with the service role by /api/admin/recovery.
-- Server-only: RLS on with no client policies.

CREATE TABLE IF NOT EXISTS public.db_backup_runs (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    taken_at    timestamptz NOT NULL DEFAULT now(),
    file_name   text NOT NULL CHECK (btrim(file_name) <> ''),
    label       text,
    table_count int NOT NULL CHECK (table_count >= 0),
    row_count   bigint NOT NULL CHECK (row_count >= 0),
    size_bytes  bigint NOT NULL CHECK (size_bytes >= 0),
    -- db:push only: versions of the migrations it was taken before (e.g. '20261226000000')
    migrations  text[],
    -- db:push only: whether those migrations were then pushed (false = push failed or was cancelled)
    pushed      boolean
);

CREATE INDEX IF NOT EXISTS db_backup_runs_taken_idx ON public.db_backup_runs (taken_at DESC);

ALTER TABLE public.db_backup_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.db_backup_runs FROM anon, authenticated;

-- The newest migration applied to this database (Admin → Recovery checks a
-- backup was taken before it). supabase_migrations isn't reachable through the
-- API, hence SECURITY DEFINER.
CREATE OR REPLACE FUNCTION public.db_last_migration()
RETURNS TABLE (version text, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT m.version::text, m.name::text
      FROM supabase_migrations.schema_migrations m
     ORDER BY m.version DESC
     LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.db_last_migration() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.db_last_migration() TO service_role;
