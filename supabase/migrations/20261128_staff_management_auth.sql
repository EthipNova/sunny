-- ============================================================================
-- SUNNY BURGER — ADDITIVE MIGRATION: Staff Management & Username Auth
-- File: supabase/migrations/20261128_staff_management_auth.sql
-- ============================================================================
-- Purpose:
--   1. Add unique `username` column to `public.profiles` (case-insensitive).
--   2. Backfill `username` from email prefix for existing profiles if NULL.
--   3. Enforce strict RLS on `public.profiles` (Admin manages staff, staff read own).
--   4. Provide `resolve_staff_login_email(p_username)` SECURITY DEFINER RPC
--      for username-to-email resolution during Supabase Auth sign-in.
-- ============================================================================

-- 1. Add username column to public.profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS username text;

-- Backfill username for existing rows where username is NULL
UPDATE public.profiles
SET username = LOWER(SPLIT_PART(email, '@', 1))
WHERE username IS NULL AND email IS NOT NULL;

-- Case-insensitive unique index on username
CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_username_lower
  ON public.profiles (LOWER(username))
  WHERE username IS NOT NULL;

-- 2. Least-privilege table grants on public.profiles & service_role access for Edge Functions
REVOKE ALL ON public.profiles FROM PUBLIC, anon;
GRANT SELECT, UPDATE ON public.profiles TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles TO service_role;
GRANT SELECT, INSERT ON public.audit_logs TO service_role;

-- 3. Ensure RLS is active and policies are strict
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
DROP POLICY IF EXISTS "profiles_select_authenticated" ON public.profiles;
CREATE POLICY "profiles_select_authenticated" ON public.profiles
  FOR SELECT TO authenticated
  USING (
    id = auth.uid()
    OR public.current_user_role() = 'admin'
  );

DROP POLICY IF EXISTS "profiles_update_admin_only" ON public.profiles;
CREATE POLICY "profiles_update_admin_only" ON public.profiles
  FOR UPDATE TO authenticated
  USING (public.current_user_role() = 'admin')
  WITH CHECK (public.current_user_role() = 'admin');

DROP POLICY IF EXISTS "profiles_insert_admin" ON public.profiles;
CREATE POLICY "profiles_insert_admin" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role() = 'admin');

-- 4. Secure RPC to resolve a staff username to its Supabase Auth email
CREATE OR REPLACE FUNCTION public.resolve_staff_login_email(p_username text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean text := LOWER(TRIM(COALESCE(p_username, '')));
  v_email text;
  v_is_active boolean;
BEGIN
  IF v_clean = '' THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT p.email, p.is_active
  INTO v_email, v_is_active
  FROM public.profiles p
  WHERE LOWER(p.username) = v_clean
     OR LOWER(p.email) = v_clean
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  IF NOT v_is_active THEN
    RETURN jsonb_build_object('found', true, 'is_active', false, 'email', null);
  END IF;

  RETURN jsonb_build_object('found', true, 'is_active', true, 'email', v_email);
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_staff_login_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_staff_login_email(text) TO anon, authenticated;
