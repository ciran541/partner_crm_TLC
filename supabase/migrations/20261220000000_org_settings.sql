-- Company settings, Phase A batch 1 (agreed 2026-11-30).
--
-- Business rules that used to be typed into code become admin settings, stored
-- per COMPANY from day one. Only TLC exists today, but HUB may be licensed to
-- other brokerages later (see CLAUDE.md "Company settings"), so:
--   1. organisations — one row per company; TLC is the fixed default row.
--   2. profiles.org_id — every user belongs to a company (defaults to TLC).
--   3. org_settings — one JSON settings object per company. Keys and defaults
--      live in lib/settings/schema.ts; the SQL below reads the same keys and
--      falls back to the same defaults when a key is missing.
--
-- Behaviour is unchanged by this migration: TLC's row is seeded with today's
-- values. Writes go only through PATCH /api/admin/settings (service role);
-- RLS is on with no client policies, like the other server-only tables.

-- ── 1. Companies ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.organisations (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name       text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.organisations ENABLE ROW LEVEL SECURITY;

-- TLC's id is fixed so code and SQL can name the default company (DEFAULT_ORG_ID
-- in lib/settings/schema.ts).
INSERT INTO public.organisations (id, name)
VALUES ('00000000-0000-4000-8000-000000000001', 'The Loan Connection')
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.default_org_id()
RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT '00000000-0000-4000-8000-000000000001'::uuid $$;

-- ── 2. Every user belongs to a company ──────────────────────────────────────
-- Not client-writable: the authenticated UPDATE grant on profiles is limited to
-- identity columns (20260705000000_rls_hardening.sql), so this stays server-only.
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS org_id uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001'
    REFERENCES public.organisations (id);

-- ── 3. Settings ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.org_settings (
    org_id     uuid PRIMARY KEY REFERENCES public.organisations (id) ON DELETE CASCADE,
    settings   jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by uuid REFERENCES public.profiles (id)
);
ALTER TABLE public.org_settings ENABLE ROW LEVEL SECURITY;

-- TLC starts with exactly today's values.
INSERT INTO public.org_settings (org_id, settings)
VALUES ('00000000-0000-4000-8000-000000000001', jsonb_build_object(
    'followUpRemarks', jsonb_build_object(
        'Touched Base',      'Engage Prospect',
        'Pending Docs',      'Obtain Documents',
        'IPA',               'Obtain IPA',
        'Pending Approval',  'Check Approval',
        'Pending Signature', 'Facilitate Signing',
        'Closed Won',        'Closed Won Previously. To Revisit',
        'Closed Lost',       'Closed Lost Previously. To Revisit',
        'Inactive',          ''
    ),
    'lockInLimitMonths', 2,
    'lockInLeadMonths', 3,
    'soraStaleAfterDays', 5
))
ON CONFLICT (org_id) DO NOTHING;

-- Settings of a user's company. SECURITY DEFINER because case triggers run as
-- the agent (agents write `cases` from the browser), and agents have no read
-- access to org_settings; it returns settings only, never rows.
CREATE OR REPLACE FUNCTION public.org_settings_of(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT COALESCE((
        SELECT s.settings FROM public.org_settings s
        WHERE s.org_id = COALESCE((SELECT p.org_id FROM public.profiles p WHERE p.id = p_user), public.default_org_id())
    ), '{}'::jsonb)
$$;
REVOKE ALL ON FUNCTION public.org_settings_of(uuid) FROM PUBLIC, anon;
-- Case triggers call it as the agent's role, so grant it explicitly rather than
-- relying on Supabase's default function privileges.
GRANT EXECUTE ON FUNCTION public.org_settings_of(uuid) TO authenticated, service_role;

-- ── 4. Auto remark reads the company's wording ──────────────────────────────
-- Built-in wording = the fallback when the company hasn't set a stage (and the
-- SQL twin of AUTO_REMARKS in lib/insurance/followUps.ts).
CREATE OR REPLACE FUNCTION public.follow_up_auto_remark_default(p_stage text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE p_stage
        WHEN 'Touched Base'      THEN 'Engage Prospect'
        WHEN 'Pending Docs'      THEN 'Obtain Documents'
        WHEN 'IPA'               THEN 'Obtain IPA'
        WHEN 'Pending Approval'  THEN 'Check Approval'
        WHEN 'Pending Signature' THEN 'Facilitate Signing'
        WHEN 'Closed Won'        THEN 'Closed Won Previously. To Revisit'
        WHEN 'Closed Lost'       THEN 'Closed Lost Previously. To Revisit'
        ELSE NULL
    END
$$;

-- Twin of autoRemark(stage, settings.followUpRemarks). A stage the company set
-- to '' has no auto remark.
CREATE OR REPLACE FUNCTION public.follow_up_auto_remark_for(p_stage text, p_settings jsonb)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE
        WHEN (p_settings -> 'followUpRemarks') ? p_stage
            THEN NULLIF(BTRIM(p_settings -> 'followUpRemarks' ->> p_stage), '')
        ELSE public.follow_up_auto_remark_default(p_stage)
    END
$$;

-- Old one-argument name kept for anything still calling it: the default company.
CREATE OR REPLACE FUNCTION public.follow_up_auto_remark(p_stage text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT public.follow_up_auto_remark_for(p_stage,
        COALESCE((SELECT settings FROM public.org_settings WHERE org_id = public.default_org_id()), '{}'::jsonb))
$$;

CREATE OR REPLACE FUNCTION public.cases_follow_up_auto_remark()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF NEW.follow_up_date IS NOT NULL AND COALESCE(BTRIM(NEW.follow_up_remark), '') = '' THEN
        NEW.follow_up_remark := public.follow_up_auto_remark_for(NEW.stage, public.org_settings_of(NEW.created_by));
    END IF;
    RETURN NEW;
END;
$$;
