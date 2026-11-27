-- ============================================================================
-- SUNNY BURGER — ADDITIVE MIGRATION: Authenticated Self-Profile Read Access
-- File: supabase/migrations/20261127_profiles_self_select.sql
-- ============================================================================
-- Resolves "Failed to retrieve profile: permission denied for table profiles".
--
-- Guarantees that:
-- 1. Table-level SELECT privilege is explicitly granted to the 'authenticated' role.
-- 2. Row Level Security is active on public.profiles.
-- 3. Authenticated staff can read strictly their own profile row (id = auth.uid()).
--
-- Security Invariants:
-- - Preserves Row Level Security (RLS) on public.profiles.
-- - Grants ONLY SELECT to authenticated role (no INSERT, UPDATE, DELETE).
-- - Grants NO privileges to anon role.
-- - Restricts self-profile reads strictly to id = auth.uid().
-- - Does not alter administrative policies or allow staff role elevation.
-- ============================================================================

-- 1. Ensure table-level SELECT privilege is granted to authenticated role
GRANT SELECT ON public.profiles TO authenticated;

-- 2. Ensure Row Level Security is active on public.profiles
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- 3. Additive policy: Authenticated staff can select strictly their own profile
DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
CREATE POLICY "profiles_select_own" ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid());
