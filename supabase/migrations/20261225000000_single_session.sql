-- One device at a time, enforced by the server (audit 6.7, 2026-12-14).
--
-- Before: only the login page signed an agent's other devices out (by calling
-- /api/auth/register-session). Signing in any other way (password-reset link,
-- signup, the account switcher, the Supabase API directly) left the other
-- devices signed in, so sharing a seat was easy.
--
-- Now each agent profile records its ONE active session: the Supabase session
-- id and when that session signed in. On every server request (middleware for
-- pages, getServerUser() for /api/*), lib/auth/singleSession.ts compares the
-- request's session with it:
--   * same session            → allowed
--   * signed in more recently → it takes over (claim_agent_session) and every
--                               other session of the user is revoked
--   * signed in earlier       → "signed in on another device": signed out
-- Admins are exempt (desktop + phone), as before.
--
-- Columns are server-only: the client UPDATE grant on profiles is
-- column-restricted (20260705000000_rls_hardening.sql) and doesn't include them.

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS active_session_id uuid,
    ADD COLUMN IF NOT EXISTS active_session_at timestamptz;

-- Atomic take-over: wins only if no session is recorded, it's already this
-- session, or this session signed in later than the recorded one. Returns
-- whether this session is now the active one.
CREATE OR REPLACE FUNCTION public.claim_agent_session(p_user uuid, p_session uuid, p_auth_at timestamptz)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
    WITH claimed AS (
        UPDATE public.profiles
           SET active_session_id = p_session,
               active_session_at = p_auth_at
         WHERE id = p_user
           AND (active_session_id IS NULL
                OR active_session_id = p_session
                OR active_session_at IS NULL
                OR active_session_at < p_auth_at)
        RETURNING 1
    )
    SELECT EXISTS (SELECT 1 FROM claimed);
$$;
REVOKE ALL ON FUNCTION public.claim_agent_session(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_agent_session(uuid, uuid, timestamptz) TO service_role;
