-- Lead Inbox: TLC's own website / Meta leads (agreed 2026-12-23).
--
-- A private inbox for the accounts an admin gives access to (Admin → Settings →
-- Lead Inbox). Every form, calculator or ad sheet sends its leads to ONE webhook
-- (POST /api/leads/incoming) with its own key; a real prospect is then converted
-- into a normal case.
--
-- Rules:
--   * Access is a per-account permission (feature_access), never "is admin".
--     The table is generic: a later feature adds its name to the CHECK list.
--   * Leads belong to the COMPANY (org_id), not to a person. Removing someone's
--     access unassigns their open leads; cases they already have stay theirs.
--   * One lead per mobile number; every enquiry is kept under it.
--   * Commission on a case that came from a lead is lead_inbox_settings.agent_share
--     (starts at 0: TLC keeps everything), stamped on the case when it is converted
--     and carried to its revisits. cases.agent_share already exists and is frozen
--     once set, so every payout / earnings / finance function follows it as is.
--     It is NOT in org_settings on purpose: every agent's browser reads those.
--
-- Server-only: RLS on with no client policies, no grants to anon/authenticated.
-- Changes no existing data.

-- ── 1. Who may use a feature ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.feature_access (
    user_id      uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
    feature      text NOT NULL CHECK (feature IN ('lead_inbox')),
    org_id       uuid NOT NULL REFERENCES public.organisations (id) ON DELETE CASCADE,
    email_alerts boolean NOT NULL DEFAULT true,
    granted_by   uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
    granted_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, feature)
);
CREATE INDEX IF NOT EXISTS feature_access_org_idx ON public.feature_access (org_id, feature);

-- ── 2. Inbox settings, one row per company ───────────────────────────────────
CREATE TABLE IF NOT EXISTS public.lead_inbox_settings (
    org_id           uuid PRIMARY KEY REFERENCES public.organisations (id) ON DELETE CASCADE,
    agent_share      numeric NOT NULL DEFAULT 0 CHECK (agent_share >= 0 AND agent_share <= 1),
    default_assignee uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
    updated_at       timestamptz NOT NULL DEFAULT now(),
    updated_by       uuid REFERENCES public.profiles (id) ON DELETE SET NULL
);
INSERT INTO public.lead_inbox_settings (org_id)
VALUES ('00000000-0000-4000-8000-000000000001') ON CONFLICT (org_id) DO NOTHING;

-- ── 3. Connections: one per form / calculator / ad sheet ─────────────────────
CREATE TABLE IF NOT EXISTS public.lead_connections (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id           uuid NOT NULL REFERENCES public.organisations (id) ON DELETE CASCADE,
    name             text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 80),
    -- Lead source its cases get (a code of the company's lead-source list).
    lead_source      text NOT NULL,
    -- Only a fingerprint of the key is kept; the key itself is shown once.
    key_hash         text NOT NULL UNIQUE,
    key_hint         text NOT NULL,
    is_active        boolean NOT NULL DEFAULT true,
    received_count   integer NOT NULL DEFAULT 0,
    last_received_at timestamptz,
    created_by       uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS lead_connections_name_idx ON public.lead_connections (org_id, lower(name));

-- ── 4. Leads ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.leads (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id           uuid NOT NULL REFERENCES public.organisations (id) ON DELETE CASCADE,
    name             text,
    mobile           text,
    -- leadMobileKey() in lib/leads/leads.ts: a Singapore number's 8 digits, else every digit.
    mobile_key       text,
    email            text,
    status           text NOT NULL DEFAULT 'new'
                     CHECK (status IN ('new', 'contacted', 'follow_up', 'converted', 'not_interested', 'junk')),
    follow_up_date   date,
    assigned_to      uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
    lead_source      text,
    unread           boolean NOT NULL DEFAULT true,
    enquiry_count    integer NOT NULL DEFAULT 0,
    first_enquiry_at timestamptz NOT NULL DEFAULT now(),
    last_enquiry_at  timestamptz NOT NULL DEFAULT now(),
    case_id          uuid REFERENCES public.cases (id) ON DELETE SET NULL,
    converted_at     timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    CHECK ((status = 'follow_up') = (follow_up_date IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS leads_mobile_idx ON public.leads (org_id, mobile_key) WHERE mobile_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS leads_email_idx ON public.leads (org_id, lower(email)) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS leads_status_idx ON public.leads (org_id, status, last_enquiry_at DESC);
CREATE INDEX IF NOT EXISTS leads_case_idx ON public.leads (case_id) WHERE case_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS leads_assigned_idx ON public.leads (assigned_to) WHERE assigned_to IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.lead_enquiries (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    lead_id       uuid NOT NULL REFERENCES public.leads (id) ON DELETE CASCADE,
    connection_id uuid REFERENCES public.lead_connections (id) ON DELETE SET NULL,
    -- The connection's name at the time, so renaming it never rewrites history.
    source_name   text NOT NULL,
    external_id   text,
    -- What the person typed this time (may differ from the lead's own details).
    contact       jsonb NOT NULL DEFAULT '{}'::jsonb,
    -- [{ "label": "Loan amount", "value": "750000" }, …] in the form's order.
    answers       jsonb NOT NULL DEFAULT '[]'::jsonb,
    received_at   timestamptz NOT NULL DEFAULT now(),
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lead_enquiries_lead_idx ON public.lead_enquiries (lead_id, received_at DESC);
CREATE INDEX IF NOT EXISTS lead_enquiries_external_idx ON public.lead_enquiries (connection_id, external_id) WHERE external_id IS NOT NULL;

-- Everything done to a lead (notes included). Never edited.
CREATE TABLE IF NOT EXISTS public.lead_events (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    lead_id    uuid NOT NULL REFERENCES public.leads (id) ON DELETE CASCADE,
    kind       text NOT NULL CHECK (kind IN ('note', 'status', 'assigned', 'details', 'returned', 'converted')),
    detail     jsonb NOT NULL DEFAULT '{}'::jsonb,
    by_user    uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lead_events_lead_idx ON public.lead_events (lead_id, id DESC);

-- Every case that came from a lead: the converted one and its later revisits.
-- Kept apart from `cases` because agents' browsers read whole rows of that table.
CREATE TABLE IF NOT EXISTS public.lead_cases (
    case_id uuid PRIMARY KEY REFERENCES public.cases (id) ON DELETE CASCADE,
    lead_id uuid NOT NULL REFERENCES public.leads (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS lead_cases_lead_idx ON public.lead_cases (lead_id);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['feature_access', 'lead_inbox_settings', 'lead_connections', 'leads', 'lead_enquiries', 'lead_events', 'lead_cases'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    END LOOP;
END $$;

-- "Is this lead already somebody's client?" Built-in functions only: an index
-- expression runs as whoever writes the row, so it must never need a grant.
CREATE INDEX IF NOT EXISTS cases_mobile_last8_idx
    ON public.cases (("right"(regexp_replace(COALESCE(client_mobile, ''), '\D', '', 'g'), 8)));
CREATE INDEX IF NOT EXISTS property_cases_mobile_last8_idx
    ON public.property_cases (("right"(regexp_replace(COALESCE(client_mobile, ''), '\D', '', 'g'), 8)));

-- ── 5. A revisit of a lead's case is still TLC's lead ────────────────────────
-- BEFORE triggers run in name order: cases_protect_admin_fields (refuses an
-- agent-supplied share) has already run by the time this fills it in.
CREATE OR REPLACE FUNCTION public.cases_stamp_lead_share()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NEW.parent_case_id IS NOT NULL AND NEW.agent_share IS NULL
       AND EXISTS (SELECT 1 FROM lead_cases WHERE case_id = NEW.parent_case_id) THEN
        NEW.agent_share := COALESCE((
            SELECT s.agent_share FROM lead_cases lc JOIN leads l ON l.id = lc.lead_id
            JOIN lead_inbox_settings s ON s.org_id = l.org_id WHERE lc.case_id = NEW.parent_case_id), 0);
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS cases_stamp_lead_share ON public.cases;
CREATE TRIGGER cases_stamp_lead_share BEFORE INSERT ON public.cases
    FOR EACH ROW WHEN (NEW.parent_case_id IS NOT NULL) EXECUTE FUNCTION public.cases_stamp_lead_share();

CREATE OR REPLACE FUNCTION public.cases_link_lead_revisit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    INSERT INTO lead_cases (case_id, lead_id)
    SELECT NEW.id, lead_id FROM lead_cases WHERE case_id = NEW.parent_case_id
    ON CONFLICT (case_id) DO NOTHING;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS cases_link_lead_revisit ON public.cases;
CREATE TRIGGER cases_link_lead_revisit AFTER INSERT ON public.cases
    FOR EACH ROW WHEN (NEW.parent_case_id IS NOT NULL) EXECUTE FUNCTION public.cases_link_lead_revisit();

-- ── 6. People ────────────────────────────────────────────────────────────────
-- Active Premium accounts of the company, with their login email (auth.users
-- isn't reachable through the API, hence SECURITY DEFINER) and their access.
CREATE OR REPLACE FUNCTION public.lead_inbox_accounts(p_org uuid)
RETURNS TABLE (user_id uuid, name text, email text, active boolean, has_access boolean, email_alerts boolean, granted_at timestamptz, granted_by_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT p.id, COALESCE(NULLIF(btrim(p.name), ''), 'Unnamed'), u.email::text, p.status = 'active',
           f.user_id IS NOT NULL, COALESCE(f.email_alerts, false), f.granted_at, g.name
    FROM profiles p
    JOIN auth.users u ON u.id = p.id
    LEFT JOIN feature_access f ON f.user_id = p.id AND f.feature = 'lead_inbox' AND f.org_id = p.org_id
    LEFT JOIN profiles g ON g.id = f.granted_by
    WHERE p.org_id = p_org
      AND (f.user_id IS NOT NULL OR (p.role = 'agent' AND p.app_type = 'insurance' AND p.status = 'active'))
    ORDER BY 2, 1
$$;

CREATE OR REPLACE FUNCTION public.lead_inbox_remove_user(p_org uuid, p_user uuid, p_actor uuid)
RETURNS integer LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_n integer;
BEGIN
    DELETE FROM feature_access WHERE user_id = p_user AND feature = 'lead_inbox' AND org_id = p_org;
    IF NOT FOUND THEN RETURN NULL; END IF;
    UPDATE lead_inbox_settings SET default_assignee = NULL WHERE org_id = p_org AND default_assignee = p_user;
    WITH freed AS (
        UPDATE leads SET assigned_to = NULL, updated_at = now()
        WHERE org_id = p_org AND assigned_to = p_user AND status <> 'converted' RETURNING id
    ), logged AS (
        INSERT INTO lead_events (lead_id, kind, detail, by_user)
        SELECT id, 'assigned', jsonb_build_object('from', p_user, 'to', NULL), p_actor FROM freed
    )
    SELECT count(*) INTO v_n FROM freed;
    RETURN v_n;
END;
$$;

-- ── 7. A lead arrives ────────────────────────────────────────────────────────
-- p_lead: name, mobile, mobile_key, email, lead_source, source_name, external_id,
-- received_at, answers, assigned_to. p_connection is NULL when added by hand.
CREATE OR REPLACE FUNCTION public.lead_ingest(p_org uuid, p_connection uuid, p_lead jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
    v_name     text := NULLIF(btrim(p_lead ->> 'name'), '');
    v_mobile   text := NULLIF(p_lead ->> 'mobile', '');
    v_key      text := NULLIF(p_lead ->> 'mobile_key', '');
    v_email    text := lower(NULLIF(btrim(p_lead ->> 'email'), ''));
    v_ext      text := NULLIF(p_lead ->> 'external_id', '');
    v_answers  jsonb := COALESCE(p_lead -> 'answers', '[]'::jsonb);
    v_at       timestamptz := COALESCE((p_lead ->> 'received_at')::timestamptz, now());
    v_contact  jsonb;
    v_lead     public.leads;
    v_prev     text;
    v_is_new   boolean := false;
    v_assignee uuid;
BEGIN
    v_contact := jsonb_strip_nulls(jsonb_build_object('name', v_name, 'mobile', v_mobile, 'email', v_email));
    -- One at a time per company, so two enquiries from one person can't create two leads.
    PERFORM pg_advisory_xact_lock(hashtextextended('lead_ingest:' || p_org::text, 0));

    -- The same submission sent again (a retry): same details AND same answers, with
    -- the same submission id, or within 10 minutes when the form sends no id. An id
    -- alone never counts: a form that sends a fixed id must not lose real leads.
    IF p_connection IS NOT NULL THEN
        SELECT l.* INTO v_lead FROM lead_enquiries e JOIN leads l ON l.id = e.lead_id
        WHERE e.connection_id = p_connection AND l.org_id = p_org
          AND e.contact = v_contact AND e.answers = v_answers
          AND e.external_id IS NOT DISTINCT FROM v_ext
          AND (v_ext IS NOT NULL OR e.created_at > now() - interval '10 minutes')
        LIMIT 1;
        IF FOUND THEN
            RETURN jsonb_build_object('lead_id', v_lead.id, 'is_new', false, 'duplicate', true, 'status', v_lead.status);
        END IF;
    END IF;

    IF v_key IS NOT NULL THEN
        SELECT * INTO v_lead FROM leads WHERE org_id = p_org AND mobile_key = v_key FOR UPDATE;
    END IF;
    -- Email joins two enquiries only when one of them has no mobile: a couple often
    -- shares an email but not a number.
    IF v_lead.id IS NULL AND v_email IS NOT NULL THEN
        SELECT * INTO v_lead FROM leads
        WHERE org_id = p_org AND lower(email) = v_email AND (mobile_key IS NULL OR v_key IS NULL)
        ORDER BY last_enquiry_at DESC LIMIT 1 FOR UPDATE;
    END IF;

    IF v_lead.id IS NULL THEN
        v_is_new := true;
        SELECT f.user_id INTO v_assignee FROM feature_access f
        WHERE f.org_id = p_org AND f.feature = 'lead_inbox'
          AND f.user_id = COALESCE((p_lead ->> 'assigned_to')::uuid,
                                   (SELECT default_assignee FROM lead_inbox_settings WHERE org_id = p_org));
        INSERT INTO leads (org_id, name, mobile, mobile_key, email, lead_source, assigned_to, first_enquiry_at, last_enquiry_at, enquiry_count)
        VALUES (p_org, v_name, v_mobile, v_key, v_email, p_lead ->> 'lead_source', v_assignee, v_at, v_at, 1)
        RETURNING * INTO v_lead;
    ELSE
        v_prev := v_lead.status;
        UPDATE leads SET
            name = COALESCE(name, v_name),
            mobile = CASE WHEN mobile_key IS NULL THEN v_mobile ELSE mobile END,
            mobile_key = COALESCE(mobile_key, v_key),
            email = COALESCE(email, v_email),
            -- Asking again means "call me now": back to New. Junk and converted stay.
            status = CASE WHEN status IN ('contacted', 'follow_up', 'not_interested') THEN 'new' ELSE status END,
            follow_up_date = NULL,
            unread = (status <> 'junk'),
            enquiry_count = enquiry_count + 1,
            first_enquiry_at = LEAST(first_enquiry_at, v_at),
            last_enquiry_at = GREATEST(last_enquiry_at, v_at),
            updated_at = now()
        WHERE id = v_lead.id RETURNING * INTO v_lead;
        IF v_prev IS DISTINCT FROM v_lead.status THEN
            INSERT INTO lead_events (lead_id, kind, detail) VALUES (v_lead.id, 'returned', jsonb_build_object('from', v_prev));
        END IF;
    END IF;

    INSERT INTO lead_enquiries (lead_id, connection_id, source_name, external_id, contact, answers, received_at)
    VALUES (v_lead.id, p_connection, COALESCE(NULLIF(p_lead ->> 'source_name', ''), 'Added by hand'), v_ext, v_contact, v_answers, v_at);
    IF p_connection IS NOT NULL THEN
        UPDATE lead_connections SET received_count = received_count + 1, last_received_at = now() WHERE id = p_connection;
    END IF;

    RETURN jsonb_build_object('lead_id', v_lead.id, 'is_new', v_is_new, 'duplicate', false, 'status', v_lead.status);
END;
$$;

-- ── 8. The inbox list ────────────────────────────────────────────────────────
-- Tabs: new (+ a converted client who enquired again, until it is opened),
-- contacted, follow_up (soonest first), converted, closed, all.
CREATE OR REPLACE FUNCTION public.lead_list(
    p_org uuid, p_tab text DEFAULT 'new', p_search text DEFAULT NULL, p_assigned text DEFAULT NULL,
    p_limit int DEFAULT 25, p_cursor_key numeric DEFAULT NULL, p_cursor_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
WITH hits AS (
    SELECT l.*, CASE WHEN p_tab = 'follow_up' THEN ('2000-01-01'::date - l.follow_up_date)::numeric
                     ELSE extract(epoch FROM l.last_enquiry_at)::numeric END AS k
    FROM leads l
    WHERE l.org_id = p_org
      AND CASE p_tab
            WHEN 'new'    THEN l.status = 'new' OR (l.status = 'converted' AND l.unread)
            WHEN 'closed' THEN l.status IN ('not_interested', 'junk')
            WHEN 'all'    THEN true
            ELSE l.status = p_tab END
      AND (p_assigned IS NULL OR (p_assigned = 'none' AND l.assigned_to IS NULL) OR l.assigned_to::text = p_assigned)
      AND (p_search IS NULL
           OR strpos(lower(COALESCE(l.name, '')), lower(p_search)) > 0
           OR strpos(lower(COALESCE(l.email, '')), lower(p_search)) > 0
           OR (length(regexp_replace(p_search, '\D', '', 'g')) >= 3
               AND strpos(COALESCE(l.mobile_key, ''), regexp_replace(p_search, '\D', '', 'g')) > 0))
),
page AS (
    SELECT * FROM hits
    WHERE p_cursor_key IS NULL OR (k, id) < (p_cursor_key, p_cursor_id)
    ORDER BY k DESC, id DESC LIMIT p_limit
)
SELECT jsonb_build_object(
    'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'mobile', p.mobile, 'email', p.email, 'status', p.status,
        'follow_up_date', p.follow_up_date, 'assigned_to', p.assigned_to, 'unread', p.unread,
        'enquiry_count', p.enquiry_count, 'last_enquiry_at', p.last_enquiry_at, 'case_id', p.case_id,
        'source_name', (SELECT e.source_name FROM lead_enquiries e WHERE e.lead_id = p.id ORDER BY e.received_at DESC, e.created_at DESC LIMIT 1),
        'is_client', length(COALESCE(p.mobile_key, '')) >= 8 AND (
            EXISTS (SELECT 1 FROM cases c JOIN profiles o ON o.id = c.created_by
                    WHERE "right"(regexp_replace(COALESCE(c.client_mobile, ''), '\D', '', 'g'), 8) = "right"(p.mobile_key, 8)
                      AND o.org_id = p_org
                      AND NOT EXISTS (SELECT 1 FROM lead_cases lc WHERE lc.case_id = c.id AND lc.lead_id = p.id))
            OR EXISTS (SELECT 1 FROM property_cases c JOIN profiles o ON o.id = c.agent_id
                    WHERE "right"(regexp_replace(COALESCE(c.client_mobile, ''), '\D', '', 'g'), 8) = "right"(p.mobile_key, 8)
                      AND o.org_id = p_org))
    ) ORDER BY p.k DESC, p.id DESC) FROM page p), '[]'::jsonb),
    'next_cursor', (SELECT CASE WHEN count(*) = p_limit THEN (array_agg(k::text || '|' || id::text ORDER BY k, id))[1] END FROM page),
    'total', CASE WHEN p_cursor_key IS NULL THEN (SELECT count(*) FROM hits) END
)
$$;

CREATE OR REPLACE FUNCTION public.lead_counts(p_org uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT jsonb_build_object(
        'new',       count(*) FILTER (WHERE status = 'new' OR (status = 'converted' AND unread)),
        'contacted', count(*) FILTER (WHERE status = 'contacted'),
        'follow_up', count(*) FILTER (WHERE status = 'follow_up'),
        'due',       count(*) FILTER (WHERE status = 'follow_up' AND follow_up_date <= (now() AT TIME ZONE 'Asia/Singapore')::date),
        'converted', count(*) FILTER (WHERE status = 'converted'),
        'closed',    count(*) FILTER (WHERE status IN ('not_interested', 'junk')),
        'all',       count(*))
    FROM leads WHERE org_id = p_org
$$;

-- Cases (any plan, any agent) with this lead's mobile, except the lead's own.
CREATE OR REPLACE FUNCTION public.lead_client_matches(p_org uuid, p_lead uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
WITH l AS (
    SELECT id, "right"(mobile_key, 8) AS k FROM leads WHERE id = p_lead AND org_id = p_org AND length(COALESCE(mobile_key, '')) >= 8
),
m AS (
    SELECT c.client_name, o.name AS agent, 'premium' AS plan, c.stage AS status, c.created_at, c.created_by AS owner, c.id
    FROM l JOIN cases c ON "right"(regexp_replace(COALESCE(c.client_mobile, ''), '\D', '', 'g'), 8) = l.k
    JOIN profiles o ON o.id = c.created_by AND o.org_id = p_org
    WHERE NOT EXISTS (SELECT 1 FROM lead_cases lc WHERE lc.case_id = c.id AND lc.lead_id = l.id)
    UNION ALL
    SELECT c.client_name, o.name, 'property', c.status::text, c.created_at, c.agent_id, c.id
    FROM l JOIN property_cases c ON "right"(regexp_replace(COALESCE(c.client_mobile, ''), '\D', '', 'g'), 8) = l.k
    JOIN profiles o ON o.id = c.agent_id AND o.org_id = p_org
)
SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC), '[]'::jsonb) FROM (SELECT * FROM m ORDER BY created_at DESC LIMIT 10) x
$$;

-- ── 9. Working a lead ────────────────────────────────────────────────────────
-- p_changes may hold: status (+ follow_up_date), assigned_to, name, mobile +
-- mobile_key, email. Validated by the API; every change is logged here.
CREATE OR REPLACE FUNCTION public.lead_update(p_org uuid, p_lead uuid, p_actor uuid, p_changes jsonb, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
    v_old public.leads;
    v_new public.leads;
    v_fields text[];
BEGIN
    SELECT * INTO v_old FROM leads WHERE id = p_lead AND org_id = p_org FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Lead not found.' USING ERRCODE = 'P0002'; END IF;
    IF p_changes ? 'status' AND v_old.case_id IS NOT NULL THEN
        RAISE EXCEPTION 'This lead is already a case. Update the case instead.' USING ERRCODE = 'P0001';
    END IF;
    IF p_changes ->> 'assigned_to' IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM feature_access WHERE user_id = (p_changes ->> 'assigned_to')::uuid AND feature = 'lead_inbox' AND org_id = p_org) THEN
        RAISE EXCEPTION 'That person doesn''t have access to leads.' USING ERRCODE = 'P0001';
    END IF;

    UPDATE leads SET
        status         = CASE WHEN p_changes ? 'status' THEN p_changes ->> 'status' ELSE status END,
        follow_up_date = CASE WHEN p_changes ? 'status' THEN
                                CASE WHEN p_changes ->> 'status' = 'follow_up' THEN (p_changes ->> 'follow_up_date')::date END
                              ELSE follow_up_date END,
        assigned_to    = CASE WHEN p_changes ? 'assigned_to' THEN (p_changes ->> 'assigned_to')::uuid ELSE assigned_to END,
        name           = CASE WHEN p_changes ? 'name' THEN p_changes ->> 'name' ELSE name END,
        mobile         = CASE WHEN p_changes ? 'mobile' THEN p_changes ->> 'mobile' ELSE mobile END,
        mobile_key     = CASE WHEN p_changes ? 'mobile' THEN p_changes ->> 'mobile_key' ELSE mobile_key END,
        email          = CASE WHEN p_changes ? 'email' THEN lower(p_changes ->> 'email') ELSE email END,
        unread = false, updated_at = now()
    WHERE id = p_lead RETURNING * INTO v_new;

    IF v_new.status IS DISTINCT FROM v_old.status OR v_new.follow_up_date IS DISTINCT FROM v_old.follow_up_date THEN
        INSERT INTO lead_events (lead_id, kind, detail, by_user) VALUES (p_lead, 'status',
            jsonb_build_object('from', v_old.status, 'to', v_new.status, 'follow_up_date', v_new.follow_up_date), p_actor);
    END IF;
    IF v_new.assigned_to IS DISTINCT FROM v_old.assigned_to THEN
        INSERT INTO lead_events (lead_id, kind, detail, by_user) VALUES (p_lead, 'assigned',
            jsonb_build_object('from', v_old.assigned_to, 'to', v_new.assigned_to), p_actor);
    END IF;
    v_fields := array_remove(ARRAY[
        CASE WHEN v_new.name IS DISTINCT FROM v_old.name THEN 'name' END,
        CASE WHEN v_new.mobile IS DISTINCT FROM v_old.mobile THEN 'mobile' END,
        CASE WHEN v_new.email IS DISTINCT FROM v_old.email THEN 'email' END], NULL);
    IF cardinality(v_fields) > 0 THEN
        INSERT INTO lead_events (lead_id, kind, detail, by_user) VALUES (p_lead, 'details', jsonb_build_object('fields', v_fields), p_actor);
    END IF;
    IF NULLIF(btrim(p_note), '') IS NOT NULL THEN
        INSERT INTO lead_events (lead_id, kind, detail, by_user) VALUES (p_lead, 'note', jsonb_build_object('text', btrim(p_note)), p_actor);
    END IF;
END;
$$;

-- Lead → case, in one step. p_row is intakeToCaseRow() (lib/insurance/caseIntake.ts);
-- the columns below must match it (pinned by lib/leads/__tests__/leadSql.test.ts).
CREATE OR REPLACE FUNCTION public.lead_convert(p_org uuid, p_lead uuid, p_actor uuid, p_row jsonb)
RETURNS uuid LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
    v_lead public.leads;
    v_case uuid;
BEGIN
    SELECT * INTO v_lead FROM leads WHERE id = p_lead AND org_id = p_org FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Lead not found.' USING ERRCODE = 'P0002'; END IF;
    IF v_lead.case_id IS NOT NULL THEN
        RAISE EXCEPTION 'This lead is already a case.' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM feature_access f JOIN profiles p ON p.id = f.user_id
                   WHERE f.user_id = (p_row ->> 'created_by')::uuid AND f.feature = 'lead_inbox' AND f.org_id = p_org AND p.status = 'active') THEN
        RAISE EXCEPTION 'The person this lead is assigned to no longer has access. Assign it again first.' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO cases (
        created_by, case_type, stage, client_name, client_mobile, client_email, existing_loan_amount, loan_size,
        current_bank, subsidy_provided, property_address, property_type, property_price, lock_in_end_date,
        follow_up_date, clawback_end_date, remarks, lead_source, lead_source_other, workflow_data, agent_share)
    SELECT r.created_by, r.case_type, r.stage, r.client_name, r.client_mobile, r.client_email, r.existing_loan_amount, r.loan_size,
        r.current_bank, r.subsidy_provided, r.property_address, r.property_type, r.property_price, r.lock_in_end_date,
        r.follow_up_date, r.clawback_end_date, r.remarks, r.lead_source, r.lead_source_other, COALESCE(r.workflow_data, '{}'::jsonb),
        COALESCE((SELECT agent_share FROM lead_inbox_settings WHERE org_id = p_org), 0)
    FROM jsonb_populate_record(NULL::public.cases, p_row) r
    RETURNING id INTO v_case;

    INSERT INTO lead_cases (case_id, lead_id) VALUES (v_case, p_lead);
    UPDATE leads SET status = 'converted', case_id = v_case, converted_at = now(), follow_up_date = NULL, unread = false,
        assigned_to = (p_row ->> 'created_by')::uuid, updated_at = now()
    WHERE id = p_lead;
    INSERT INTO lead_events (lead_id, kind, detail, by_user)
    VALUES (p_lead, 'converted', jsonb_build_object('case_id', v_case, 'to', p_row ->> 'created_by'), p_actor);
    RETURN v_case;
END;
$$;

-- ── 10. Server only ──────────────────────────────────────────────────────────
DO $$
DECLARE f text;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'cases_stamp_lead_share()', 'cases_link_lead_revisit()', 'lead_inbox_accounts(uuid)', 'lead_inbox_remove_user(uuid, uuid, uuid)',
        'lead_ingest(uuid, uuid, jsonb)', 'lead_list(uuid, text, text, text, int, numeric, uuid)', 'lead_counts(uuid)',
        'lead_client_matches(uuid, uuid)', 'lead_update(uuid, uuid, uuid, jsonb, text)', 'lead_convert(uuid, uuid, uuid, jsonb)'
    ] LOOP
        EXECUTE 'REVOKE ALL ON FUNCTION public.' || f || ' FROM PUBLIC, anon, authenticated';
        EXECUTE 'GRANT EXECUTE ON FUNCTION public.' || f || ' TO service_role';
    END LOOP;
END $$;
