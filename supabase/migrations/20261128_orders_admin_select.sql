-- ============================================================================
-- SUNNY BURGER — ADDITIVE MIGRATION: Orders & Order Items Read Access
-- File: supabase/migrations/20261128_orders_admin_select.sql
-- ============================================================================
-- Ensures active Administrators (and authorized staff) have least-privilege
-- SELECT access to public.orders and public.order_items for Reports.
-- ============================================================================

-- 1. Revoke anonymous / PUBLIC access
REVOKE ALL ON public.orders, public.order_items FROM PUBLIC, anon;

-- 2. Grant SELECT to authenticated (RLS enforces role & ownership)
GRANT SELECT ON public.orders, public.order_items TO authenticated;

-- 3. Ensure RLS is enabled
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

-- 4. Ensure SELECT policies allow active Admin, Chef, Cashier, and owning Waiter
DROP POLICY IF EXISTS "orders_select_policy" ON public.orders;
CREATE POLICY "orders_select_policy" ON public.orders
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() IN ('chef', 'cashier', 'admin')
    OR (
      waiter_id = auth.uid()
      AND public.current_user_role() = 'waiter'
    )
  );

DROP POLICY IF EXISTS "order_items_select" ON public.order_items;
CREATE POLICY "order_items_select" ON public.order_items
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() IN ('chef', 'cashier', 'admin')
    OR EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id
        AND o.waiter_id = auth.uid()
        AND public.current_user_role() = 'waiter'
    )
  );
