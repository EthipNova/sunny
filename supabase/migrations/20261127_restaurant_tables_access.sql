-- ============================================================================
-- SUNNY BURGER — REVISED ADDITIVE MIGRATION: Restaurant Tables RLS & Privileges
-- File: supabase/migrations/20261127_restaurant_tables_access.sql
-- ============================================================================
-- Addresses live inspection findings:
-- 1. Revokes all table-level privileges from anon and PUBLIC.
-- 2. Grants table-level SELECT, INSERT, UPDATE, DELETE to authenticated.
-- 3. Enables Row Level Security on public.restaurant_tables.
-- 4. Replaces broad USING (true) SELECT policy with a role-scoped policy:
--    only ('waiter', 'cashier', 'chef', 'admin') can SELECT via current_user_role().
-- 5. Replaces catch-all admin policy with explicit action policies (INSERT, DELETE).
-- 6. Preserves existing check_table_status_security() function and trigger unchanged.
-- ============================================================================

-- 1. Table-level privilege grants (Prerequisite for RLS evaluation)
-- Revoke all table privileges from anon and PUBLIC to eliminate inherited privileges
REVOKE ALL ON public.restaurant_tables FROM anon, PUBLIC;

-- Grant required table-level actions to authenticated staff
-- (RLS policies below enforce role-specific operation boundaries)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.restaurant_tables TO authenticated;

-- 2. Ensure Row Level Security is enabled
ALTER TABLE public.restaurant_tables ENABLE ROW LEVEL SECURITY;

-- 3. SELECT Policy: Only authorized staff roles can view tables (anon & unassigned denied)
DROP POLICY IF EXISTS "tables_select_all" ON public.restaurant_tables;
DROP POLICY IF EXISTS "tables_select_staff" ON public.restaurant_tables;
CREATE POLICY "tables_select_staff" ON public.restaurant_tables
  FOR SELECT TO authenticated
  USING (public.current_user_role() IN ('waiter', 'cashier', 'chef', 'admin'));

-- 4. UPDATE Policy: Waiters, Cashiers, and Admins can update (Chefs & Anon denied)
-- Note: Trigger check_table_status_security restricts non-admins strictly to status column
DROP POLICY IF EXISTS "tables_update_staff" ON public.restaurant_tables;
CREATE POLICY "tables_update_staff" ON public.restaurant_tables
  FOR UPDATE TO authenticated
  USING (public.current_user_role() IN ('waiter', 'cashier', 'admin'))
  WITH CHECK (public.current_user_role() IN ('waiter', 'cashier', 'admin'));

-- 5. INSERT Policy: Admin only (Staff & Anon denied)
DROP POLICY IF EXISTS "tables_all_admin" ON public.restaurant_tables;
DROP POLICY IF EXISTS "tables_insert_admin" ON public.restaurant_tables;
CREATE POLICY "tables_insert_admin" ON public.restaurant_tables
  FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role() = 'admin');

-- 6. DELETE Policy: Admin only (Staff & Anon denied)
DROP POLICY IF EXISTS "tables_delete_admin" ON public.restaurant_tables;
CREATE POLICY "tables_delete_admin" ON public.restaurant_tables
  FOR DELETE TO authenticated
  USING (public.current_user_role() = 'admin');
