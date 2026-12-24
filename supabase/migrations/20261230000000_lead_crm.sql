-- Leads as a CRM list (agreed 2026-12-24): TLC's own statuses, filters (source,
-- person, date), and changing many leads at once.
--
-- CHANGES EXISTING DATA: every lead's status is converted to the new list. Leads that
-- came from an uploaded sheet get the exact status their sheet had (it was kept with
-- the enquiry), unless somebody has changed the lead in HUB since. Nothing is deleted.
--
-- Statuses and their labels / groups: lib/leads/leads.ts (pinned by leadSql.test.ts).
-- A follow-up date is now separate from the status: any OPEN lead can have one.

-- ── 1. Statuses ──────────────────────────────────────────────────────────────
ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_check;
ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_status_check;

UPDATE public.leads SET status = CASE status WHEN 'follow_up' THEN 'contacted' WHEN 'not_interested' THEN 'lost_not_interested' ELSE 'fake' END
WHERE status IN ('follow_up', 'not_interested', 'junk');

WITH sheet AS (
    SELECT DISTINCT ON (e.lead_id) e.lead_id, m.code
    FROM public.lead_enquiries e
    CROSS JOIN LATERAL jsonb_array_elements(e.answers) a
    JOIN (VALUES
        ('new', 'new'), ('assigned', 'assigned'), ('contacted', 'contacted'), ('referred', 'referred'), ('closed won', 'closed_won'),
        ('closed lost reprice', 'lost_reprice'), ('closed lost not interested', 'lost_not_interested'),
        ('closed lost not eligible', 'lost_not_eligible'), ('closed lost competitor', 'lost_competitor'),
        ('closed lost compeitor', 'lost_competitor'), ('closed lost uncontactable', 'lost_uncontactable'),
        ('fake', 'fake'), ('not qualified', 'not_qualified'), ('did not send enquiry', 'did_not_enquire'), ('duplicate', 'duplicate')
    ) AS m(word, code) ON m.word = btrim(regexp_replace(lower(a ->> 'value'), '[^a-z]+', ' ', 'g'))
    WHERE e.upload_id IS NOT NULL AND lower(a ->> 'label') IN ('status', 'lead status')
    ORDER BY e.lead_id, e.received_at DESC, e.created_at DESC
)
UPDATE public.leads l SET status = sheet.code, unread = l.unread AND sheet.code = 'new'
FROM sheet
WHERE sheet.lead_id = l.id AND l.upload_id IS NOT NULL AND l.case_id IS NULL AND l.status <> sheet.code AND l.status <> 'converted'
  AND NOT EXISTS (SELECT 1 FROM public.lead_events v WHERE v.lead_id = l.id AND v.kind IN ('status', 'returned'));

ALTER TABLE public.leads ADD CONSTRAINT leads_status_check CHECK (status IN (
    'new', 'assigned', 'contacted', 'referred', 'converted', 'closed_won',
    'lost_reprice', 'lost_not_interested', 'lost_not_eligible', 'lost_competitor', 'lost_uncontactable',
    'fake', 'not_qualified', 'did_not_enquire', 'duplicate'));
ALTER TABLE public.lead_events DROP CONSTRAINT IF EXISTS lead_events_kind_check;
ALTER TABLE public.lead_events ADD CONSTRAINT lead_events_kind_check
    CHECK (kind IN ('note', 'status', 'assigned', 'details', 'returned', 'converted', 'follow_up'));
CREATE INDEX IF NOT EXISTS lead_enquiries_source_idx ON public.lead_enquiries (lower(source_name), lead_id);

-- Still being worked: may have a follow-up date.
CREATE OR REPLACE FUNCTION public.lead_is_open(p_status text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
    SELECT p_status IN ('new', 'assigned', 'contacted', 'referred')
$$;

-- ── 2. Filters, the same for the list and its counts ─────────────────────────
-- { statuses: [..], sources: [lower case names], assigned: user id | 'none',
--   from: time, search: text, follow_up: true }. A missing key filters nothing.
-- A converted client who enquired again shows under New until it is opened.
CREATE OR REPLACE FUNCTION public.lead_matches(l public.leads, f jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT (NOT f ? 'statuses' OR f -> 'statuses' ? l.status OR (l.status = 'converted' AND l.unread AND f -> 'statuses' ? 'new'))
       AND (NOT f ? 'follow_up' OR l.follow_up_date IS NOT NULL)
       AND (NOT f ? 'assigned' OR (f ->> 'assigned' = 'none' AND l.assigned_to IS NULL) OR l.assigned_to::text = f ->> 'assigned')
       AND (NOT f ? 'from' OR l.last_enquiry_at >= (f ->> 'from')::timestamptz)
       AND (NOT f ? 'sources' OR EXISTS (SELECT 1 FROM lead_enquiries e WHERE e.lead_id = l.id AND f -> 'sources' ? lower(e.source_name)))
       AND (NOT f ? 'search'
            OR strpos(lower(COALESCE(l.name, '')), lower(f ->> 'search')) > 0
            OR strpos(lower(COALESCE(l.email, '')), lower(f ->> 'search')) > 0
            OR (length(regexp_replace(f ->> 'search', '\D', '', 'g')) >= 3
                AND strpos(COALESCE(l.mobile_key, ''), regexp_replace(f ->> 'search', '\D', '', 'g')) > 0))
$$;

-- Counts per status (ignoring the status filter) and per source (ignoring the source
-- filter), so every tab and every source shows what choosing it would give.
DROP FUNCTION IF EXISTS public.lead_counts(uuid);
CREATE OR REPLACE FUNCTION public.lead_counts(p_org uuid, p_filter jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
WITH base AS (
    SELECT l.* FROM leads l WHERE l.org_id = p_org AND lead_matches(l, p_filter - 'statuses' - 'follow_up')
)
SELECT jsonb_build_object(
    'status', COALESCE((SELECT jsonb_object_agg(status, n) FROM (SELECT status, count(*) AS n FROM base GROUP BY status) s), '{}'::jsonb),
    'returning', (SELECT count(*) FROM base WHERE status = 'converted' AND unread),
    'follow_up', (SELECT count(*) FROM base WHERE follow_up_date IS NOT NULL),
    'due',       (SELECT count(*) FROM base WHERE follow_up_date <= (now() AT TIME ZONE 'Asia/Singapore')::date),
    'all',       (SELECT count(*) FROM base))
$$;

CREATE OR REPLACE FUNCTION public.lead_source_counts(p_org uuid, p_filter jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
WITH hits AS (SELECT l.id FROM leads l WHERE l.org_id = p_org AND lead_matches(l, p_filter - 'sources')),
s AS (
    SELECT min(e.source_name) AS name, count(DISTINCT h.id) AS n
    FROM lead_enquiries e JOIN leads l ON l.id = e.lead_id AND l.org_id = p_org
    LEFT JOIN hits h ON h.id = l.id
    GROUP BY lower(e.source_name)
)
SELECT COALESCE(jsonb_agg(jsonb_build_object('name', name, 'count', n) ORDER BY n DESC, name), '[]'::jsonb) FROM s
$$;

-- ── 3. The list ──────────────────────────────────────────────────────────────
-- p_sort: recent | oldest | follow_up (soonest first, undated last).
DROP FUNCTION IF EXISTS public.lead_list(uuid, text, text, text, int, numeric, uuid);
CREATE OR REPLACE FUNCTION public.lead_list(
    p_org uuid, p_filter jsonb DEFAULT '{}'::jsonb, p_sort text DEFAULT 'recent',
    p_limit int DEFAULT 50, p_cursor_key numeric DEFAULT NULL, p_cursor_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
WITH hits AS (
    SELECT l.*, CASE p_sort
        WHEN 'follow_up' THEN COALESCE('2000-01-01'::date - l.follow_up_date, -1000000)::numeric
        WHEN 'oldest'    THEN -extract(epoch FROM l.last_enquiry_at)::numeric
        ELSE extract(epoch FROM l.last_enquiry_at)::numeric END AS k
    FROM leads l WHERE l.org_id = p_org AND lead_matches(l, p_filter)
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
        'case_stage', (SELECT c.stage FROM cases c WHERE c.id = p.case_id),
        'source_name', e.source_name, 'answers', COALESCE(e.answers, '[]'::jsonb),
        'is_client', length(COALESCE(p.mobile_key, '')) >= 8 AND (
            EXISTS (SELECT 1 FROM cases c JOIN profiles o ON o.id = c.created_by
                    WHERE "right"(regexp_replace(COALESCE(c.client_mobile, ''), '\D', '', 'g'), 8) = "right"(p.mobile_key, 8)
                      AND o.org_id = p_org
                      AND NOT EXISTS (SELECT 1 FROM lead_cases lc WHERE lc.case_id = c.id AND lc.lead_id = p.id))
            OR EXISTS (SELECT 1 FROM property_cases c JOIN profiles o ON o.id = c.agent_id
                    WHERE "right"(regexp_replace(COALESCE(c.client_mobile, ''), '\D', '', 'g'), 8) = "right"(p.mobile_key, 8)
                      AND o.org_id = p_org))
    ) ORDER BY p.k DESC, p.id DESC)
        FROM page p
        LEFT JOIN LATERAL (SELECT q.source_name, q.answers FROM lead_enquiries q WHERE q.lead_id = p.id
                           ORDER BY q.received_at DESC, q.created_at DESC LIMIT 1) e ON true), '[]'::jsonb),
    'next_cursor', (SELECT CASE WHEN count(*) = p_limit THEN (array_agg(k::text || '|' || id::text ORDER BY k, id))[1] END FROM page),
    'total', CASE WHEN p_cursor_key IS NULL THEN (SELECT count(*) FROM hits) END
)
$$;

-- ── 4. Working a lead, or many ───────────────────────────────────────────────
-- p_changes may hold: status, follow_up_date (null clears it), assigned_to, name,
-- mobile + mobile_key, email. Validated by the API; every change is logged here.
CREATE OR REPLACE FUNCTION public.lead_update(p_org uuid, p_lead uuid, p_actor uuid, p_changes jsonb, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
    v_old public.leads;
    v_new public.leads;
    v_fields text[];
    v_status text;
BEGIN
    SELECT * INTO v_old FROM leads WHERE id = p_lead AND org_id = p_org FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Lead not found.' USING ERRCODE = 'P0002'; END IF;
    IF (p_changes ? 'status' OR p_changes ? 'follow_up_date') AND v_old.case_id IS NOT NULL THEN
        RAISE EXCEPTION 'This lead is already a case. Update the case instead.' USING ERRCODE = 'P0001';
    END IF;
    IF p_changes ->> 'assigned_to' IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM feature_access WHERE user_id = (p_changes ->> 'assigned_to')::uuid AND feature = 'lead_inbox' AND org_id = p_org) THEN
        RAISE EXCEPTION 'That person doesn''t have access to leads.' USING ERRCODE = 'P0001';
    END IF;

    -- Giving a New lead to somebody makes it Assigned.
    v_status := CASE WHEN p_changes ? 'status' THEN p_changes ->> 'status'
                     WHEN v_old.status = 'new' AND p_changes ->> 'assigned_to' IS NOT NULL THEN 'assigned'
                     ELSE v_old.status END;
    IF v_status = 'converted' AND v_old.status <> 'converted' THEN
        RAISE EXCEPTION 'Use "Convert to case" for this.' USING ERRCODE = 'P0001';
    END IF;
    IF p_changes ->> 'follow_up_date' IS NOT NULL AND NOT lead_is_open(v_status) THEN
        RAISE EXCEPTION 'This lead is closed. Change its status first.' USING ERRCODE = 'P0001';
    END IF;

    UPDATE leads SET
        status         = v_status,
        -- Closing a lead ends its follow-up.
        follow_up_date = CASE WHEN NOT lead_is_open(v_status) THEN NULL
                              WHEN p_changes ? 'follow_up_date' THEN (p_changes ->> 'follow_up_date')::date
                              ELSE follow_up_date END,
        assigned_to    = CASE WHEN p_changes ? 'assigned_to' THEN (p_changes ->> 'assigned_to')::uuid ELSE assigned_to END,
        name           = CASE WHEN p_changes ? 'name' THEN p_changes ->> 'name' ELSE name END,
        mobile         = CASE WHEN p_changes ? 'mobile' THEN p_changes ->> 'mobile' ELSE mobile END,
        mobile_key     = CASE WHEN p_changes ? 'mobile' THEN p_changes ->> 'mobile_key' ELSE mobile_key END,
        email          = CASE WHEN p_changes ? 'email' THEN lower(p_changes ->> 'email') ELSE email END,
        unread = false, updated_at = now()
    WHERE id = p_lead RETURNING * INTO v_new;

    IF v_new.status IS DISTINCT FROM v_old.status THEN
        INSERT INTO lead_events (lead_id, kind, detail, by_user) VALUES (p_lead, 'status',
            jsonb_build_object('from', v_old.status, 'to', v_new.status), p_actor);
    END IF;
    IF v_new.follow_up_date IS DISTINCT FROM v_old.follow_up_date AND lead_is_open(v_new.status) THEN
        INSERT INTO lead_events (lead_id, kind, detail, by_user) VALUES (p_lead, 'follow_up',
            jsonb_build_object('from', v_old.follow_up_date, 'to', v_new.follow_up_date), p_actor);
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

-- The same change on many leads. Ones that are already a case are left alone.
CREATE OR REPLACE FUNCTION public.lead_bulk_update(p_org uuid, p_leads uuid[], p_actor uuid, p_changes jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_id uuid; n int := 0;
BEGIN
    FOR v_id IN SELECT id FROM leads WHERE org_id = p_org AND id = ANY (p_leads) AND case_id IS NULL ORDER BY id LOOP
        PERFORM lead_update(p_org, v_id, p_actor, p_changes, NULL);
        n := n + 1;
    END LOOP;
    RETURN jsonb_build_object('done', n, 'skipped', cardinality(p_leads) - n);
END;
$$;

-- ── 5. Arriving leads: same functions as before, with the new statuses ───────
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
            -- Asking again means "call me now": back to New, whatever it was. Only a
            -- fake one and one that is already a case stay as they are.
            status = CASE WHEN status IN ('converted', 'fake') THEN status ELSE 'new' END,
            follow_up_date = NULL,
            unread = (status <> 'fake'),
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

CREATE OR REPLACE FUNCTION public.lead_import(p_org uuid, p_upload uuid, p_rows jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
    v_up      public.lead_uploads;
    r         jsonb;
    v_name    text; v_mobile text; v_key text; v_email text; v_status text; v_prec text;
    v_at      timestamptz;
    v_contact jsonb; v_answers jsonb;
    v_lead    public.leads;
    n_added   int := 0; n_merged int := 0; n_skipped int := 0;
BEGIN
    SELECT * INTO v_up FROM lead_uploads WHERE id = p_upload AND org_id = p_org FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Upload not found.' USING ERRCODE = 'P0002'; END IF;
    IF v_up.undone_at IS NOT NULL THEN RAISE EXCEPTION 'This upload was undone.' USING ERRCODE = 'P0001'; END IF;
    -- The webhook's own lock, so a live enquiry can't create the same lead meanwhile.
    PERFORM pg_advisory_xact_lock(hashtextextended('lead_ingest:' || p_org::text, 0));

    FOR r IN SELECT value FROM jsonb_array_elements(p_rows) WITH ORDINALITY ORDER BY ordinality LOOP
        v_name := NULLIF(btrim(r ->> 'name'), ''); v_mobile := NULLIF(r ->> 'mobile', ''); v_key := NULLIF(r ->> 'mobile_key', '');
        v_email := lower(NULLIF(btrim(r ->> 'email'), '')); v_status := r ->> 'status'; v_prec := r ->> 'precision';
        v_at := (r ->> 'received_at')::timestamptz; v_answers := COALESCE(r -> 'answers', '[]'::jsonb);
        v_contact := jsonb_strip_nulls(jsonb_build_object('name', v_name, 'mobile', v_mobile, 'email', v_email));
        CONTINUE WHEN v_key IS NULL AND v_email IS NULL;
        IF v_status IS NULL OR v_status = 'converted' THEN RAISE EXCEPTION 'Unknown status %', v_status; END IF;

        -- Already here? The same person from the same source, and either the same row
        -- as before, or the same enquiry that also came in through the webhook.
        IF EXISTS (
            SELECT 1 FROM leads l JOIN lead_enquiries e ON e.lead_id = l.id
            WHERE l.org_id = p_org AND (l.mobile_key = v_key OR lower(l.email) = v_email)
              AND lower(e.source_name) = lower(v_up.source_name)
              AND CASE WHEN e.upload_id IS NOT NULL THEN
                      e.contact = v_contact AND CASE v_prec
                          WHEN 'time' THEN e.received_at = v_at
                          WHEN 'day'  THEN e.received_at = v_at AND e.answers = v_answers
                          ELSE e.answers = v_answers END
                  -- However each side typed the number; the email only when one gave no number.
                  ELSE CASE WHEN e.contact ? 'mobile' AND v_mobile IS NOT NULL
                            THEN "right"(regexp_replace(e.contact ->> 'mobile', '\D', '', 'g'), 8) = "right"(v_key, 8)
                            ELSE lower(e.contact ->> 'email') = v_email END AND CASE v_prec
                          WHEN 'time' THEN abs(extract(epoch FROM e.received_at - v_at)) <= 600
                          WHEN 'day'  THEN (e.received_at AT TIME ZONE 'Asia/Singapore')::date = (v_at AT TIME ZONE 'Asia/Singapore')::date
                          ELSE false END
                  END
        ) THEN
            n_skipped := n_skipped + 1;
            CONTINUE;
        END IF;

        v_lead := NULL;
        IF v_key IS NOT NULL THEN
            SELECT * INTO v_lead FROM leads WHERE org_id = p_org AND mobile_key = v_key FOR UPDATE;
        END IF;
        IF v_lead.id IS NULL AND v_email IS NOT NULL THEN
            SELECT * INTO v_lead FROM leads
            WHERE org_id = p_org AND lower(email) = v_email AND (mobile_key IS NULL OR v_key IS NULL)
            ORDER BY last_enquiry_at DESC LIMIT 1 FOR UPDATE;
        END IF;

        IF v_lead.id IS NULL THEN
            INSERT INTO leads (org_id, name, mobile, mobile_key, email, status, lead_source, assigned_to, unread,
                               first_enquiry_at, last_enquiry_at, enquiry_count, upload_id)
            VALUES (p_org, v_name, v_mobile, v_key, v_email, v_status, v_up.lead_source,
                    (SELECT user_id FROM feature_access WHERE user_id = v_up.assigned_to AND feature = 'lead_inbox' AND org_id = p_org),
                    v_status = 'new', v_at, v_at, 1, p_upload)
            RETURNING * INTO v_lead;
            n_added := n_added + 1;
        ELSE
            UPDATE leads SET
                name = COALESCE(name, v_name),
                mobile = CASE WHEN mobile_key IS NULL THEN v_mobile ELSE mobile END,
                mobile_key = COALESCE(mobile_key, v_key),
                email = COALESCE(email, v_email),
                enquiry_count = enquiry_count + 1,
                first_enquiry_at = LEAST(first_enquiry_at, v_at),
                last_enquiry_at = GREATEST(last_enquiry_at, v_at),
                updated_at = now()
            WHERE id = v_lead.id;
            n_merged := n_merged + 1;
        END IF;
        INSERT INTO lead_enquiries (lead_id, connection_id, source_name, contact, answers, received_at, upload_id)
        VALUES (v_lead.id, v_up.connection_id, v_up.source_name, v_contact, v_answers, v_at, p_upload);
    END LOOP;

    UPDATE lead_uploads SET added = added + n_added, merged = merged + n_merged, skipped = skipped + n_skipped WHERE id = p_upload;
    RETURN jsonb_build_object('added', n_added, 'merged', n_merged, 'skipped', n_skipped);
END;
$$;

DO $$
DECLARE f text;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'lead_is_open(text)', 'lead_matches(public.leads, jsonb)', 'lead_counts(uuid, jsonb)', 'lead_source_counts(uuid, jsonb)',
        'lead_list(uuid, jsonb, text, int, numeric, uuid)', 'lead_update(uuid, uuid, uuid, jsonb, text)',
        'lead_bulk_update(uuid, uuid[], uuid, jsonb)', 'lead_ingest(uuid, uuid, jsonb)', 'lead_import(uuid, uuid, jsonb)'
    ] LOOP
        EXECUTE 'REVOKE ALL ON FUNCTION public.' || f || ' FROM PUBLIC, anon, authenticated';
        EXECUTE 'GRANT EXECUTE ON FUNCTION public.' || f || ' TO service_role';
    END LOOP;
END $$;
