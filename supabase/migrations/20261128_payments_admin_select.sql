-- ============================================================================
-- SUNNY BURGER — ADDITIVE MIGRATION: Payments Read Access for Admin Reports
-- File: supabase/migrations/20261128_payments_admin_select.sql
-- ============================================================================
-- Resolves: "Failed to load payments: permission denied for table payments"
--
-- Security Invariants:
--   1. Revokes all privileges on public.payments from PUBLIC and anon.
--   2. Grants least-privilege SELECT on public.payments to authenticated.
--   3. Keeps Row Level Security (RLS) enabled on public.payments.
--   4. Restricts SELECT strictly to active Cashier and Admin profiles via
--      public.current_user_role() (checks profiles.role and is_active = true).
--   5. Preserves existing cashier write policies without granting extra writes.
-- ============================================================================

-- 1. Ensure anon and PUBLIC have zero access to public.payments
REVOKE ALL ON public.payments FROM PUBLIC, anon;

-- 2. Grant least-privilege SELECT to authenticated (RLS enforces role checks)
GRANT SELECT ON public.payments TO authenticated;

-- 3. Ensure Row Level Security is enabled on public.payments
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

-- 4. Ensure SELECT policy allows only active Admin and Cashier profiles
DROP POLICY IF EXISTS "payments_select" ON public.payments;
CREATE POLICY "payments_select" ON public.payments
  FOR SELECT TO authenticated
  USING (public.current_user_role() IN ('cashier', 'admin'));
