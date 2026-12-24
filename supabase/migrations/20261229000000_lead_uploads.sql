-- Lead Inbox: upload old lead sheets (agreed 2026-12-24).
--
-- One upload = one sheet from one source. Its rows become ordinary leads and
-- enquiries, with these differences from the webhook (lead_ingest):
--   * the enquiry keeps its own old date, and nobody is emailed;
--   * a lead HUB already has only gains the enquiry: its status, date and person
--     are never touched;
--   * uploading the same rows again adds nothing;
--   * a whole upload can be undone, except leads somebody has worked on since.
--
-- Server-only, like the other lead tables. Changes no existing data.

CREATE TABLE IF NOT EXISTS public.lead_uploads (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id        uuid NOT NULL REFERENCES public.organisations (id) ON DELETE CASCADE,
    connection_id uuid REFERENCES public.lead_connections (id) ON DELETE SET NULL,
    source_name   text NOT NULL CHECK (btrim(source_name) <> ''),
    lead_source   text NOT NULL,
    file_name     text NOT NULL,
    assigned_to   uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
    -- New leads / enquiries added to a lead HUB had / rows HUB already had.
    added         integer NOT NULL DEFAULT 0,
    merged        integer NOT NULL DEFAULT 0,
    skipped       integer NOT NULL DEFAULT 0,
    uploaded_by   uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    undone_at     timestamptz,
    undone_by     uuid REFERENCES public.profiles (id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS lead_uploads_org_idx ON public.lead_uploads (org_id, created_at DESC);
ALTER TABLE public.lead_uploads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lead_uploads FROM anon, authenticated;

-- Which upload created the lead / brought the enquiry. NULL = webhook or by hand.
ALTER TABLE public.leads          ADD COLUMN IF NOT EXISTS upload_id uuid REFERENCES public.lead_uploads (id) ON DELETE SET NULL;
ALTER TABLE public.lead_enquiries ADD COLUMN IF NOT EXISTS upload_id uuid REFERENCES public.lead_uploads (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS leads_upload_idx ON public.leads (upload_id) WHERE upload_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS lead_enquiries_upload_idx ON public.lead_enquiries (upload_id) WHERE upload_id IS NOT NULL;

-- How many of these people HUB already has as leads. p_people: [{ k: mobile key, e: email }].
-- Same matching rule as lead_ingest.
CREATE OR REPLACE FUNCTION public.lead_known(p_org uuid, p_people jsonb)
RETURNS integer LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT count(*)::int FROM jsonb_to_recordset(p_people) AS x(k text, e text)
    WHERE EXISTS (SELECT 1 FROM leads l WHERE l.org_id = p_org AND l.mobile_key = x.k)
       OR EXISTS (SELECT 1 FROM leads l WHERE l.org_id = p_org AND lower(l.email) = lower(x.e) AND (l.mobile_key IS NULL OR x.k IS NULL))
$$;

-- Saves some rows of an upload. p_rows, NEWEST FIRST, so a person's latest row gives
-- their name and status: [{ name, mobile, mobile_key, email, status, received_at,
-- precision: 'time' | 'day' | 'none', answers }]. Safe to send again.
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
        IF v_status NOT IN ('new', 'contacted', 'not_interested', 'junk') THEN RAISE EXCEPTION 'Unknown status %', v_status; END IF;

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

-- Takes an upload back out. Its leads stay when somebody has worked on them (any
-- history, or a case) or when they have enquired again since.
CREATE OR REPLACE FUNCTION public.lead_upload_undo(p_org uuid, p_upload uuid, p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
    v_up      public.lead_uploads;
    v_worked  uuid[];
    v_touched uuid[];
    v_removed int;
BEGIN
    SELECT * INTO v_up FROM lead_uploads WHERE id = p_upload AND org_id = p_org FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Upload not found.' USING ERRCODE = 'P0002'; END IF;
    IF v_up.undone_at IS NOT NULL THEN RAISE EXCEPTION 'This upload was already undone.' USING ERRCODE = 'P0001'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('lead_ingest:' || p_org::text, 0));

    v_worked := ARRAY(SELECT l.id FROM leads l WHERE l.upload_id = p_upload
                      AND (l.case_id IS NOT NULL OR l.status = 'converted' OR EXISTS (SELECT 1 FROM lead_events e WHERE e.lead_id = l.id)));
    v_touched := ARRAY(SELECT DISTINCT lead_id FROM lead_enquiries WHERE upload_id = p_upload AND lead_id <> ALL (v_worked));
    DELETE FROM lead_enquiries WHERE upload_id = p_upload AND lead_id <> ALL (v_worked);
    DELETE FROM leads l WHERE l.upload_id = p_upload AND l.id <> ALL (v_worked)
        AND NOT EXISTS (SELECT 1 FROM lead_enquiries e WHERE e.lead_id = l.id);
    GET DIAGNOSTICS v_removed = ROW_COUNT;
    UPDATE leads l SET enquiry_count = s.n, first_enquiry_at = s.a, last_enquiry_at = s.b, updated_at = now()
    FROM (SELECT lead_id, count(*)::int AS n, min(received_at) AS a, max(received_at) AS b
          FROM lead_enquiries WHERE lead_id = ANY (v_touched) GROUP BY lead_id) s
    WHERE l.id = s.lead_id;
    UPDATE lead_uploads SET undone_at = now(), undone_by = p_actor WHERE id = p_upload;
    RETURN jsonb_build_object('removed', v_removed, 'kept', cardinality(v_worked));
END;
$$;

DO $$
DECLARE f text;
BEGIN
    FOREACH f IN ARRAY ARRAY['lead_known(uuid, jsonb)', 'lead_import(uuid, uuid, jsonb)', 'lead_upload_undo(uuid, uuid, uuid)'] LOOP
        EXECUTE 'REVOKE ALL ON FUNCTION public.' || f || ' FROM PUBLIC, anon, authenticated';
        EXECUTE 'GRANT EXECUTE ON FUNCTION public.' || f || ' TO service_role';
    END LOOP;
END $$;
