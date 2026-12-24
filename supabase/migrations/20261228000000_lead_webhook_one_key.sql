-- Lead Inbox: ONE webhook address and ONE key for every form, calculator and ad
-- sheet (agreed 2026-12-23, replaces a key per connection from 20261227000000).
-- Each lead says where it came from in its `source` field, and a source nobody
-- has seen before adds itself to lead_connections.
--
-- The key is readable by admins (Admin → Settings → Lead Inbox), because the next
-- form needs the same one. It can only SEND leads in; it reads nothing. The table
-- stays server-only (RLS on, no client grants).
--
-- Removes lead_connections.key_hash / key_hint / is_active / created_by: the keys
-- were never used (the webhook wasn't deployed). Names, lead sources and counts stay.

ALTER TABLE public.lead_inbox_settings
    ADD COLUMN IF NOT EXISTS webhook_key text NOT NULL UNIQUE
    DEFAULT ('hub_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));

ALTER TABLE public.lead_connections
    DROP COLUMN IF EXISTS key_hash,
    DROP COLUMN IF EXISTS key_hint,
    DROP COLUMN IF EXISTS is_active,
    DROP COLUMN IF EXISTS created_by;
COMMENT ON TABLE public.lead_connections IS 'Where leads come from: one row per `source` text the webhook has received. Rows add themselves.';

-- The row for a source name (any capitals), created on its first lead. p_lead_source
-- is only the starting guess; an admin's later choice wins. A form that puts something
-- different in `source` every time stops adding rows at 200: its leads are still
-- saved with their own source text, just without a row (NULL id).
CREATE OR REPLACE FUNCTION public.lead_connection_for(p_org uuid, p_name text, p_lead_source text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v public.lead_connections;
BEGIN
    SELECT * INTO v FROM lead_connections WHERE org_id = p_org AND lower(name) = lower(p_name);
    IF NOT FOUND AND (SELECT count(*) FROM lead_connections WHERE org_id = p_org) < 200 THEN
        INSERT INTO lead_connections (org_id, name, lead_source) VALUES (p_org, p_name, p_lead_source)
        ON CONFLICT (org_id, lower(name)) DO NOTHING;
        SELECT * INTO v FROM lead_connections WHERE org_id = p_org AND lower(name) = lower(p_name);
    END IF;
    RETURN jsonb_build_object('id', v.id, 'name', COALESCE(v.name, p_name), 'lead_source', COALESCE(v.lead_source, p_lead_source));
END;
$$;
REVOKE ALL ON FUNCTION public.lead_connection_for(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_connection_for(uuid, text, text) TO service_role;
