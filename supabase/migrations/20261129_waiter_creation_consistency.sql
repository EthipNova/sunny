-- ============================================================================
-- SUNNY BURGER — ADDITIVE MIGRATION: Waiter Creation & Profiles Consistency
-- File: supabase/migrations/20261129_waiter_creation_consistency.sql
-- ============================================================================
-- Purpose:
--   1. Ensure `public.profiles.password_hash` (if present) is nullable so
--      Supabase Auth manages password storage securely without storing
--      plaintext passwords or dummy hashes in `public.profiles`.
--   2. Enforce case-insensitive uniqueness on `public.profiles.email`.
--   3. Ensure `service_role` has required privileges on `public.profiles`
--      and `public.audit_logs` for the `admin-staff` Edge Function.
--   4. Preserve existing staff records, orders, and RLS policies.
-- ============================================================================

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'profiles'
      AND column_name = 'password_hash'
  ) THEN
    ALTER TABLE public.profiles
      ALTER COLUMN password_hash DROP NOT NULL;
  END IF;
END $$;

-- Enforce case-insensitive unique email on public.profiles
CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_email_lower
  ON public.profiles (LOWER(email))
  WHERE email IS NOT NULL;

-- Ensure service_role privileges for admin-staff Edge Function
GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles TO service_role;
GRANT SELECT, INSERT ON public.audit_logs TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.waiter_names TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- Ensure public.waiter_names.id auto-generates if it is not an identity column and has no default
DO $$
DECLARE
  v_is_identity text;
  v_col_default text;
  v_max_id bigint;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'waiter_names'
      AND column_name = 'id'
  ) THEN
    SELECT is_identity, column_default
    INTO v_is_identity, v_col_default
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'waiter_names'
      AND column_name = 'id';

    IF COALESCE(v_is_identity, 'NO') = 'NO' AND v_col_default IS NULL THEN
      CREATE SEQUENCE IF NOT EXISTS public.waiter_names_id_seq;
      SELECT COALESCE(MAX(id), 0) INTO v_max_id FROM public.waiter_names;
      PERFORM setval('public.waiter_names_id_seq', GREATEST(v_max_id, 1), v_max_id > 0);
      ALTER TABLE public.waiter_names
        ALTER COLUMN id SET DEFAULT nextval('public.waiter_names_id_seq');
      ALTER SEQUENCE public.waiter_names_id_seq OWNED BY public.waiter_names.id;
      GRANT USAGE, SELECT ON SEQUENCE public.waiter_names_id_seq TO service_role;
    END IF;
  END IF;
END $$;
