-- Company settings, Phase A batch 2 (agreed 2026-11-30). Apply after
-- 20261220000000_org_settings.sql. Behaviour is unchanged until an admin edits.
--
-- 1. Lead sources become a company setting (settings.leadSources, see
--    lib/insurance/leadSources.ts). The fixed CHECK list (20261201000000) is
--    replaced by a trigger that accepts the built-in codes plus any code in the
--    case owner's company list (shown or hidden). Checked only when the value
--    changes, so existing rows are never re-judged.
-- 2. Banks get a Priority Banking flag for the Rates page filter (was a list in
--    code: PRIORITY_BANK_OPTIONS in lib/insurance/rateFilters.ts).

-- ── 1. Lead sources ──────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.lead_source_codes(p_settings jsonb)
RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
    SELECT ARRAY['existing_client', 'referral', 'professional_referral', 'social_media',
                 'website_search', 'networking_events', 'others']
        || COALESCE(ARRAY(
            SELECT e ->> 'value'
            FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_settings -> 'leadSources') = 'array'
                                           THEN p_settings -> 'leadSources' ELSE '[]'::jsonb END) e
            WHERE e ->> 'value' IS NOT NULL
        ), ARRAY[]::text[])
$$;

CREATE OR REPLACE FUNCTION public.cases_lead_source_valid()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    IF NEW.lead_source IS NULL THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' AND NEW.lead_source IS NOT DISTINCT FROM OLD.lead_source THEN RETURN NEW; END IF;
    IF NOT (NEW.lead_source = ANY (public.lead_source_codes(public.org_settings_of(NEW.created_by)))) THEN
        RAISE EXCEPTION 'Unknown lead source "%"', NEW.lead_source USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

ALTER TABLE public.cases DROP CONSTRAINT IF EXISTS cases_lead_source_valid;
DROP TRIGGER IF EXISTS cases_lead_source_valid ON public.cases;
CREATE TRIGGER cases_lead_source_valid BEFORE INSERT OR UPDATE OF lead_source ON public.cases
    FOR EACH ROW EXECUTE FUNCTION public.cases_lead_source_valid();

-- ── 2. Banks: Priority Banking flag ──────────────────────────────────────────
ALTER TABLE public.banks ADD COLUMN IF NOT EXISTS priority_banking boolean NOT NULL DEFAULT false;

-- Exactly the banks the Rates page offered before (finance companies excluded).
UPDATE public.banks SET priority_banking = true
WHERE name IN ('DBS', 'OCBC', 'UOB', 'Standard Chartered', 'Maybank', 'HSBC', 'Citibank',
               'Bank of China', 'CIMB', 'RHB', 'State Bank of India');
