-- Company settings, Phase B: money (agreed 2026-11-30). Apply after
-- 20261220000000_org_settings.sql and 20261221000000_settings_batch2.sql.
--
-- The bank commission rate (0.15%) and the agent's share (90%) become company
-- settings (settings.commissionRate / settings.agentShare, lib/settings/schema.ts).
-- A change must NEVER rewrite money already earned, so:
--
--   * Every case gets its own terms: cases.commission_rate / cases.agent_share.
--     They are stamped ONCE, from the company's settings, when the case first
--     becomes Closed Won (trigger cases_stamp_commission_terms) and can't change
--     afterwards (only the postgres role can, for a deliberate manual fix).
--   * Every Closed Won case that exists today is stamped 0.15% / 90%: exactly the
--     figures its payouts were calculated on.
--   * Open cases keep NULL terms: their "potential revenue" is an estimate and
--     follows the company's current settings until they close.
--   * Every SQL function that had 0.0015 / 0.90 typed in now uses
--     COALESCE(case terms, company setting). Each is its LATEST definition with
--     only those constants changed (no other edits).
--
-- The correction fee is already stored per case (cases.correction_fee); the new
-- settings.correctionFee only changes the amount charged on new corrections, in
-- the API routes. Nothing in SQL hardcodes it.
--
-- Result before any admin edit: identical figures everywhere.

-- ── 1. Per-case terms ────────────────────────────────────────────────────────
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS commission_rate numeric;
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS agent_share numeric;
ALTER TABLE public.cases DROP CONSTRAINT IF EXISTS cases_commission_rate_range;
ALTER TABLE public.cases ADD CONSTRAINT cases_commission_rate_range
    CHECK (commission_rate IS NULL OR (commission_rate > 0 AND commission_rate <= 0.05));
ALTER TABLE public.cases DROP CONSTRAINT IF EXISTS cases_agent_share_range;
ALTER TABLE public.cases ADD CONSTRAINT cases_agent_share_range
    CHECK (agent_share IS NULL OR (agent_share >= 0 AND agent_share <= 1));

-- ── 2. The company's current terms (defaults = the old constants) ────────────
CREATE OR REPLACE FUNCTION public.org_number(p_settings jsonb, p_key text)
RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN jsonb_typeof(p_settings -> p_key) = 'number' THEN (p_settings ->> p_key)::numeric END
$$;

CREATE OR REPLACE FUNCTION public.org_commission_rate(p_user uuid)
RETURNS numeric LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT COALESCE(public.org_number(public.org_settings_of(p_user), 'commissionRate'), 0.0015)
$$;

CREATE OR REPLACE FUNCTION public.org_agent_share(p_user uuid)
RETURNS numeric LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT COALESCE(public.org_number(public.org_settings_of(p_user), 'agentShare'), 0.90)
$$;

-- Case triggers call these as the agent's role.
REVOKE ALL ON FUNCTION public.org_commission_rate(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.org_agent_share(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.org_commission_rate(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.org_agent_share(uuid) TO authenticated, service_role;

-- ── 3. Agents can't write terms (latest protect_case_admin_fields, from
--       20261120000000, plus the two columns) ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.protect_case_admin_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF current_user NOT IN ('authenticated', 'anon') THEN
        RETURN NEW;
    END IF;

    IF current_user = 'authenticated' THEN
        IF public.is_admin_user() THEN
            RETURN NEW;
        END IF;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.commission_status IS DISTINCT FROM 'unpaid' THEN
            RAISE EXCEPTION 'Only an admin can set commission status'
                USING ERRCODE = '42501';
        END IF;
        IF COALESCE(NEW.correction_fee, 0) <> 0 OR COALESCE(NEW.corrections, '[]'::jsonb) <> '[]'::jsonb THEN
            RAISE EXCEPTION 'Only an admin can record a correction'
                USING ERRCODE = '42501';
        END IF;
        -- Stamped by cases_stamp_commission_terms (which runs after this trigger).
        IF NEW.commission_rate IS NOT NULL OR NEW.agent_share IS NOT NULL THEN
            RAISE EXCEPTION 'Commission terms are set by HUB'
                USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    -- UPDATE
    IF NEW.commission_status IS DISTINCT FROM OLD.commission_status THEN
        RAISE EXCEPTION 'Only an admin can change commission status'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.correction_fee IS DISTINCT FROM OLD.correction_fee
       OR NEW.corrections IS DISTINCT FROM OLD.corrections THEN
        RAISE EXCEPTION 'Only an admin can record a correction'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.commission_rate IS DISTINCT FROM OLD.commission_rate
       OR NEW.agent_share IS DISTINCT FROM OLD.agent_share THEN
        RAISE EXCEPTION 'Commission terms are set by HUB'
            USING ERRCODE = '42501';
    END IF;

    -- Submitted as Closed Won = final for the agent (paid or not). An admin
    -- sends it back via the correction route if it needs fixing.
    IF (OLD.stage = 'Closed Won' OR OLD.commission_status = 'paid') AND (
           NEW.stage           IS DISTINCT FROM OLD.stage
        OR NEW.case_type       IS DISTINCT FROM OLD.case_type
        OR NEW.closed_won_data IS DISTINCT FROM OLD.closed_won_data
        OR NEW.client_name IS DISTINCT FROM OLD.client_name
        OR NEW.client_mobile IS DISTINCT FROM OLD.client_mobile
        OR NEW.client_email IS DISTINCT FROM OLD.client_email
        OR NEW.closed_package_details IS DISTINCT FROM OLD.closed_package_details
        OR NEW.closed_interest_rate IS DISTINCT FROM OLD.closed_interest_rate
        OR NEW.closed_tenure IS DISTINCT FROM OLD.closed_tenure
        OR NEW.subsidy_provided IS DISTINCT FROM OLD.subsidy_provided
        OR NEW.clawback_end_date IS DISTINCT FROM OLD.clawback_end_date
    ) THEN
        RAISE EXCEPTION 'This case has been submitted as Closed Won — contact an admin to change it'
            USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

-- ── 4. Functions: constants → the case's terms ──────────────────────────────
-- case_gross: latest definition from 20261204000000_admin_finance_ledger.sql; only the 0.15% / 90% constants changed.
CREATE OR REPLACE FUNCTION public.case_gross(c public.cases)
RETURNS numeric LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT round(public.case_loan_value(c) * COALESCE(c.commission_rate, public.org_commission_rate(c.created_by)), 2)
$$;

-- case_agent_owed: latest definition from 20261204000000_admin_finance_ledger.sql; only the 0.15% / 90% constants changed.
CREATE OR REPLACE FUNCTION public.case_agent_owed(c public.cases)
RETURNS numeric LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT round(public.case_gross(c) * COALESCE(c.agent_share, public.org_agent_share(c.created_by)), 2) - COALESCE(c.correction_fee, 0)
$$;

-- recompute_case_payout: latest definition from 20261202000000_commission_payout_ledger.sql; only the 0.15% / 90% constants changed.
CREATE OR REPLACE FUNCTION public.recompute_case_payout(p_case uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_due   numeric;
    v_paid  numeric;
    v_last  date;
BEGIN
    SELECT
        round(round(
            CASE
                WHEN COALESCE((c.closed_won_data ->> 'original_loan_total')::numeric, 0) > 0
                    THEN (c.closed_won_data ->> 'original_loan_total')::numeric
                WHEN c.case_type IN ('Refinancing', 'Equity Loan')
                    THEN GREATEST(COALESCE(c.existing_loan_amount, 0), 0)
                ELSE GREATEST(COALESCE(c.loan_size, 0), 0)
            END * COALESCE(c.commission_rate, public.org_commission_rate(c.created_by)), 2) * COALESCE(c.agent_share, public.org_agent_share(c.created_by)), 2) - COALESCE(c.correction_fee, 0)
    INTO v_due
    FROM public.cases c WHERE c.id = p_case;

    SELECT COALESCE(SUM(amount), 0), MAX(paid_on) INTO v_paid, v_last
    FROM public.commission_payouts WHERE case_id = p_case;

    PERFORM set_config('hub.payout_ledger', '1', true);   -- lets the guard below allow it
    UPDATE public.cases SET
        commission_paid_total = v_paid,
        commission_status = CASE WHEN v_paid > 0 AND v_paid >= v_due - 0.005 THEN 'paid' ELSE 'unpaid' END,
        commission_paid_at = CASE WHEN v_paid > 0 AND v_paid >= v_due - 0.005
                                  THEN (v_last::timestamp AT TIME ZONE 'Asia/Singapore') END
    WHERE id = p_case;
    PERFORM set_config('hub.payout_ledger', '', true);
END;
$$;

-- case_summary: latest definition from 20261202000000_commission_payout_ledger.sql; only the 0.15% / 90% constants changed.
CREATE OR REPLACE FUNCTION public.case_summary(
    p_viewer_id uuid,
    p_is_admin  boolean DEFAULT false,
    p_agent     uuid    DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
WITH base AS (
    SELECT
        c.id, c.created_by, c.stage, c.case_type, c.created_at,
        c.follow_up_date, c.lock_in_end_date, c.commission_status,
        COALESCE(c.commission_paid_total, 0) AS paid_total,
        COALESCE(c.correction_fee, 0) AS correction_fee,
        p.name AS agent_name,
        COALESCE(c.commission_rate, public.org_commission_rate(c.created_by)) AS terms_rate,
        COALESCE(c.agent_share, public.org_agent_share(c.created_by)) AS terms_share,
        -- Mirrors caseLoanBase(): the Letter of Offer total for a closed deal,
        -- otherwise the agent's estimate for the case type.
        CASE
            WHEN c.stage = 'Closed Won'
                 AND COALESCE((c.closed_won_data ->> 'original_loan_total')::numeric, 0) > 0
                THEN (c.closed_won_data ->> 'original_loan_total')::numeric
            WHEN c.case_type IN ('Refinancing', 'Equity Loan')
                THEN GREATEST(COALESCE(c.existing_loan_amount, 0), 0)
            ELSE GREATEST(COALESCE(c.loan_size, 0), 0)
        END AS loan_value
    FROM public.cases c
    LEFT JOIN public.profiles p ON p.id = c.created_by
    WHERE
        -- Explicit scoping: called with the service-role key, which bypasses RLS.
        (p_is_admin OR c.created_by = p_viewer_id)
        AND (p_agent IS NULL OR c.created_by = p_agent)
        -- Every consumer of these numbers filters drafts out, so they never
        -- enter the aggregate in the first place.
        AND NOT (c.stage = 'Touched Base' AND COALESCE(BTRIM(c.client_name), '') = '')
),
scored AS (
    SELECT
        b.*,
        CASE
            WHEN b.stage IN ('Closed Lost', 'Inactive') THEN NULL
            WHEN b.stage = 'Closed Won' AND b.commission_status = 'paid' THEN 'closed_paid'
            WHEN b.stage = 'Closed Won' THEN 'closed_unpaid'
            ELSE 'open'
        END AS bucket,
        round(b.loan_value * b.terms_rate, 2) AS gross
    FROM base b
),
comm AS (
    SELECT
        s.*,
        -- A correction fee comes out of the agent's share and goes to TLC, so
        -- agent + tlc still equals gross.
        round(s.gross * s.terms_share, 2) - s.correction_fee AS agent_share,
        round(s.gross * (1 - s.terms_share), 2) + s.correction_fee AS tlc_share
    FROM scored s
),
months AS (
    -- Last six calendar months including the current one, so a month with no
    -- cases still appears as a zero rather than vanishing from the chart.
    SELECT to_char(d, 'YYYY-MM') AS month
    FROM generate_series(
        date_trunc('month', CURRENT_DATE) - interval '5 months',
        date_trunc('month', CURRENT_DATE),
        interval '1 month'
    ) AS d
),
top_agents AS (
    SELECT
        COALESCE(MAX(c.agent_name), 'Unknown agent') AS name,
        count(*)                                     AS count,
        COALESCE(SUM(c.agent_share) FILTER (WHERE c.bucket IS NOT NULL), 0) AS commission
    FROM comm c
    WHERE c.stage <> 'Inactive'
    GROUP BY c.created_by
    ORDER BY count(*) DESC
    LIMIT 10
)
SELECT jsonb_build_object(
    'total_cases',  (SELECT count(*) FROM comm WHERE stage <> 'Inactive'),
    'active_cases', (SELECT count(*) FROM comm WHERE stage NOT IN ('Closed Won', 'Closed Lost', 'Inactive')),
    'inactive_cases', (SELECT count(*) FROM comm WHERE stage = 'Inactive'),
    'closed_won',   (SELECT count(*) FROM comm WHERE stage = 'Closed Won'),
    'closed_lost',  (SELECT count(*) FROM comm WHERE stage = 'Closed Lost'),

    -- Same window and rules as the Upcoming Lock-ins screen, so the count on the
    -- dashboard always matches the list it links to.
    'upcoming_lock_ins', (
        SELECT count(*) FROM comm
        WHERE stage <> 'Closed Lost'
          AND lock_in_end_date IS NOT NULL
          AND lock_in_end_date >= CURRENT_DATE
          AND lock_in_end_date <= CURRENT_DATE + 90
    ),

    -- Loan volume spans every non-draft case INCLUDING Closed Lost, which is
    -- what the Analytics screen has always shown. The commission figures below
    -- deliberately do not — they are bucket-gated.
    'volume', (SELECT COALESCE(SUM(loan_value), 0) FROM comm WHERE stage <> 'Inactive'),

    'commission', jsonb_build_object(
        'gross',              (SELECT COALESCE(SUM(gross),       0) FROM comm WHERE bucket IS NOT NULL),
        'agent',              (SELECT COALESCE(SUM(agent_share), 0) FROM comm WHERE bucket IS NOT NULL),
        'tlc',                (SELECT COALESCE(SUM(tlc_share),   0) FROM comm WHERE bucket IS NOT NULL),
        'open',               (SELECT COALESCE(SUM(agent_share), 0) FROM comm WHERE bucket = 'open'),
        -- Ledger (20261202000000): what's still OWED (share − paid so far, so a
        -- partial payment reduces it) and what has actually been PAID.
        'closed_unpaid',      (SELECT COALESCE(SUM(agent_share - paid_total), 0) FROM comm WHERE bucket = 'closed_unpaid'),
        'closed_paid',        (SELECT COALESCE(SUM(paid_total), 0) FROM comm WHERE stage = 'Closed Won'),
        'total',              (SELECT COALESCE(SUM(agent_share), 0) FROM comm WHERE bucket IS NOT NULL),
        'active_cases',       (SELECT count(*) FROM comm WHERE bucket = 'open'),
        'count_open',         (SELECT count(*) FROM comm WHERE bucket = 'open'),
        'count_closed_unpaid',(SELECT count(*) FROM comm WHERE bucket = 'closed_unpaid'),
        'count_closed_paid',  (SELECT count(*) FROM comm WHERE bucket = 'closed_paid')
    ),

    -- COALESCE because jsonb_object_agg over an empty set returns NULL, which
    -- would arrive at the client as `null` rather than an empty map.
    'stage_counts', COALESCE((
        SELECT jsonb_object_agg(stage, n) FROM (
            SELECT stage, count(*) AS n FROM comm GROUP BY stage
        ) s
    ), '{}'::jsonb),

    'type_counts', COALESCE((
        SELECT jsonb_object_agg(case_type, n) FROM (
            SELECT case_type, count(*) AS n FROM comm GROUP BY case_type
        ) t
    ), '{}'::jsonb),

    'monthly', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('month', m.month, 'count', (
            SELECT count(*) FROM comm WHERE comm.stage <> 'Inactive' AND to_char(comm.created_at, 'YYYY-MM') = m.month
        )) ORDER BY m.month)
        FROM months m
    ), '[]'::jsonb),

    'follow_ups', jsonb_build_object(
        'total',    (SELECT count(*) FROM comm WHERE follow_up_date IS NOT NULL),
        'overdue',  (SELECT count(*) FROM comm WHERE follow_up_date IS NOT NULL AND follow_up_date <= CURRENT_DATE),
        'upcoming', (SELECT count(*) FROM comm WHERE follow_up_date IS NOT NULL AND follow_up_date >  CURRENT_DATE)
    ),

    'top_agents', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('name', name, 'count', count, 'commission', commission))
        FROM top_agents
    ), '[]'::jsonb)
);
$$;

-- closed_won_by_month: latest definition from 20261130000000_closed_won_agent_share.sql; only the 0.15% / 90% constants changed.
CREATE OR REPLACE FUNCTION public.closed_won_by_month(
    p_viewer_id uuid,
    p_is_admin  boolean DEFAULT false,
    p_agent     uuid    DEFAULT NULL,
    p_from      text    DEFAULT NULL,   -- 'YYYY-MM' inclusive
    p_to        text    DEFAULT NULL    -- 'YYYY-MM' inclusive
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
WITH closed AS (
    SELECT
        to_char(public.case_closed_on(c.closed_won_data, c.updated_at), 'YYYY-MM') AS month,
        CASE
            WHEN COALESCE((c.closed_won_data ->> 'original_loan_total')::numeric, 0) > 0
                THEN (c.closed_won_data ->> 'original_loan_total')::numeric
            WHEN c.case_type IN ('Refinancing', 'Equity Loan')
                THEN GREATEST(COALESCE(c.existing_loan_amount, 0), 0)
            ELSE GREATEST(COALESCE(c.loan_size, 0), 0)
        END AS loan_value,
        COALESCE(c.correction_fee, 0) AS correction_fee,
        COALESCE(c.commission_rate, public.org_commission_rate(c.created_by)) AS terms_rate,
        COALESCE(c.agent_share, public.org_agent_share(c.created_by)) AS terms_share
    FROM public.cases c
    WHERE c.stage = 'Closed Won'
      AND (p_is_admin OR c.created_by = p_viewer_id)
      AND (p_agent IS NULL OR c.created_by = p_agent)
)
SELECT COALESCE(jsonb_agg(jsonb_build_object('month', month, 'cases', n, 'loan_volume', vol, 'gross', gross, 'agent_share', share) ORDER BY month), '[]'::jsonb)
FROM (
    SELECT month, count(*) AS n, SUM(loan_value) AS vol,
           -- Agent take-home EARNED that month (paid or not), per case like
           -- case_summary(): round(round(loan × rate) × share) − correction fee,
           -- each case at its own frozen terms (20261222000000).
           SUM(round(round(loan_value * terms_rate, 2) * terms_share, 2) - correction_fee) AS share,
           SUM(round(loan_value * terms_rate, 2)) AS gross
    FROM closed
    WHERE (p_from IS NULL OR month >= p_from) AND (p_to IS NULL OR month <= p_to)
    GROUP BY month
) m;
$$;

-- case_commission_by_agent: latest definition from 20261202000000_commission_payout_ledger.sql; only the 0.15% / 90% constants changed.
CREATE OR REPLACE FUNCTION public.case_commission_by_agent()
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
WITH roster AS (
    SELECT
        p.id,
        COALESCE(NULLIF(BTRIM(p.name), ''), 'Unnamed agent') AS name
    FROM public.profiles p
    WHERE p.role = 'agent'
      AND p.app_type = 'insurance'
      AND COALESCE(p.status, '') <> 'disabled'
),
scored AS (
    SELECT
        c.created_by,
        COALESCE(c.correction_fee, 0) AS correction_fee,
        COALESCE(c.commission_paid_total, 0) AS paid_total,
        COALESCE(c.agent_share, public.org_agent_share(c.created_by)) AS terms_share,
        CASE
            WHEN c.stage = 'Closed Won' AND c.commission_status = 'paid' THEN 'closed_paid'
            WHEN c.stage = 'Closed Won' THEN 'closed_unpaid'
            ELSE 'open'
        END AS bucket,
        round(
            CASE
                WHEN c.stage = 'Closed Won'
                     AND COALESCE((c.closed_won_data ->> 'original_loan_total')::numeric, 0) > 0
                    THEN (c.closed_won_data ->> 'original_loan_total')::numeric
                WHEN c.case_type IN ('Refinancing', 'Equity Loan')
                    THEN GREATEST(COALESCE(c.existing_loan_amount, 0), 0)
                ELSE GREATEST(COALESCE(c.loan_size, 0), 0)
            END * COALESCE(c.commission_rate, public.org_commission_rate(c.created_by)), 2
        ) AS gross
    FROM public.cases c
    WHERE
        -- No bucket => excluded from earnings entirely.
        c.stage NOT IN ('Closed Lost', 'Inactive')
        AND NOT (c.stage = 'Touched Base' AND COALESCE(BTRIM(c.client_name), '') = '')
),
per_case AS (
    SELECT s.created_by, s.bucket, s.paid_total, round(s.gross * s.terms_share, 2) - s.correction_fee AS agent_share
    FROM scored s
),
per_agent AS (
    SELECT
        r.id   AS "agentId",
        r.name AS "agentName",
        COALESCE(SUM(pc.agent_share) FILTER (WHERE pc.bucket = 'open'),          0) AS open,
        COALESCE(SUM(pc.agent_share - pc.paid_total) FILTER (WHERE pc.bucket = 'closed_unpaid'), 0) AS "closedUnpaid",
        COALESCE(SUM(pc.paid_total) FILTER (WHERE pc.bucket IN ('closed_paid', 'closed_unpaid')), 0) AS "closedPaid",
        COALESCE(count(*)            FILTER (WHERE pc.bucket = 'open'),          0) AS "activeCases",
        COALESCE(SUM(pc.agent_share),                                            0) AS total
    FROM roster r
    LEFT JOIN per_case pc ON pc.created_by = r.id
    GROUP BY r.id, r.name
)
SELECT COALESCE(
    (SELECT jsonb_agg(to_jsonb(pa) ORDER BY pa.total DESC, pa."agentName") FROM per_agent pa),
    '[]'::jsonb
);
$$;

-- finance_overview: latest definition from 20261217000000_ipa_stage.sql; only the 0.15% / 90% constants changed.
CREATE OR REPLACE FUNCTION public.finance_overview()
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
WITH f AS (SELECT * FROM finance_cases()),
sgt AS (SELECT (now() AT TIME ZONE 'Asia/Singapore')::date AS today)
SELECT jsonb_build_object(
    'agents', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', COALESCE(NULLIF(BTRIM(p.name), ''), 'Unnamed agent')) ORDER BY p.name)
        FROM profiles p WHERE (p.role = 'agent' AND p.app_type = 'insurance') OR EXISTS (SELECT 1 FROM f WHERE f.agent_id = p.id)), '[]'::jsonb),
    'closed', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM (
        SELECT to_char(closed_on, 'YYYY-MM') AS month, agent_id AS agent, bank, source, case_type AS type,
               count(*) AS cases, SUM(loan) AS volume, SUM(gross) AS gross, SUM(agent_share) AS agent_share, SUM(tlc_share) AS tlc, SUM(fee) AS fees
        FROM f GROUP BY 1, 2, 3, 4, 5) x), '[]'::jsonb),
    'payouts', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM (
        SELECT to_char(cp.paid_on, 'YYYY-MM') AS month, c.created_by AS agent,
               (u.case_id IS NULL OR EXISTS (SELECT 1 FROM bank_receipts br WHERE br.case_id = c.id)) AS tracked, SUM(cp.amount) AS amount
        FROM commission_payouts cp JOIN cases c ON c.id = cp.case_id
        LEFT JOIN bank_receipt_untracked u ON u.case_id = c.id GROUP BY 1, 2, 3) x), '[]'::jsonb),
    'receipts', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM (
        SELECT to_char(br.received_on, 'YYYY-MM') AS month, c.created_by AS agent, COALESCE(br.bank, 'Not set') AS bank, SUM(br.amount) AS amount
        FROM bank_receipts br JOIN cases c ON c.id = br.case_id GROUP BY 1, 2, 3) x), '[]'::jsonb),
    'agent_owed', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM (
        SELECT agent_id AS agent, count(*) AS cases, SUM(agent_share - paid) AS amount,
            COALESCE(SUM(agent_share - paid) FILTER (WHERE sgt.today - closed_on <= 30), 0) AS d30,
            COALESCE(SUM(agent_share - paid) FILTER (WHERE sgt.today - closed_on BETWEEN 31 AND 60), 0) AS d60,
            COALESCE(SUM(agent_share - paid) FILTER (WHERE sgt.today - closed_on > 60), 0) AS older
        FROM f CROSS JOIN sgt WHERE agent_share - paid > 0.005 GROUP BY 1) x), '[]'::jsonb),
    'bank_owed', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM (
        SELECT agent_id AS agent, bank, count(*) AS cases, SUM(gross - received) AS amount,
            COALESCE(SUM(gross - received) FILTER (WHERE sgt.today - closed_on <= 30), 0) AS d30,
            COALESCE(SUM(gross - received) FILTER (WHERE sgt.today - closed_on BETWEEN 31 AND 60), 0) AS d60,
            COALESCE(SUM(gross - received) FILTER (WHERE sgt.today - closed_on > 60), 0) AS older
        FROM f CROSS JOIN sgt WHERE tracked AND gross - received > 0.005 GROUP BY 1, 2) x), '[]'::jsonb),
    'pipeline', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM (
        SELECT c.stage, c.created_by AS agent, count(*) AS cases, SUM(case_loan_value(c)) AS volume,
               SUM(case_gross(c) - round(case_gross(c) * COALESCE(c.agent_share, public.org_agent_share(c.created_by)), 2)) AS tlc
        FROM cases c
        WHERE c.stage IN ('Touched Base','Pending Docs','IPA','Pending Approval','Pending Signature')
          AND NOT (c.stage = 'Touched Base' AND COALESCE(BTRIM(c.client_name), '') = '')
        GROUP BY 1, 2) x), '[]'::jsonb),
    'leads', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM (
        SELECT to_char(c.first_activated_at AT TIME ZONE 'Asia/Singapore', 'YYYY-MM') AS month, c.created_by AS agent, count(*) AS activated,
               count(*) FILTER (WHERE c.stage = 'Closed Won') AS won, count(*) FILTER (WHERE c.stage = 'Closed Lost') AS lost
        FROM cases c WHERE c.first_activated_at IS NOT NULL GROUP BY 1, 2) x), '[]'::jsonb),
    'refi', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM (
        SELECT to_char(closed_on + make_interval(months => round(lockin_years * 12)::int), 'YYYY-MM') AS month, agent_id AS agent,
               count(*) AS cases, SUM(next_outstanding) AS volume,
               SUM(round(next_outstanding * public.org_commission_rate(agent_id), 2)
                   - round(round(next_outstanding * public.org_commission_rate(agent_id), 2) * public.org_agent_share(agent_id), 2)) AS tlc
        FROM f WHERE lockin_years > 0 AND next_outstanding > 0 AND NOT revisited GROUP BY 1, 2) x), '[]'::jsonb)
)
$$;

-- own_earnings: latest definition from 20261213000000_own_cases.sql; only the 0.15% / 90% constants changed.
CREATE OR REPLACE FUNCTION public.own_earnings(p_owner uuid, p_scope text, p_bucket text, p_limit int)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
WITH raw AS MATERIALIZED (
    SELECT to_char(case_closed_on(c.closed_won_data, c.updated_at), 'YYYY-MM') AS month,
           CASE
               WHEN COALESCE((c.closed_won_data ->> 'original_loan_total')::numeric, 0) > 0
                   THEN (c.closed_won_data ->> 'original_loan_total')::numeric
               WHEN c.case_type IN ('Refinancing', 'Equity Loan') THEN GREATEST(COALESCE(c.existing_loan_amount, 0), 0)
               ELSE GREATEST(COALESCE(c.loan_size, 0), 0)
           END AS loan,
           COALESCE(c.correction_fee, 0) AS fee, COALESCE(c.commission_paid_total, 0) AS paid,
           CASE WHEN c.commission_status = 'paid' THEN 'closed_paid' ELSE 'closed_unpaid' END AS bucket,
           COALESCE(c.commission_rate, public.org_commission_rate(c.created_by)) AS terms_rate, COALESCE(c.agent_share, public.org_agent_share(c.created_by)) AS terms_share
    FROM cases c WHERE c.created_by = p_owner AND c.stage = 'Closed Won'
), won AS MATERIALIZED (
    SELECT r.*, round(round(r.loan * r.terms_rate, 2) * r.terms_share, 2) - r.fee AS share,
           (p_scope IS NULL OR starts_with(r.month, p_scope)) AS in_scope
    FROM raw r
)
SELECT own_cases(p_owner, p_limit, 'Closed Won', 'closed', p_closed => p_scope, p_bucket => p_bucket, p_count_only => true)
|| jsonb_build_object('meta', jsonb_build_object(
    'awaiting',       (SELECT COALESCE(SUM(share - paid), 0) FROM won WHERE bucket = 'closed_unpaid'),
    'awaiting_cases', (SELECT count(*) FROM won WHERE bucket = 'closed_unpaid'),
    'closed_cases',   (SELECT count(*) FROM won),
    'counts', (SELECT jsonb_build_object('all', count(*),
        'closed_unpaid', count(*) FILTER (WHERE bucket = 'closed_unpaid'),
        'closed_paid',   count(*) FILTER (WHERE bucket = 'closed_paid')) FROM won WHERE in_scope),
    'months', COALESCE((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.month) FROM (
        SELECT month, count(*) AS cases, SUM(loan) AS loan_volume, SUM(share) AS agent_share FROM won WHERE month IS NOT NULL GROUP BY month) m), '[]'::jsonb),
    -- Per month of the list on screen (period + tab), however many rows are loaded.
    'groups', COALESCE((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.month DESC) FROM (
        SELECT month, count(*) AS cases, SUM(share) AS agent_share FROM won
        WHERE in_scope AND (p_bucket IS NULL OR bucket = p_bucket) GROUP BY month) g), '[]'::jsonb)
))
$$;

-- paid_commission_by_month: latest definition from 20261128000000_commission_paid_at.sql; only the 0.15% / 90% constants changed.
CREATE OR REPLACE FUNCTION public.paid_commission_by_month(
    p_viewer_id uuid,
    p_is_admin  boolean DEFAULT false,
    p_agent     uuid    DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
WITH paid AS (
    SELECT
        to_char(c.commission_paid_at AT TIME ZONE 'Asia/Singapore', 'YYYY-MM') AS month,
        round(
            CASE
                WHEN COALESCE((c.closed_won_data ->> 'original_loan_total')::numeric, 0) > 0
                    THEN (c.closed_won_data ->> 'original_loan_total')::numeric
                WHEN c.case_type IN ('Refinancing', 'Equity Loan')
                    THEN GREATEST(COALESCE(c.existing_loan_amount, 0), 0)
                ELSE GREATEST(COALESCE(c.loan_size, 0), 0)
            END * COALESCE(c.commission_rate, public.org_commission_rate(c.created_by)) * COALESCE(c.agent_share, public.org_agent_share(c.created_by)), 2
        ) - COALESCE(c.correction_fee, 0) AS agent_share
    FROM public.cases c
    WHERE c.stage = 'Closed Won'
      AND c.commission_status = 'paid'
      AND c.commission_paid_at IS NOT NULL
      AND (p_is_admin OR c.created_by = p_viewer_id)
      AND (p_agent IS NULL OR c.created_by = p_agent)
)
SELECT COALESCE(jsonb_agg(jsonb_build_object('month', month, 'cases', n, 'agent_share', amt) ORDER BY month), '[]'::jsonb)
FROM (SELECT month, count(*) AS n, SUM(agent_share) AS amt FROM paid GROUP BY month) m;
$$;

-- search_cases: latest definition from 20261209000000_stage_history_lockin_dashboard.sql; only the 0.15% / 90% constants changed.
CREATE OR REPLACE FUNCTION public.search_cases(
    p_viewer_id          uuid,
    p_is_admin           boolean     DEFAULT false,
    p_search             text        DEFAULT NULL,
    p_stage              text        DEFAULT 'active',
    p_case_type          text        DEFAULT NULL,
    p_agent              uuid        DEFAULT NULL,
    p_from               date        DEFAULT NULL,
    p_to                 date        DEFAULT NULL,
    p_month              text        DEFAULT NULL,
    p_include_drafts     boolean     DEFAULT false,
    p_include_agent_name boolean     DEFAULT false,
    p_updated_since      timestamptz DEFAULT NULL,
    p_exclude_stages     text[]      DEFAULT NULL,
    p_has_follow_up      boolean     DEFAULT false,
    p_follow_up_to       date        DEFAULT NULL,
    p_follow_up_after    date        DEFAULT NULL,
    p_lock_in_from       date        DEFAULT NULL,
    p_lock_in_to         date        DEFAULT NULL,
    p_bucket             text        DEFAULT NULL,
    p_drafts_only        boolean     DEFAULT false,
    p_own_only           boolean     DEFAULT false,
    p_sort               text        DEFAULT 'updated_at',
    p_dir                text        DEFAULT 'desc',
    p_limit              int         DEFAULT 50,
    p_offset             int         DEFAULT 0,
    p_missing_follow_up  boolean     DEFAULT false,
    p_closed_month       text        DEFAULT NULL,
    p_banker_name        text        DEFAULT NULL,
    p_banker_bank        text        DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
WITH opts AS (
    SELECT
        CASE
            WHEN p_sort IN ('follow_up_date', 'lock_in_end_date', 'created_at') THEN p_sort
            ELSE 'updated_at'
        END AS sort_col,
        (lower(COALESCE(p_dir, 'desc')) = 'asc') AS asc_dir
),
raw AS (
    SELECT
        c.id, c.created_by, c.stage, c.case_type, c.client_name, c.client_mobile,
        c.client_email, c.loan_size, c.property_type, c.property_price,
        c.current_bank, c.existing_loan_amount, c.lock_in_end_date,
        c.closed_package_details, c.closed_interest_rate, c.closed_tenure,
        c.subsidy_provided, c.clawback_end_date, c.remarks, c.created_at,
        c.updated_at, c.closed_lost_reason, c.closed_lost_notes, c.follow_up_date,
        c.referred_bankers, c.closed_won_data, c.commission_status, c.parent_case_id, c.correction_fee,
        c.follow_up_remark, c.no_follow_up, c.client_reminder_opt_in, c.stage_changed_at,
        c.commission_rate, c.agent_share,
        public.case_closed_on(c.closed_won_data, c.updated_at) AS closed_on,
        c.commission_paid_at, COALESCE(c.commission_paid_total, 0) AS commission_paid_total,
        CASE WHEN c.stage = 'Closed Won' THEN (
            SELECT jsonb_agg(jsonb_build_object('amount', cp.amount, 'paid_on', cp.paid_on) ORDER BY cp.paid_on, cp.created_at)
            FROM public.commission_payouts cp WHERE cp.case_id = c.id
        ) END AS payouts,
        jsonb_build_object('id', p.id, 'name', p.name, 'role', p.role) AS profiles,
        -- Mirrors caseLoanBase() in lib/insurance/commission.ts.
        CASE
            WHEN c.stage = 'Closed Won'
                 AND COALESCE((c.closed_won_data ->> 'original_loan_total')::numeric, 0) > 0
                THEN (c.closed_won_data ->> 'original_loan_total')::numeric
            WHEN c.case_type IN ('Refinancing', 'Equity Loan')
                THEN GREATEST(COALESCE(c.existing_loan_amount, 0), 0)
            ELSE GREATEST(COALESCE(c.loan_size, 0), 0)
        END AS loan_value,
        -- Mirrors commissionBucket(): NULL for drafts, Closed Lost and Inactive.
        CASE
            WHEN c.stage = 'Touched Base' AND COALESCE(BTRIM(c.client_name), '') = '' THEN NULL
            WHEN c.stage IN ('Closed Lost', 'Inactive') THEN NULL
            WHEN c.stage = 'Closed Won' AND c.commission_status = 'paid' THEN 'closed_paid'
            WHEN c.stage = 'Closed Won' THEN 'closed_unpaid'
            ELSE 'open'
        END AS bucket
    FROM public.cases c
    LEFT JOIN public.profiles p ON p.id = c.created_by
    WHERE
        -- Explicit scoping: called with the service-role key, which bypasses RLS.
        (p_is_admin OR c.created_by = p_viewer_id)
        -- Narrows an admin to their own rows. Redundant but harmless for agents,
        -- who are already restricted to themselves by the clause above.
        AND (NOT p_own_only OR c.created_by = p_viewer_id)
        AND (p_agent IS NULL OR c.created_by = p_agent)
        AND (
            CASE
                WHEN p_stage IS NULL OR p_stage IN ('', 'all') THEN TRUE
                WHEN p_stage = 'active' THEN c.stage NOT IN ('Closed Won', 'Closed Lost', 'Inactive')
                ELSE c.stage = p_stage
            END
        )
        AND (p_exclude_stages IS NULL OR NOT (c.stage = ANY (p_exclude_stages)))
        AND (p_case_type IS NULL OR p_case_type = '' OR c.case_type = p_case_type)
        -- Draft handling, mirroring isDraftCase():
        --   p_drafts_only  -> ONLY drafts (the planner's in-progress list)
        --   p_include_drafts -> drafts alongside everything else
        --   neither        -> drafts hidden (the default everywhere else)
        AND (
            CASE
                WHEN p_drafts_only
                    THEN c.stage = 'Touched Base' AND COALESCE(BTRIM(c.client_name), '') = ''
                WHEN p_include_drafts
                    THEN TRUE
                ELSE NOT (c.stage = 'Touched Base' AND COALESCE(BTRIM(c.client_name), '') = '')
            END
        )
        AND (
            p_search IS NULL OR BTRIM(p_search) = ''
            OR c.client_name   ILIKE '%' || BTRIM(p_search) || '%'
            OR c.client_mobile ILIKE '%' || BTRIM(p_search) || '%'
            OR c.client_email  ILIKE '%' || BTRIM(p_search) || '%'
            OR (p_include_agent_name AND p.name ILIKE '%' || BTRIM(p_search) || '%')
        )
        AND (p_from IS NULL OR c.created_at >= p_from::timestamptz)
        AND (p_to IS NULL OR c.created_at < ((p_to + 1)::timestamptz))
        AND (p_month IS NULL OR p_month = '' OR to_char(c.created_at, 'YYYY-MM') = p_month)
        -- Closed Won tab: the month the case was CLOSED (SGT), not created.
        AND (p_closed_month IS NULL OR p_closed_month = '' OR (
            c.stage = 'Closed Won'
            AND starts_with(to_char(public.case_closed_on(c.closed_won_data, c.updated_at), 'YYYY-MM'), p_closed_month)
        ))
        AND (p_updated_since IS NULL OR c.updated_at > p_updated_since)
        AND (NOT p_has_follow_up OR c.follow_up_date IS NOT NULL)
        -- Track: cases referred to one banker (name + bank).
        AND (p_banker_name IS NULL OR c.referred_bankers @> jsonb_build_array(
            jsonb_build_object('name', p_banker_name, 'bank', COALESCE(p_banker_bank, ''))))
        -- Action Centre "Needs a follow-up date": mirrors needsFollowUp() in
        -- lib/insurance/followUps.ts, minus cases already revisited (the follow-on
        -- case carries the follow-up).
        AND (NOT p_missing_follow_up OR (
            c.follow_up_date IS NULL
            AND NOT (c.no_follow_up AND c.stage = 'Closed Lost')
            AND NOT (c.stage = 'Touched Base' AND COALESCE(BTRIM(c.client_name), '') = '')
            AND NOT EXISTS (SELECT 1 FROM public.cases ch WHERE ch.parent_case_id = c.id)
        ))
        AND (p_follow_up_to    IS NULL OR c.follow_up_date <= p_follow_up_to)
        AND (p_follow_up_after IS NULL OR c.follow_up_date >  p_follow_up_after)
        AND (p_lock_in_from IS NULL OR c.lock_in_end_date >= p_lock_in_from)
        AND (p_lock_in_to   IS NULL OR c.lock_in_end_date <= p_lock_in_to)
),
filtered AS (
    SELECT * FROM raw
    WHERE
        p_bucket IS NULL OR p_bucket = ''
        OR (p_bucket = 'all' AND bucket IS NOT NULL)
        OR bucket = p_bucket
),
ordered AS (
    SELECT
        f.*,
        row_number() OVER (
            ORDER BY
                CASE WHEN o.sort_col = 'follow_up_date'   AND     o.asc_dir THEN f.follow_up_date   END ASC  NULLS LAST,
                CASE WHEN o.sort_col = 'follow_up_date'   AND NOT o.asc_dir THEN f.follow_up_date   END DESC NULLS LAST,
                CASE WHEN o.sort_col = 'lock_in_end_date' AND     o.asc_dir THEN f.lock_in_end_date END ASC  NULLS LAST,
                CASE WHEN o.sort_col = 'lock_in_end_date' AND NOT o.asc_dir THEN f.lock_in_end_date END DESC NULLS LAST,
                CASE WHEN o.sort_col = 'created_at'       AND     o.asc_dir THEN f.created_at       END ASC  NULLS LAST,
                CASE WHEN o.sort_col = 'created_at'       AND NOT o.asc_dir THEN f.created_at       END DESC NULLS LAST,
                CASE WHEN o.sort_col = 'updated_at'       AND     o.asc_dir THEN f.updated_at       END ASC  NULLS LAST,
                CASE WHEN o.sort_col = 'updated_at'       AND NOT o.asc_dir THEN f.updated_at       END DESC NULLS LAST,
                f.id
        ) AS rn
    FROM filtered f
    CROSS JOIN opts o
),
paged AS (
    SELECT *
    FROM ordered
    WHERE rn >  GREATEST(COALESCE(p_offset, 0), 0)
      AND rn <= GREATEST(COALESCE(p_offset, 0), 0) + GREATEST(COALESCE(p_limit, 50), 0)
)
SELECT jsonb_build_object(
    'rows', COALESCE((
        SELECT jsonb_agg(to_jsonb(pg) - 'rn' ORDER BY pg.rn) FROM paged pg
    ), '[]'::jsonb),
    'total',       (SELECT count(*) FROM filtered),
    'loan_volume', (SELECT COALESCE(SUM(loan_value), 0) FROM filtered),
    -- Agent take-home across the filter, per case exactly like case_summary():
    -- round(round(loan × rate) × share) − correction fee, each case at its own
    -- terms (20261222000000). Earnings' year footer.
    'agent_share', (SELECT COALESCE(SUM(round(round(loan_value * COALESCE(filtered.commission_rate, public.org_commission_rate(filtered.created_by)), 2) * COALESCE(filtered.agent_share, public.org_agent_share(filtered.created_by)), 2) - COALESCE(correction_fee, 0)), 0) FROM filtered)
);
$$;

-- view own_case_cards: latest definition from 20261217000000_ipa_stage.sql; only the 0.15% / 90% constants changed.
CREATE OR REPLACE VIEW public.own_case_cards WITH (security_invoker = true) AS
    SELECT c.id, jsonb_build_object(
        'id', c.id, 'stage', c.stage, 'case_type', c.case_type,
        'client_name', c.client_name, 'client_mobile', c.client_mobile, 'client_email', c.client_email,
        'created_at', c.created_at, 'updated_at', c.updated_at, 'stage_changed_at', c.stage_changed_at,
        'follow_up_date', c.follow_up_date, 'follow_up_remark', c.follow_up_remark, 'ipa_done', c.ipa_done,
        'no_follow_up', c.no_follow_up, 'client_reminder_opt_in', c.client_reminder_opt_in,
        'lock_in_end_date', c.lock_in_end_date, 'referred_bankers', c.referred_bankers,
        'current_bank', c.current_bank, 'parent_case_id', c.parent_case_id,
        'correction_fee', c.correction_fee, 'commission_status', c.commission_status,
        'commission_rate', c.commission_rate, 'agent_share', c.agent_share,
        'commission_paid_total', COALESCE(c.commission_paid_total, 0),
        'loan_value', CASE
            WHEN c.stage = 'Closed Won' AND COALESCE((c.closed_won_data ->> 'original_loan_total')::numeric, 0) > 0
                THEN (c.closed_won_data ->> 'original_loan_total')::numeric
            WHEN c.case_type IN ('Refinancing', 'Equity Loan') THEN GREATEST(COALESCE(c.existing_loan_amount, 0), 0)
            ELSE GREATEST(COALESCE(c.loan_size, 0), 0) END,
        'bucket', CASE
            WHEN c.stage = 'Touched Base' AND COALESCE(BTRIM(c.client_name), '') = '' THEN NULL
            WHEN c.stage IN ('Closed Lost', 'Inactive') THEN NULL
            WHEN c.stage = 'Closed Won' AND c.commission_status = 'paid' THEN 'closed_paid'
            WHEN c.stage = 'Closed Won' THEN 'closed_unpaid'
            ELSE 'open' END,
        'closed_on', CASE WHEN c.stage = 'Closed Won' THEN public.case_closed_on(c.closed_won_data, c.updated_at) END,
        'payouts', CASE WHEN c.stage = 'Closed Won' THEN (
            SELECT jsonb_agg(jsonb_build_object('amount', cp.amount, 'paid_on', cp.paid_on) ORDER BY cp.paid_on, cp.created_at)
            FROM public.commission_payouts cp WHERE cp.case_id = c.id) END,
        'closed_won_data', jsonb_strip_nulls(jsonb_build_object(
            'closed_at', c.closed_won_data -> 'closed_at',
            'lock_in_end_date', c.closed_won_data -> 'lock_in_end_date',
            'combined_outstanding', c.closed_won_data -> 'combined_outstanding',
            'package', CASE WHEN c.closed_won_data -> 'package' -> 'lockin_years' IS NOT NULL
                THEN jsonb_build_object('lockin_years', c.closed_won_data -> 'package' -> 'lockin_years') END,
            'lo_documents', CASE WHEN jsonb_typeof(c.closed_won_data -> 'lo_documents') = 'array' THEN (
                SELECT jsonb_agg(jsonb_build_object('path', d ->> 'path', 'uploaded_at', d ->> 'uploaded_at'))
                FROM jsonb_array_elements(c.closed_won_data -> 'lo_documents') d) END
        ))
    ) AS card
    FROM public.cases c;

-- ── 5. Stamp every existing Closed Won case with the terms it was paid on ────
-- User triggers off for this one statement: it only fills the two new columns,
-- and must not bump history, payouts or follow-up rules for every closed case.
ALTER TABLE public.cases DISABLE TRIGGER USER;
UPDATE public.cases SET commission_rate = 0.0015, agent_share = 0.90
WHERE stage = 'Closed Won' AND (commission_rate IS NULL OR agent_share IS NULL);
ALTER TABLE public.cases ENABLE TRIGGER USER;

-- ── 6. Stamp at closing; frozen afterwards ───────────────────────────────────
-- BEFORE triggers run in name order: cases_protect_admin_fields (rejects agent
-- writes to these columns) runs before this one, which then fills them in.
CREATE OR REPLACE FUNCTION public.cases_stamp_commission_terms()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND current_user <> 'postgres' AND (
           (OLD.commission_rate IS NOT NULL AND NEW.commission_rate IS DISTINCT FROM OLD.commission_rate)
        OR (OLD.agent_share IS NOT NULL AND NEW.agent_share IS DISTINCT FROM OLD.agent_share)) THEN
        RAISE EXCEPTION 'A case keeps the commission terms it closed on' USING ERRCODE = '42501';
    END IF;
    IF NEW.stage = 'Closed Won' THEN
        IF NEW.commission_rate IS NULL THEN NEW.commission_rate := public.org_commission_rate(NEW.created_by); END IF;
        IF NEW.agent_share IS NULL THEN NEW.agent_share := public.org_agent_share(NEW.created_by); END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS cases_stamp_commission_terms ON public.cases;
CREATE TRIGGER cases_stamp_commission_terms BEFORE INSERT OR UPDATE ON public.cases
    FOR EACH ROW EXECUTE FUNCTION public.cases_stamp_commission_terms();
