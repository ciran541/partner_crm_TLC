-- Background job log (audit 6.3, 2026-12-14).
--
-- Every daily job (vercel.json) writes one row per run through runCronJob()
-- (lib/cron/runJob.ts): when it ran, whether it worked, its counts and any
-- problems. Admin Home reads the latest rows to show each job's last success,
-- red when the last run failed or nothing has worked for 2 days. A failed run
-- also goes to Sentry.
--
-- Server-only: RLS on with no client policies (written and read with the
-- service role from the cron wrapper and /api/admin/home).

CREATE TABLE IF NOT EXISTS public.cron_runs (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    job         text NOT NULL CHECK (btrim(job) <> ''),
    started_at  timestamptz NOT NULL,
    finished_at timestamptz NOT NULL DEFAULT now(),
    ok          boolean NOT NULL,
    -- the job's own counts (sent, inserted, …); never client data
    summary     jsonb NOT NULL DEFAULT '{}'::jsonb,
    -- what went wrong, short and readable; NULL when ok
    problems    text[]
);

CREATE INDEX IF NOT EXISTS cron_runs_job_started_idx ON public.cron_runs (job, started_at DESC);

ALTER TABLE public.cron_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cron_runs FROM anon, authenticated;

-- Latest run and latest successful run per job, for Admin Home (one row per job).
CREATE OR REPLACE FUNCTION public.cron_job_status()
RETURNS TABLE (job text, last_run_at timestamptz, last_ok boolean, last_problems text[], last_success_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT j.job,
           l.started_at, l.ok, l.problems,
           (SELECT max(s.started_at) FROM public.cron_runs s WHERE s.job = j.job AND s.ok)
      FROM (SELECT DISTINCT r.job FROM public.cron_runs r) j
      CROSS JOIN LATERAL (
          SELECT r.started_at, r.ok, r.problems FROM public.cron_runs r
           WHERE r.job = j.job ORDER BY r.started_at DESC LIMIT 1
      ) l;
$$;
REVOKE ALL ON FUNCTION public.cron_job_status() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cron_job_status() TO service_role;

-- Keep 180 days of history: removed by the jobs themselves (runCronJob), so no extra cron is needed.
