-- ============================================================================
-- SUNNY BURGER — ADDITIVE MIGRATION: Order Status History Read Access
-- File: supabase/migrations/20261128_order_status_history_admin_select.sql
-- ============================================================================
-- Resolves: "Failed to load order status history: permission denied for table order_status_history"
--
-- Security Invariants:
--   1. Revokes all privileges on public.order_status_history from PUBLIC and anon.
--   2. Grants least-privilege SELECT on public.order_status_history to authenticated.
--   3. Keeps Row Level Security (RLS) enabled on public.order_status_history.
--   4. Preserves Waiter access to their own orders' status history and allows
--      active Chef, Cashier, and Admin profiles via public.current_user_role()
--      (which verifies profiles.role and profiles.is_active = true).
--   5. Does not grant unnecessary INSERT, UPDATE, or DELETE privileges.
-- ============================================================================

-- 1. Ensure anon and PUBLIC have zero access to public.order_status_history
REVOKE ALL ON public.order_status_history FROM PUBLIC, anon;

-- 2. Grant least-privilege SELECT to authenticated (RLS enforces role & ownership checks)
GRANT SELECT ON public.order_status_history TO authenticated;

-- 3. Ensure Row Level Security is enabled on public.order_status_history
ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;

-- 4. Ensure SELECT policy allows active Admin/Chef/Cashier and owning Waiter
DROP POLICY IF EXISTS "order_status_history_select" ON public.order_status_history;
CREATE POLICY "order_status_history_select" ON public.order_status_history
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() IN ('chef', 'cashier', 'admin')
    OR EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_status_history.order_id
        AND o.waiter_id = auth.uid()
        AND public.current_user_role() = 'waiter'
    )
  );
