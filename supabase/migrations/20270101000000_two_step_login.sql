-- Two-step login (authenticator app codes), enforced in the database as well as
-- on the server (lib/auth/twoStep.ts): a stolen password alone must not read or
-- change anything through the browser's direct database access either.
--
-- The rule, the same in both places:
--   * an account with a verified authenticator needs the code ('aal2' session);
--   * an account whose profiles.two_step_from has passed needs one even if it
--     has never set it up.
-- Admins get two_step_from = 7 days after this migration, so nobody is locked
-- out on day one. New admins need it straight away. Agents: NULL = optional.
--
-- No client data is changed: one new column on profiles, filled for admins.
-- Codes and devices live in Supabase Auth (auth.mfa_factors), never in HUB.

-- Stop here, before changing anything, if this role can't read the devices.
DO $$ BEGIN PERFORM 1 FROM auth.mfa_factors LIMIT 1; END $$;

-- ── 1. Who must use it, and from when ────────────────────────────────────────
-- Not in the client's UPDATE grant on profiles, so only the server can change it.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS two_step_from timestamptz;
COMMENT ON COLUMN public.profiles.two_step_from IS 'Two-step login is compulsory for this account from this time. NULL = optional.';

UPDATE public.profiles SET two_step_from = now() + interval '7 days'
WHERE role IN ('admin', 'super_admin') AND two_step_from IS NULL;

CREATE OR REPLACE FUNCTION public.profiles_two_step_for_role()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    IF NEW.role IN ('admin', 'super_admin') THEN
        NEW.two_step_from := COALESCE(NEW.two_step_from, now());
    ELSIF TG_OP = 'UPDATE' AND OLD.role IN ('admin', 'super_admin') THEN
        NEW.two_step_from := NULL;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_two_step_for_role ON public.profiles;
CREATE TRIGGER profiles_two_step_for_role
    BEFORE INSERT OR UPDATE OF role, two_step_from ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.profiles_two_step_for_role();

-- ── 2. The rule ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.two_step_ok()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT COALESCE(auth.jwt() ->> 'aal', '') = 'aal2'
        OR (
            NOT EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = auth.uid() AND f.status = 'verified')
            AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.two_step_from <= now())
        );
$$;
REVOKE ALL ON FUNCTION public.two_step_ok() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.two_step_ok() TO authenticated, service_role;

-- Admin rights need the code too. Every trigger and policy that asks
-- is_admin_user() gets this at once.
CREATE OR REPLACE FUNCTION public.is_admin_user()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid() AND role IN ('admin', 'super_admin')
    ) AND public.two_step_ok();
$$;

-- ── 3. Policies that checked the admin role themselves now ask is_admin_user() ─
-- "(SELECT …)" makes Postgres run the check once per query, not once per row.
DROP POLICY IF EXISTS "banks_admin_all" ON public.banks;
CREATE POLICY "banks_admin_all" ON public.banks
    FOR ALL TO authenticated USING ((SELECT public.is_admin_user()));

DROP POLICY IF EXISTS "cases_select" ON public.cases;
CREATE POLICY "cases_select" ON public.cases
    FOR SELECT TO authenticated USING (created_by = auth.uid() OR (SELECT public.is_admin_user()));

DROP POLICY IF EXISTS "cases_update" ON public.cases;
CREATE POLICY "cases_update" ON public.cases
    FOR UPDATE TO authenticated
    USING (created_by = auth.uid() OR (SELECT public.is_admin_user()))
    WITH CHECK (created_by = auth.uid() OR (SELECT public.is_admin_user()));

DROP POLICY IF EXISTS "cases_delete" ON public.cases;
CREATE POLICY "cases_delete" ON public.cases
    FOR DELETE TO authenticated USING (created_by = auth.uid() OR (SELECT public.is_admin_user()));

DROP POLICY IF EXISTS "case_follow_ups_select" ON public.case_follow_ups;
CREATE POLICY "case_follow_ups_select" ON public.case_follow_ups
    FOR SELECT TO authenticated
    USING ((SELECT public.is_admin_user())
        OR EXISTS (SELECT 1 FROM public.cases c WHERE c.id = case_follow_ups.case_id AND c.created_by = auth.uid()));

DROP POLICY IF EXISTS "commission_payouts_select" ON public.commission_payouts;
CREATE POLICY "commission_payouts_select" ON public.commission_payouts
    FOR SELECT TO authenticated
    USING ((SELECT public.is_admin_user())
        OR EXISTS (SELECT 1 FROM public.cases c WHERE c.id = commission_payouts.case_id AND c.created_by = auth.uid()));

DROP POLICY IF EXISTS "profiles_admin_select" ON public.profiles;
CREATE POLICY "profiles_admin_select" ON public.profiles
    FOR SELECT TO authenticated USING ((SELECT public.is_admin_user()));

DROP POLICY IF EXISTS "Admins can view all calendar events" ON public.property_calendar_events;
CREATE POLICY "Admins can view all calendar events" ON public.property_calendar_events
    FOR SELECT TO authenticated USING ((SELECT public.is_admin_user()));

DROP POLICY IF EXISTS "logs_select" ON public.property_case_activity_logs;
CREATE POLICY "logs_select" ON public.property_case_activity_logs
    FOR SELECT TO authenticated
    USING ((SELECT public.is_admin_user())
        OR EXISTS (SELECT 1 FROM public.property_cases pc WHERE pc.id = property_case_activity_logs.case_id AND pc.agent_id = auth.uid()));

DROP POLICY IF EXISTS "docs_admin_delete" ON public.property_case_documents;
CREATE POLICY "docs_admin_delete" ON public.property_case_documents
    FOR DELETE TO authenticated USING ((SELECT public.is_admin_user()));

DROP POLICY IF EXISTS "docs_select" ON public.property_case_documents;
CREATE POLICY "docs_select" ON public.property_case_documents
    FOR SELECT TO authenticated
    USING ((SELECT public.is_admin_user())
        OR EXISTS (SELECT 1 FROM public.property_cases pc WHERE pc.id = property_case_documents.case_id AND pc.agent_id = auth.uid()));

DROP POLICY IF EXISTS "pc_delete" ON public.property_cases;
CREATE POLICY "pc_delete" ON public.property_cases
    FOR DELETE TO authenticated USING ((SELECT public.is_admin_user()));

DROP POLICY IF EXISTS "pc_select" ON public.property_cases;
CREATE POLICY "pc_select" ON public.property_cases
    FOR SELECT TO authenticated USING (agent_id = auth.uid() OR (SELECT public.is_admin_user()));

DROP POLICY IF EXISTS "reminders_select" ON public.property_reminders;
CREATE POLICY "reminders_select" ON public.property_reminders
    FOR SELECT TO authenticated
    USING ((SELECT public.is_admin_user())
        OR EXISTS (SELECT 1 FROM public.property_cases pc WHERE pc.id = property_reminders.case_id AND pc.agent_id = auth.uid()));

DROP POLICY IF EXISTS "user_consents_admin_read" ON public.user_consents;
CREATE POLICY "user_consents_admin_read" ON public.user_consents
    FOR SELECT TO authenticated USING ((SELECT public.is_admin_user()));

DROP POLICY IF EXISTS "ins_agent_read_own_files" ON storage.objects;
CREATE POLICY "ins_agent_read_own_files" ON storage.objects
    FOR SELECT TO authenticated
    USING (bucket_id = 'insurance-documents'
        AND ((storage.foldername(name))[1] = auth.uid()::text OR (SELECT public.is_admin_user())));

DROP POLICY IF EXISTS "agent_read_own_files" ON storage.objects;
CREATE POLICY "agent_read_own_files" ON storage.objects
    FOR SELECT TO authenticated
    USING (bucket_id = 'property-documents'
        AND ((storage.foldername(name))[1] = auth.uid()::text OR (SELECT public.is_admin_user())));

-- ── 4. A person's own client data also needs the code once they use two-step ──
-- RESTRICTIVE = on top of the policies above, never instead of them. Reading
-- your own profile stays open: the login page needs it before the code.
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'public.cases', 'public.case_follow_ups', 'public.commission_payouts', 'public.property_cases',
        'public.property_case_documents', 'public.property_case_activity_logs', 'public.property_reminders',
        'public.property_calendar_events', 'storage.objects'
    ] LOOP
        EXECUTE format('DROP POLICY IF EXISTS "two_step_required" ON %s', t);
        EXECUTE format('CREATE POLICY "two_step_required" ON %s AS RESTRICTIVE FOR ALL TO authenticated
                        USING ((SELECT public.two_step_ok())) WITH CHECK ((SELECT public.two_step_ok()))', t);
    END LOOP;
END $$;

DROP POLICY IF EXISTS "two_step_required" ON public.profiles;
CREATE POLICY "two_step_required" ON public.profiles AS RESTRICTIVE
    FOR UPDATE TO authenticated USING ((SELECT public.two_step_ok()));

-- ── 5. Admin → Users: who has it on (ids only) ───────────────────────────────
CREATE OR REPLACE FUNCTION public.two_step_users()
RETURNS TABLE (user_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT DISTINCT f.user_id FROM auth.mfa_factors f WHERE f.status = 'verified';
$$;
REVOKE ALL ON FUNCTION public.two_step_users() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.two_step_users() TO service_role;
