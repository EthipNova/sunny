-- ============================================================================
-- SUNNY BURGER RESTAURANT MANAGEMENT SYSTEM
-- Migration: 20261124_waiter_module_real_db.sql (SECURITY HARDENED)
-- Purpose:
--   1. Least-privilege schema and table grants for anon and authenticated roles.
--   2. Comprehensive Row Level Security (RLS) policies for all 15 tables.
--   3. Defense-in-depth triggers preventing unauthorized tampering of:
--      - profiles (prevent self-promotion and unauthorized role/active updates)
--      - orders (prevent direct manipulation of payment_status, totals, waiter_id, prep status)
--      - restaurant_tables (prevent releasing tables with active unpaid orders)
--   4. Atomic PostgreSQL RPC functions for Waiter Module:
--      - update_my_profile: Secure self-update of non-sensitive contact fields.
--      - create_waiter_order: Atomic table check, lock, price lookup, totals calc, order insert, items insert, history log, notifications.
--      - modify_waiter_order: Atomic eligibility check, recalculation, replacement of items, history log, notifications.
--      - release_dining_table: Role-checked atomic table release, active unpaid order validation, and audit log.
--   5. Function security hardening: pinned search paths, revoked PUBLIC execute, restricted authenticated execute.
--   6. Auto-confirm email trigger with pinned search path.
--   7. Baseline restaurant seed data (idempotent ON CONFLICT).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. LEAST-PRIVILEGE SCHEMA & TABLE GRANTS
-- ----------------------------------------------------------------------------
-- Revoke all default public permissions
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO anon, authenticated;

-- Revoke table privileges explicitly only on the 15 Sunny Burger tables
REVOKE ALL ON
  public.profiles,
  public.restaurant_tables,
  public.menu_categories,
  public.menu_items,
  public.orders,
  public.order_items,
  public.order_status_history,
  public.bill_requests,
  public.bills,
  public.bill_items,
  public.payments,
  public.payment_proofs,
  public.notifications,
  public.audit_logs,
  public.restaurant_settings
FROM PUBLIC, anon, authenticated;

-- Public read-only access for customer/kiosk views
GRANT SELECT ON public.restaurant_tables TO anon;
GRANT SELECT ON public.menu_categories TO anon;
GRANT SELECT ON public.menu_items TO anon;
GRANT SELECT ON public.restaurant_settings TO anon;

-- Authenticated staff least-privilege table grants:
-- Lookup & Settings (Admin manages via RLS, non-admin read-only)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.restaurant_settings TO authenticated;
GRANT SELECT ON public.menu_categories TO authenticated;
GRANT SELECT ON public.menu_items TO authenticated;
GRANT SELECT, UPDATE ON public.restaurant_tables TO authenticated;

-- Profiles: Authenticated staff can view all profiles; admin can manage profiles.
-- Self-updates of contact fields are performed via secure RPC update_my_profile.
GRANT SELECT, UPDATE, INSERT, DELETE ON public.profiles TO authenticated;

-- Orders & Line Items:
-- Waiters submit and modify orders exclusively via atomic RPC functions.
-- Staff can query orders according to role. Direct UPDATE is guarded by RLS and trigger.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.orders TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.order_items TO authenticated;

-- Order Status History: Append-only audit trail
GRANT SELECT, INSERT ON public.order_status_history TO authenticated;

-- Billing & Invoicing:
GRANT SELECT, INSERT, UPDATE, DELETE ON public.bill_requests TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.bills TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.bill_items TO authenticated;

-- Payments & Proofs: Restricted to Cashier and Admin
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payment_proofs TO authenticated;

-- Notifications: Staff query notifications and acknowledge via is_read only.
-- Admin can manage notifications through administrative policies.
GRANT SELECT, INSERT, DELETE ON public.notifications TO authenticated;
GRANT UPDATE (is_read) ON public.notifications TO authenticated;

-- Audit Logs: Append-only, Admin readable
GRANT SELECT, INSERT ON public.audit_logs TO authenticated;

-- Sequences: Grant usage for auto-incrementing IDs (no alter/drop permissions)
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- Create dedicated sequence for unique order numbers safely & idempotently
-- Direct access revoked from authenticated role; create_waiter_order accesses internally via SECURITY DEFINER
CREATE SEQUENCE IF NOT EXISTS public.order_number_seq START WITH 1001;

-- Dynamically initialize sequence past max existing order number to prevent collisions
DO $$
DECLARE
  v_max_existing bigint := 1000;
BEGIN
  SELECT COALESCE(MAX(
    CASE 
      WHEN order_number ~ '^SB-[0-9]+$' THEN substring(order_number from 4)::bigint 
      ELSE 0 
    END
  ), 1000)
  INTO v_max_existing
  FROM public.orders;

  IF v_max_existing < 1000 THEN
    v_max_existing := 1000;
  END IF;

  PERFORM setval('public.order_number_seq', v_max_existing, true);
END $$;

-- ----------------------------------------------------------------------------
-- 2. HELPER FUNCTIONS FOR RLS
-- ----------------------------------------------------------------------------
-- Resolves the authenticated user's role from public.profiles securely
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() AND is_active = true;
$$;

REVOKE EXECUTE ON FUNCTION public.current_user_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. ENABLE ROW LEVEL SECURITY ON ALL 15 TABLES
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_tables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bill_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bill_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_proofs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_settings ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY (RLS) POLICIES
-- ----------------------------------------------------------------------------

-- ============================================================================
-- A. PROFILES
-- Security Rule: Non-admins CANNOT modify role, is_active, or other staff profiles.
-- Profile updates are strictly reserved for Admin, or via update_my_profile RPC.
-- ============================================================================
DROP POLICY IF EXISTS "profiles_select_authenticated" ON public.profiles;
CREATE POLICY "profiles_select_authenticated" ON public.profiles
  FOR SELECT TO authenticated
  USING (
    id = auth.uid()
    OR public.current_user_role() = 'admin'
  );

DROP POLICY IF EXISTS "profiles_update_self_or_admin" ON public.profiles;
DROP POLICY IF EXISTS "profiles_update_admin_only" ON public.profiles;
CREATE POLICY "profiles_update_admin_only" ON public.profiles
  FOR UPDATE TO authenticated
  USING (public.current_user_role() = 'admin')
  WITH CHECK (public.current_user_role() = 'admin');

DROP POLICY IF EXISTS "profiles_insert_admin" ON public.profiles;
CREATE POLICY "profiles_insert_admin" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role() = 'admin');

DROP POLICY IF EXISTS "profiles_delete_admin" ON public.profiles;
CREATE POLICY "profiles_delete_admin" ON public.profiles
  FOR DELETE TO authenticated
  USING (public.current_user_role() = 'admin');

-- ============================================================================
-- B. RESTAURANT TABLES
-- Security Rule: Staff can view all tables; active staff can update table status;
-- admin can manage tables.
-- ============================================================================
DROP POLICY IF EXISTS "tables_select_all" ON public.restaurant_tables;
CREATE POLICY "tables_select_all" ON public.restaurant_tables
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "tables_update_staff" ON public.restaurant_tables;
CREATE POLICY "tables_update_staff" ON public.restaurant_tables
  FOR UPDATE TO authenticated
  USING (public.current_user_role() IN ('waiter', 'cashier', 'admin'))
  WITH CHECK (public.current_user_role() IN ('waiter', 'cashier', 'admin'));

DROP POLICY IF EXISTS "tables_all_admin" ON public.restaurant_tables;
CREATE POLICY "tables_all_admin" ON public.restaurant_tables
  FOR ALL TO authenticated
  USING (public.current_user_role() = 'admin');

-- ============================================================================
-- C. MENU CATEGORIES
-- Security Rule: Public read, Admin manage.
-- ============================================================================
DROP POLICY IF EXISTS "categories_select_all" ON public.menu_categories;
CREATE POLICY "categories_select_all" ON public.menu_categories
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "categories_admin_all" ON public.menu_categories;
CREATE POLICY "categories_admin_all" ON public.menu_categories
  FOR ALL TO authenticated
  USING (public.current_user_role() = 'admin');

-- ============================================================================
-- D. MENU ITEMS
-- Security Rule: Public read, Admin manage.
-- ============================================================================
DROP POLICY IF EXISTS "menu_items_select_all" ON public.menu_items;
CREATE POLICY "menu_items_select_all" ON public.menu_items
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "menu_items_admin_all" ON public.menu_items;
CREATE POLICY "menu_items_admin_all" ON public.menu_items
  FOR ALL TO authenticated
  USING (public.current_user_role() = 'admin');

-- ============================================================================
-- E. ORDERS
-- Security Rules:
-- 1. Scoped read: Waiters only see their assigned orders; Chef/Cashier/Admin see all.
-- 2. Direct INSERT: Only Admin. Waiters must use atomic RPC create_waiter_order.
-- 3. Direct UPDATE: Guarded by RLS and BEFORE UPDATE trigger. Waiters can only
--    mark ready orders as 'served' or active orders as 'cancelled'. They cannot
--    modify totals, payment_status, waiter_id, or preparation status directly.
-- 4. Direct DELETE: Only Admin.
-- ============================================================================
DROP POLICY IF EXISTS "orders_select_policy" ON public.orders;
CREATE POLICY "orders_select_policy" ON public.orders
  FOR SELECT TO authenticated
  USING (
    waiter_id = auth.uid()
    OR public.current_user_role() IN ('chef', 'cashier', 'admin')
  );

DROP POLICY IF EXISTS "orders_insert_waiter" ON public.orders;
DROP POLICY IF EXISTS "orders_insert_admin" ON public.orders;
CREATE POLICY "orders_insert_admin" ON public.orders
  FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role() = 'admin');

DROP POLICY IF EXISTS "orders_update_policy" ON public.orders;
CREATE POLICY "orders_update_policy" ON public.orders
  FOR UPDATE TO authenticated
  USING (
    (waiter_id = auth.uid() AND order_status NOT IN ('completed', 'cancelled'))
    OR public.current_user_role() IN ('chef', 'cashier', 'admin')
  )
  WITH CHECK (
    (waiter_id = auth.uid() AND order_status IN ('served', 'cancelled'))
    OR public.current_user_role() IN ('chef', 'cashier', 'admin')
  );

DROP POLICY IF EXISTS "orders_delete_admin" ON public.orders;
CREATE POLICY "orders_delete_admin" ON public.orders
  FOR DELETE TO authenticated
  USING (public.current_user_role() = 'admin');

-- ============================================================================
-- F. ORDER ITEMS
-- Security Rules:
-- 1. Scoped read: Visible only if user can view parent order.
-- 2. Direct modifications (INSERT/UPDATE/DELETE): Admin only.
--    Waiters add/modify line items exclusively via atomic RPC functions
--    (create_waiter_order, modify_waiter_order) which recalculate authoritative
--    totals and snapshots.
-- ============================================================================
DROP POLICY IF EXISTS "order_items_select" ON public.order_items;
CREATE POLICY "order_items_select" ON public.order_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id
        AND (o.waiter_id = auth.uid() OR public.current_user_role() IN ('chef', 'cashier', 'admin'))
    )
  );

DROP POLICY IF EXISTS "order_items_modify" ON public.order_items;
DROP POLICY IF EXISTS "order_items_modify_admin" ON public.order_items;
CREATE POLICY "order_items_modify_admin" ON public.order_items
  FOR ALL TO authenticated
  USING (public.current_user_role() = 'admin')
  WITH CHECK (public.current_user_role() = 'admin');

-- ============================================================================
-- G. ORDER STATUS HISTORY
-- Security Rule: Append-only audit trail. Scoped read access:
-- Waiters can read history only for their own orders.
-- Chefs, Cashiers, and Admins can read history for workflow management.
-- No update or delete allowed.
-- ============================================================================
DROP POLICY IF EXISTS "order_status_history_select" ON public.order_status_history;
CREATE POLICY "order_status_history_select" ON public.order_status_history
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_status_history.order_id
        AND (
          o.waiter_id = auth.uid()
          OR public.current_user_role() IN ('chef', 'cashier', 'admin')
        )
    )
  );

DROP POLICY IF EXISTS "order_status_history_insert" ON public.order_status_history;
CREATE POLICY "order_status_history_insert" ON public.order_status_history
  FOR INSERT TO authenticated
  WITH CHECK (changed_by = auth.uid() OR public.current_user_role() = 'admin');

-- ============================================================================
-- H. BILL REQUESTS
-- Security Rule: Waiters can request bills for orders; Cashiers & Admin manage.
-- ============================================================================
DROP POLICY IF EXISTS "bill_requests_select" ON public.bill_requests;
CREATE POLICY "bill_requests_select" ON public.bill_requests
  FOR SELECT TO authenticated
  USING (
    requested_by = auth.uid()
    OR public.current_user_role() IN ('cashier', 'admin')
  );

DROP POLICY IF EXISTS "bill_requests_insert" ON public.bill_requests;
CREATE POLICY "bill_requests_insert" ON public.bill_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    (
      requested_by = auth.uid()
      AND status = 'pending'
      AND public.current_user_role() IN ('waiter', 'admin')
      AND EXISTS (
        SELECT 1 FROM public.orders o
        WHERE o.id = bill_requests.order_id
          AND o.waiter_id = auth.uid()
          AND o.order_status NOT IN ('cancelled')
          AND o.payment_status <> 'paid'
      )
    )
    OR public.current_user_role() = 'admin'
  );

DROP POLICY IF EXISTS "bill_requests_update_cashier" ON public.bill_requests;
CREATE POLICY "bill_requests_update_cashier" ON public.bill_requests
  FOR UPDATE TO authenticated
  USING (public.current_user_role() IN ('cashier', 'admin'))
  WITH CHECK (public.current_user_role() IN ('cashier', 'admin'));

DROP POLICY IF EXISTS "bill_requests_delete_admin" ON public.bill_requests;
CREATE POLICY "bill_requests_delete_admin" ON public.bill_requests
  FOR DELETE TO authenticated
  USING (public.current_user_role() = 'admin');

-- Enforce single pending bill request per order at schema level
CREATE UNIQUE INDEX IF NOT EXISTS idx_bill_requests_single_pending
  ON public.bill_requests (order_id)
  WHERE status = 'pending';

-- ============================================================================
-- I. BILLS
-- Security Rule: Cashiers & Admin manage; Waiters can view bills for their orders.
-- ============================================================================
DROP POLICY IF EXISTS "bills_select" ON public.bills;
CREATE POLICY "bills_select" ON public.bills
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() IN ('cashier', 'admin')
    OR EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = bills.order_id AND o.waiter_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "bills_manage_cashier" ON public.bills;
CREATE POLICY "bills_manage_cashier" ON public.bills
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('cashier', 'admin'))
  WITH CHECK (public.current_user_role() IN ('cashier', 'admin'));

-- ============================================================================
-- J. BILL ITEMS
-- Security Rule: Cashiers & Admin manage; Waiters can view items for their bills.
-- ============================================================================
DROP POLICY IF EXISTS "bill_items_select" ON public.bill_items;
CREATE POLICY "bill_items_select" ON public.bill_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.bills b
      WHERE b.id = bill_items.bill_id
        AND (
          public.current_user_role() IN ('cashier', 'admin')
          OR EXISTS (
            SELECT 1 FROM public.orders o
            WHERE o.id = b.order_id AND o.waiter_id = auth.uid()
          )
        )
    )
  );

DROP POLICY IF EXISTS "bill_items_manage_cashier" ON public.bill_items;
CREATE POLICY "bill_items_manage_cashier" ON public.bill_items
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('cashier', 'admin'))
  WITH CHECK (public.current_user_role() IN ('cashier', 'admin'));

-- ============================================================================
-- K. PAYMENTS & PAYMENT PROOFS
-- Security Rule: STRICTLY Cashier and Admin only. Waiters and Chefs forbidden.
-- ============================================================================
DROP POLICY IF EXISTS "payments_select" ON public.payments;
CREATE POLICY "payments_select" ON public.payments
  FOR SELECT TO authenticated
  USING (public.current_user_role() IN ('cashier', 'admin'));

DROP POLICY IF EXISTS "payments_manage_cashier" ON public.payments;
CREATE POLICY "payments_manage_cashier" ON public.payments
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('cashier', 'admin'))
  WITH CHECK (public.current_user_role() IN ('cashier', 'admin'));

DROP POLICY IF EXISTS "payment_proofs_manage" ON public.payment_proofs;
CREATE POLICY "payment_proofs_manage" ON public.payment_proofs
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('cashier', 'admin'))
  WITH CHECK (public.current_user_role() IN ('cashier', 'admin'));

-- ============================================================================
-- L. NOTIFICATIONS
-- Security Rule: Users can view notifications addressed to their UID or role.
-- ============================================================================
DROP POLICY IF EXISTS "notifications_select" ON public.notifications;
CREATE POLICY "notifications_select" ON public.notifications
  FOR SELECT TO authenticated
  USING (
    recipient_user_id = auth.uid()
    OR recipient_role = public.current_user_role()
    OR public.current_user_role() = 'admin'
  );

DROP POLICY IF EXISTS "notifications_insert" ON public.notifications;
DROP POLICY IF EXISTS "notifications_insert_admin" ON public.notifications;
CREATE POLICY "notifications_insert_admin" ON public.notifications
  FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role() = 'admin');

-- System notifications for workflow events (new orders, cancellations, bill requests)
-- are generated exclusively via trusted SECURITY DEFINER RPC functions.

DROP POLICY IF EXISTS "notifications_update" ON public.notifications;
CREATE POLICY "notifications_update" ON public.notifications
  FOR UPDATE TO authenticated
  USING (
    recipient_user_id = auth.uid()
    OR recipient_role = public.current_user_role()
    OR public.current_user_role() = 'admin'
  )
  WITH CHECK (
    recipient_user_id = auth.uid()
    OR recipient_role = public.current_user_role()
    OR public.current_user_role() = 'admin'
  );

DROP POLICY IF EXISTS "notifications_delete_admin" ON public.notifications;
CREATE POLICY "notifications_delete_admin" ON public.notifications
  FOR DELETE TO authenticated
  USING (public.current_user_role() = 'admin');

-- ============================================================================
-- M. AUDIT LOGS
-- Security Rule: Append-only by authenticated staff; read-only for Admin.
-- ============================================================================
DROP POLICY IF EXISTS "audit_logs_select_admin" ON public.audit_logs;
CREATE POLICY "audit_logs_select_admin" ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.current_user_role() = 'admin');

DROP POLICY IF EXISTS "audit_logs_insert" ON public.audit_logs;
CREATE POLICY "audit_logs_insert" ON public.audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() OR public.current_user_role() = 'admin');

-- ============================================================================
-- N. RESTAURANT SETTINGS
-- Security Rule: Public read, Admin manage.
-- ============================================================================
DROP POLICY IF EXISTS "settings_select" ON public.restaurant_settings;
CREATE POLICY "settings_select" ON public.restaurant_settings
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "settings_admin_all" ON public.restaurant_settings;
CREATE POLICY "settings_admin_all" ON public.restaurant_settings
  FOR ALL TO authenticated
  USING (public.current_user_role() = 'admin')
  WITH CHECK (public.current_user_role() = 'admin');

-- Enforce singleton configuration row: prevents duplicate settings rows
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'restaurant_settings_singleton_check'
  ) THEN
    ALTER TABLE public.restaurant_settings
      ADD CONSTRAINT restaurant_settings_singleton_check CHECK (id = 1);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 5. DEFENSE-IN-DEPTH TRIGGERS (DATABASE LEVEL INTEGRITY)
-- ----------------------------------------------------------------------------

-- ============================================================================
-- Trigger 1: check_order_update_security on public.orders
-- Prevents waiters, chefs, or cashiers from manipulating fields outside their role.
-- Blocks waiter direct modifications to:
-- - payment_status
-- - order totals (subtotal, tax_amount, service_charge, total_amount)
-- - waiter_id ownership reassignment
-- - kitchen preparation status
-- ============================================================================
CREATE OR REPLACE FUNCTION public.check_order_update_security()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
BEGIN
  -- System background tasks without authenticated session pass through
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  v_role := public.current_user_role();

  -- Admin has unrestricted update privileges
  IF v_role = 'admin' THEN
    RETURN NEW;
  END IF;

  -- WAITER RESTRICTIONS:
  IF v_role = 'waiter' THEN
    -- Waiters cannot modify payment_status
    IF NEW.payment_status IS DISTINCT FROM OLD.payment_status THEN
      RAISE EXCEPTION 'Waiters are not authorized to modify payment status directly.';
    END IF;

    -- Waiters cannot modify discount amounts
    IF NEW.discount_amount IS DISTINCT FROM OLD.discount_amount THEN
      RAISE EXCEPTION 'Waiters are not authorized to modify order discounts.';
    END IF;

    -- Waiters cannot directly modify order totals or pricing to arbitrary amounts.
    -- Order totals may only change when they strictly match the authoritative sum of
    -- line items in public.order_items and current public.restaurant_settings
    -- (as calculated and inserted by the modify_waiter_order RPC).
    -- Direct client updates via REST cannot forge totals because non-admin DML on order_items is blocked by RLS.
    IF NEW.total_amount IS DISTINCT FROM OLD.total_amount OR
       NEW.subtotal IS DISTINCT FROM OLD.subtotal OR
       NEW.tax_amount IS DISTINCT FROM OLD.tax_amount OR
       NEW.service_charge IS DISTINCT FROM OLD.service_charge THEN
      DECLARE
        v_calc_subtotal numeric(12,2);
        v_tax_rate numeric(7,4);
        v_service_charge_rate numeric(7,4);
        v_calc_tax numeric(12,2);
        v_calc_service numeric(12,2);
        v_calc_total numeric(12,2);
      BEGIN
        SELECT COALESCE(sum(line_total), 0) INTO v_calc_subtotal
        FROM public.order_items
        WHERE order_id = NEW.id;

        SELECT COALESCE(tax_rate, 0), COALESCE(service_charge_rate, 0)
        INTO v_tax_rate, v_service_charge_rate
        FROM public.restaurant_settings
        WHERE id = 1;

        v_calc_tax := round(v_calc_subtotal * v_tax_rate, 2);
        v_calc_service := round(v_calc_subtotal * v_service_charge_rate, 2);
        v_calc_total := v_calc_subtotal + v_calc_tax + v_calc_service;

        IF v_calc_subtotal <= 0 OR
           NEW.subtotal <> v_calc_subtotal OR
           NEW.tax_amount <> v_calc_tax OR
           NEW.service_charge <> v_calc_service OR
           NEW.total_amount <> v_calc_total THEN
          RAISE EXCEPTION 'Waiters cannot directly modify order totals or pricing. Order items must be modified via modify_waiter_order RPC.';
        END IF;
      END;
    END IF;

    -- Waiters cannot reassign waiter ownership
    IF NEW.waiter_id IS DISTINCT FROM OLD.waiter_id THEN
      RAISE EXCEPTION 'Waiters cannot reassign order waiter_id.';
    END IF;

    -- Waiters cannot reassign table directly
    IF NEW.table_id IS DISTINCT FROM OLD.table_id THEN
      RAISE EXCEPTION 'Waiters cannot directly change order table assignment.';
    END IF;

    -- Waiters cannot modify completed or cancelled orders
    IF OLD.order_status IN ('completed', 'cancelled') THEN
      RAISE EXCEPTION 'Cannot modify an order that is already completed or cancelled.';
    END IF;

    -- Waiter status transitions:
    -- Waiters can ONLY transition to 'served' (from 'ready') or 'cancelled' (if not paid)
    IF NEW.order_status IS DISTINCT FROM OLD.order_status THEN
      IF NEW.order_status = 'served' AND OLD.order_status <> 'ready' THEN
        RAISE EXCEPTION 'Order can only be marked as served when it is in ready status.';
      ELSIF NEW.order_status = 'cancelled' AND (OLD.order_status = 'completed' OR OLD.payment_status = 'paid') THEN
        RAISE EXCEPTION 'Completed or paid orders cannot be cancelled.';
      ELSIF NEW.order_status NOT IN ('served', 'cancelled') THEN
        RAISE EXCEPTION 'Waiters can only set order status to served or cancelled. Kitchen preparation status is controlled by Chefs.';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  -- CHEF RESTRICTIONS:
  IF v_role = 'chef' THEN
    -- Chefs cannot modify payment status
    IF NEW.payment_status IS DISTINCT FROM OLD.payment_status THEN
      RAISE EXCEPTION 'Chefs cannot modify payment status.';
    END IF;

    -- Chefs cannot reassign waiter ownership
    IF NEW.waiter_id IS DISTINCT FROM OLD.waiter_id THEN
      RAISE EXCEPTION 'Chefs cannot reassign order waiter_id.';
    END IF;

    -- Chefs cannot change table assignment
    IF NEW.table_id IS DISTINCT FROM OLD.table_id THEN
      RAISE EXCEPTION 'Chefs cannot directly change order table assignment.';
    END IF;

    -- Chefs cannot modify order discounts
    IF NEW.discount_amount IS DISTINCT FROM OLD.discount_amount THEN
      RAISE EXCEPTION 'Chefs cannot modify order discounts.';
    END IF;

    -- Chefs cannot modify financial totals or pricing
    IF NEW.total_amount IS DISTINCT FROM OLD.total_amount OR
       NEW.subtotal IS DISTINCT FROM OLD.subtotal OR
       NEW.tax_amount IS DISTINCT FROM OLD.tax_amount OR
       NEW.service_charge IS DISTINCT FROM OLD.service_charge THEN
      RAISE EXCEPTION 'Chefs cannot modify financial totals.';
    END IF;

    -- Chefs can only transition orders to accepted, preparing, or ready
    IF NEW.order_status IS DISTINCT FROM OLD.order_status THEN
      IF NEW.order_status NOT IN ('accepted', 'preparing', 'ready') THEN
        RAISE EXCEPTION 'Chefs can only transition orders to accepted, preparing, or ready.';
      END IF;
    END IF;

    -- Chefs cannot modify completed or cancelled orders
    IF OLD.order_status IN ('completed', 'cancelled') THEN
      RAISE EXCEPTION 'Cannot modify an order that is already completed or cancelled.';
    END IF;

    RETURN NEW;
  END IF;

  -- CASHIER RESTRICTIONS:
  IF v_role = 'cashier' THEN
    -- Cashiers cannot reassign order waiter ownership
    IF NEW.waiter_id IS DISTINCT FROM OLD.waiter_id THEN
      RAISE EXCEPTION 'Cashiers cannot reassign order waiter_id.';
    END IF;

    -- Cashiers cannot change table assignment
    IF NEW.table_id IS DISTINCT FROM OLD.table_id THEN
      RAISE EXCEPTION 'Cashiers cannot directly change order table assignment.';
    END IF;

    -- Cashiers cannot directly modify order status
    IF NEW.order_status IS DISTINCT FROM OLD.order_status THEN
      RAISE EXCEPTION 'Cashiers cannot modify order status directly.';
    END IF;

    -- Cashiers cannot modify order discounts directly
    IF NEW.discount_amount IS DISTINCT FROM OLD.discount_amount THEN
      RAISE EXCEPTION 'Cashiers cannot modify order discounts directly.';
    END IF;

    -- Cashiers cannot modify order financial totals or pricing directly
    IF NEW.total_amount IS DISTINCT FROM OLD.total_amount OR
       NEW.subtotal IS DISTINCT FROM OLD.subtotal OR
       NEW.tax_amount IS DISTINCT FROM OLD.tax_amount OR
       NEW.service_charge IS DISTINCT FROM OLD.service_charge THEN
      RAISE EXCEPTION 'Cashiers cannot directly modify order totals or pricing.';
    END IF;

    -- Cashiers cannot modify completed or cancelled orders
    IF OLD.order_status IN ('completed', 'cancelled') THEN
      RAISE EXCEPTION 'Cannot modify an order that is already completed or cancelled.';
    END IF;

    -- Cashiers cannot cancel paid orders
    IF NEW.order_status = 'cancelled' AND OLD.payment_status = 'paid' THEN
      RAISE EXCEPTION 'Paid orders cannot be cancelled.';
    END IF;

    -- Cashiers are authorized to update payment_status (for checkout and bill settlement)
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Unauthorized role for updating orders.';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.check_order_update_security() FROM PUBLIC;

DROP TRIGGER IF EXISTS trigger_check_order_update ON public.orders;
CREATE TRIGGER trigger_check_order_update
  BEFORE UPDATE ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.check_order_update_security();

-- ============================================================================
-- Trigger 2: check_table_status_security on public.restaurant_tables
-- Ensures no table can be marked 'available' while an active unpaid dine-in
-- order remains associated with it.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.check_table_status_security()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Non-admin staff cannot modify table metadata (table_number, capacity, location, is_active, created_at)
  IF COALESCE(public.current_user_role(), '') <> 'admin' THEN
    IF NEW.id IS DISTINCT FROM OLD.id OR
       NEW.table_number IS DISTINCT FROM OLD.table_number OR
       NEW.capacity IS DISTINCT FROM OLD.capacity OR
       NEW.location IS DISTINCT FROM OLD.location OR
       NEW.is_active IS DISTINCT FROM OLD.is_active OR
       NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Non-admin staff can only update table status.';
    END IF;
  END IF;

  IF NEW.status = 'available' AND OLD.status = 'occupied' THEN
    IF EXISTS (
      SELECT 1 FROM public.orders
      WHERE table_id = NEW.id
        AND order_type = 'dine_in'
        AND order_status NOT IN ('completed', 'cancelled')
        AND payment_status <> 'paid'
    ) THEN
      RAISE EXCEPTION 'Cannot set table % to available while an active, unpaid dine-in order is associated with it.', NEW.table_number;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.check_table_status_security() FROM PUBLIC;

DROP TRIGGER IF EXISTS trigger_check_table_status ON public.restaurant_tables;
CREATE TRIGGER trigger_check_table_status
  BEFORE UPDATE ON public.restaurant_tables
  FOR EACH ROW
  EXECUTE FUNCTION public.check_table_status_security();

-- ============================================================================
-- Trigger 3: check_profile_update_security on public.profiles
-- Ensures that non-admin users cannot alter role or is_active under any circumstance.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.check_profile_update_security()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (NEW.role IS DISTINCT FROM OLD.role OR NEW.is_active IS DISTINCT FROM OLD.is_active) THEN
    IF auth.uid() IS NOT NULL AND COALESCE(public.current_user_role(), '') <> 'admin' THEN
      RAISE EXCEPTION 'Only administrators are authorized to modify staff role or account status.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.check_profile_update_security() FROM PUBLIC;

DROP TRIGGER IF EXISTS trigger_check_profile_update ON public.profiles;
CREATE TRIGGER trigger_check_profile_update
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.check_profile_update_security();

-- ============================================================================
-- Trigger 4: check_notification_update_security on public.notifications
-- Ensures non-admin users can only update the is_read acknowledgment status.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.check_notification_update_security()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Admin has unrestricted update privileges
  IF public.current_user_role() = 'admin' THEN
    RETURN NEW;
  END IF;

  -- Non-admins can only toggle is_read; all other fields are strictly immutable
  IF NEW.id IS DISTINCT FROM OLD.id OR
     NEW.recipient_role IS DISTINCT FROM OLD.recipient_role OR
     NEW.recipient_user_id IS DISTINCT FROM OLD.recipient_user_id OR
     NEW.order_id IS DISTINCT FROM OLD.order_id OR
     NEW.title IS DISTINCT FROM OLD.title OR
     NEW.message IS DISTINCT FROM OLD.message OR
     NEW.notification_type IS DISTINCT FROM OLD.notification_type OR
     NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Non-admin users can only update notification acknowledgment (is_read).';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.check_notification_update_security() FROM PUBLIC;

DROP TRIGGER IF EXISTS trigger_check_notification_update ON public.notifications;
CREATE TRIGGER trigger_check_notification_update
  BEFORE UPDATE ON public.notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.check_notification_update_security();

-- ----------------------------------------------------------------------------
-- 6. ATOMIC POSTGRESQL RPC FUNCTIONS FOR WAITER MODULE
-- ----------------------------------------------------------------------------

-- ============================================================================
-- Function 1: update_my_profile
-- Allows authenticated staff to safely update their own contact information
-- (full_name, phone, avatar_url) without any possibility of self-promotion.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.update_my_profile(
  p_full_name text DEFAULT NULL,
  p_phone text DEFAULT NULL,
  p_avatar_url text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_is_active boolean;
  v_result jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  -- Require the authenticated user to have an active profile
  SELECT is_active INTO v_is_active
  FROM public.profiles
  WHERE id = v_user_id;

  IF v_is_active IS NULL THEN
    RAISE EXCEPTION 'Profile not found.';
  END IF;

  IF NOT v_is_active THEN
    RAISE EXCEPTION 'Deactivated staff account cannot update profile.';
  END IF;

  UPDATE public.profiles
  SET
    full_name = COALESCE(p_full_name, full_name),
    phone = COALESCE(p_phone, phone),
    avatar_url = COALESCE(p_avatar_url, avatar_url),
    updated_at = now()
  WHERE id = v_user_id AND is_active = true;

  SELECT jsonb_build_object(
    'id', id,
    'full_name', full_name,
    'email', email,
    'role', role,
    'phone', phone,
    'avatar_url', avatar_url,
    'is_active', is_active
  ) INTO v_result
  FROM public.profiles
  WHERE id = v_user_id;

  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_my_profile(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_my_profile(text, text, text) TO authenticated;

-- ============================================================================
-- Function 2: create_waiter_order
-- Atomically creates an order with items, locks table, recalculates trusted totals,
-- creates status history, and generates notifications.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_waiter_order(
  p_order_type text,
  p_table_id bigint,
  p_items jsonb,
  p_notes text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_waiter_id uuid;
  v_waiter_role text;
  v_table_record record;
  v_item record;
  v_menu_item record;
  v_order_number text;
  v_new_order_id bigint;
  v_seq_val bigint;
  v_subtotal numeric(12,2) := 0;
  v_tax_rate numeric(7,4) := 0;
  v_service_charge_rate numeric(7,4) := 0;
  v_tax_amount numeric(12,2) := 0;
  v_service_charge numeric(12,2) := 0;
  v_total_amount numeric(12,2) := 0;
  v_result jsonb;
  v_item_count integer := 0;
BEGIN
  -- 1. Identify and authenticate caller
  v_waiter_id := auth.uid();
  IF v_waiter_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT role INTO v_waiter_role FROM public.profiles WHERE id = v_waiter_id AND is_active = true;
  IF v_waiter_role IS NULL OR v_waiter_role NOT IN ('waiter', 'admin') THEN
    RAISE EXCEPTION 'Only active waiters or administrators can register customer orders.';
  END IF;

  -- 2. Validate order type and items
  IF p_order_type NOT IN ('dine_in', 'takeaway') THEN
    RAISE EXCEPTION 'Invalid order type: %', p_order_type;
  END IF;

  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Order must contain at least one item.';
  END IF;

  -- 3. Table locking and validation for dine-in
  IF p_order_type = 'dine_in' THEN
    IF p_table_id IS NULL THEN
      RAISE EXCEPTION 'A valid dining table must be selected for dine-in orders.';
    END IF;

    -- Row-level lock to prevent concurrent assignment race condition
    SELECT * INTO v_table_record
    FROM public.restaurant_tables
    WHERE id = p_table_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Selected table ID % does not exist.', p_table_id;
    END IF;

    IF NOT v_table_record.is_active THEN
      RAISE EXCEPTION 'Table % is inactive and unavailable.', v_table_record.table_number;
    END IF;

    IF v_table_record.status <> 'available' THEN
      RAISE EXCEPTION 'Table % is currently % and cannot be assigned.', v_table_record.table_number, v_table_record.status;
    END IF;

    -- Update table status to occupied
    UPDATE public.restaurant_tables
    SET status = 'occupied'
    WHERE id = p_table_id;
  ELSE
    -- Takeaway orders normalize table to NULL
    p_table_id := NULL;
  END IF;

  -- 4. Calculate authoritative totals by querying trusted menu_items prices
  FOR v_item IN SELECT * FROM jsonb_to_recordset(p_items) AS x(
    menu_item_id bigint,
    quantity integer,
    special_instructions text
  )
  LOOP
    IF v_item.quantity <= 0 THEN
      RAISE EXCEPTION 'Item quantity must be greater than zero.';
    END IF;

    SELECT id, name, price, is_available INTO v_menu_item
    FROM public.menu_items
    WHERE id = v_item.menu_item_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Menu item ID % not found.', v_item.menu_item_id;
    END IF;

    IF NOT v_menu_item.is_available THEN
      RAISE EXCEPTION 'Menu item "%" is currently marked unavailable.', v_menu_item.name;
    END IF;

    v_subtotal := v_subtotal + (v_menu_item.price * v_item.quantity);
    v_item_count := v_item_count + 1;
  END LOOP;

  -- Read tax & service charge rates from restaurant_settings
  SELECT COALESCE(tax_rate, 0), COALESCE(service_charge_rate, 0)
  INTO v_tax_rate, v_service_charge_rate
  FROM public.restaurant_settings
  WHERE id = 1;

  v_tax_amount := round(v_subtotal * v_tax_rate, 2);
  v_service_charge := round(v_subtotal * v_service_charge_rate, 2);
  v_total_amount := v_subtotal + v_tax_amount + v_service_charge;

  -- 5. Generate unique reference number using dedicated PostgreSQL sequence
  LOOP
    v_seq_val := nextval('public.order_number_seq');
    v_order_number := 'SB-' || CASE 
      WHEN v_seq_val < 10000 THEN lpad(v_seq_val::text, 4, '0')
      ELSE v_seq_val::text
    END;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.orders WHERE order_number = v_order_number);
  END LOOP;

  -- 6. Insert order master record
  INSERT INTO public.orders (
    order_number,
    table_id,
    waiter_id,
    order_type,
    order_status,
    payment_status,
    notes,
    subtotal,
    discount_amount,
    tax_amount,
    service_charge,
    total_amount,
    created_at,
    updated_at
  ) VALUES (
    v_order_number,
    p_table_id,
    v_waiter_id,
    p_order_type,
    'submitted',
    'unpaid',
    COALESCE(p_notes, ''),
    v_subtotal,
    0,
    v_tax_amount,
    v_service_charge,
    v_total_amount,
    now(),
    now()
  )
  RETURNING id INTO v_new_order_id;

  -- 7. Insert order items snapshotting authoritative name and price
  FOR v_item IN SELECT * FROM jsonb_to_recordset(p_items) AS x(
    menu_item_id bigint,
    quantity integer,
    special_instructions text
  )
  LOOP
    SELECT name, price INTO v_menu_item
    FROM public.menu_items
    WHERE id = v_item.menu_item_id;

    INSERT INTO public.order_items (
      order_id,
      menu_item_id,
      item_name,
      quantity,
      unit_price,
      line_total,
      special_instructions,
      created_at
    ) VALUES (
      v_new_order_id,
      v_item.menu_item_id,
      v_menu_item.name,
      v_item.quantity,
      v_menu_item.price,
      round(v_menu_item.price * v_item.quantity, 2),
      v_item.special_instructions,
      now()
    );
  END LOOP;

  -- 8. Record initial status history
  INSERT INTO public.order_status_history (
    order_id,
    previous_status,
    new_status,
    changed_by,
    notes,
    changed_at
  ) VALUES (
    v_new_order_id,
    NULL,
    'submitted',
    v_waiter_id,
    'Order created via Waiter Module',
    now()
  );

  -- 9. Insert notifications for Chef and Cashier
  INSERT INTO public.notifications (
    recipient_role,
    order_id,
    title,
    message,
    notification_type,
    is_read,
    created_at
  ) VALUES
  (
    'chef',
    v_new_order_id,
    'New Order Placed',
    'Order ' || v_order_number || ' (' || p_order_type || ') placed with ' || v_item_count || ' item(s).',
    'new_order',
    false,
    now()
  ),
  (
    'cashier',
    v_new_order_id,
    'New Order Registered',
    'Order ' || v_order_number || ' registered for ETB ' || v_total_amount || '.',
    'order_registered',
    false,
    now()
  );

  -- 10. Return full created order object
  SELECT jsonb_build_object(
    'id', o.id,
    'order_number', o.order_number,
    'table_id', o.table_id,
    'waiter_id', o.waiter_id,
    'order_type', o.order_type,
    'order_status', o.order_status,
    'payment_status', o.payment_status,
    'notes', o.notes,
    'subtotal', o.subtotal,
    'tax_amount', o.tax_amount,
    'service_charge', o.service_charge,
    'total_amount', o.total_amount,
    'created_at', o.created_at
  ) INTO v_result
  FROM public.orders o
  WHERE o.id = v_new_order_id;

  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_waiter_order(text, bigint, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_waiter_order(text, bigint, jsonb, text) TO authenticated;

-- ============================================================================
-- Function 3: modify_waiter_order
-- Atomically modifies order items, recalculates trusted totals, logs audit trail,
-- and notifies kitchen. Order totals are validated against authoritative line items.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.modify_waiter_order(
  p_order_id bigint,
  p_items jsonb,
  p_notes text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_waiter_id uuid;
  v_waiter_role text;
  v_order record;
  v_item record;
  v_menu_item record;
  v_subtotal numeric(12,2) := 0;
  v_tax_rate numeric(7,4) := 0;
  v_service_charge_rate numeric(7,4) := 0;
  v_tax_amount numeric(12,2) := 0;
  v_service_charge numeric(12,2) := 0;
  v_total_amount numeric(12,2) := 0;
  v_result jsonb;
  v_is_preparing boolean;
BEGIN
  v_waiter_id := auth.uid();
  IF v_waiter_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT role INTO v_waiter_role FROM public.profiles WHERE id = v_waiter_id AND is_active = true;
  IF v_waiter_role IS NULL OR v_waiter_role NOT IN ('waiter', 'admin') THEN
    RAISE EXCEPTION 'Only active waiters or administrators can modify orders.';
  END IF;

  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Order must contain at least one item.';
  END IF;

  -- Lock order row
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % does not exist.', p_order_id;
  END IF;

  IF v_order.waiter_id <> v_waiter_id AND v_waiter_role <> 'admin' THEN
    RAISE EXCEPTION 'You cannot modify an order registered by another waiter.';
  END IF;

  IF v_order.order_status IN ('ready', 'served', 'completed', 'cancelled') OR v_order.payment_status = 'paid' THEN
    RAISE EXCEPTION 'Cannot modify an order that is already ready, served, completed, cancelled, or paid.';
  END IF;

  v_is_preparing := (v_order.order_status = 'preparing');

  -- Recalculate authoritative totals
  FOR v_item IN SELECT * FROM jsonb_to_recordset(p_items) AS x(
    menu_item_id bigint,
    quantity integer,
    special_instructions text
  )
  LOOP
    IF v_item.quantity <= 0 THEN
      RAISE EXCEPTION 'Item quantity must be greater than zero.';
    END IF;

    SELECT id, name, price, is_available INTO v_menu_item
    FROM public.menu_items
    WHERE id = v_item.menu_item_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Menu item ID % not found.', v_item.menu_item_id;
    END IF;

    v_subtotal := v_subtotal + (v_menu_item.price * v_item.quantity);
  END LOOP;

  SELECT COALESCE(tax_rate, 0), COALESCE(service_charge_rate, 0)
  INTO v_tax_rate, v_service_charge_rate
  FROM public.restaurant_settings
  WHERE id = 1;

  v_tax_amount := round(v_subtotal * v_tax_rate, 2);
  v_service_charge := round(v_subtotal * v_service_charge_rate, 2);
  v_total_amount := v_subtotal + v_tax_amount + v_service_charge;

  -- Replace order items
  DELETE FROM public.order_items WHERE order_id = p_order_id;

  FOR v_item IN SELECT * FROM jsonb_to_recordset(p_items) AS x(
    menu_item_id bigint,
    quantity integer,
    special_instructions text
  )
  LOOP
    SELECT name, price INTO v_menu_item
    FROM public.menu_items
    WHERE id = v_item.menu_item_id;

    INSERT INTO public.order_items (
      order_id,
      menu_item_id,
      item_name,
      quantity,
      unit_price,
      line_total,
      special_instructions,
      created_at
    ) VALUES (
      p_order_id,
      v_item.menu_item_id,
      v_menu_item.name,
      v_item.quantity,
      v_menu_item.price,
      round(v_menu_item.price * v_item.quantity, 2),
      v_item.special_instructions,
      now()
    );
  END LOOP;

  -- Update order record
  UPDATE public.orders
  SET
    subtotal = v_subtotal,
    tax_amount = v_tax_amount,
    service_charge = v_service_charge,
    total_amount = v_total_amount,
    notes = COALESCE(p_notes, notes),
    updated_at = now()
  WHERE id = p_order_id;

  -- Record in order status history
  INSERT INTO public.order_status_history (
    order_id,
    previous_status,
    new_status,
    changed_by,
    notes,
    changed_at
  ) VALUES (
    p_order_id,
    v_order.order_status,
    v_order.order_status,
    v_waiter_id,
    CASE WHEN v_is_preparing
      THEN 'Order modified by waiter during food preparation (new total: ETB ' || v_total_amount || ')'
      ELSE 'Order items modified by waiter (new total: ETB ' || v_total_amount || ')'
    END,
    now()
  );

  -- Notify chef and cashier
  INSERT INTO public.notifications (
    recipient_role,
    order_id,
    title,
    message,
    notification_type,
    is_read,
    created_at
  ) VALUES
  (
    'chef',
    p_order_id,
    CASE WHEN v_is_preparing THEN '⚠️ URGENT: Order Modified in Prep' ELSE 'Order Modified' END,
    'Order #' || v_order.order_number || ' items were modified by waiter. Check updated items.',
    'order_modified',
    false,
    now()
  ),
  (
    'cashier',
    p_order_id,
    'Order Total Updated',
    'Order #' || v_order.order_number || ' total updated to ETB ' || v_total_amount || '.',
    'order_modified',
    false,
    now()
  );

  SELECT jsonb_build_object(
    'id', o.id,
    'order_number', o.order_number,
    'table_id', o.table_id,
    'order_status', o.order_status,
    'subtotal', o.subtotal,
    'tax_amount', o.tax_amount,
    'service_charge', o.service_charge,
    'total_amount', o.total_amount,
    'notes', o.notes,
    'updated_at', o.updated_at
  ) INTO v_result
  FROM public.orders o
  WHERE o.id = p_order_id;

  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.modify_waiter_order(bigint, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.modify_waiter_order(bigint, jsonb, text) TO authenticated;

-- ============================================================================
-- Function 4: release_dining_table
-- Role-checked function to release dining table back to available.
-- Strictly validates:
-- 1. Caller must have active waiter, cashier, or admin role.
-- 2. Table cannot be released if an active, unpaid dine-in order remains.
-- 3. Logs an audit entry.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.release_dining_table(
  p_table_id bigint,
  p_notes text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_user_role text;
  v_table record;
  v_result jsonb;
BEGIN
  -- 1. Authenticate caller
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  -- 2. Verify caller role authorization
  SELECT role INTO v_user_role
  FROM public.profiles
  WHERE id = v_user_id AND is_active = true;

  IF v_user_role IS NULL OR v_user_role NOT IN ('waiter', 'cashier', 'admin') THEN
    RAISE EXCEPTION 'Only active waiters, cashiers, or administrators are authorized to release dining tables.';
  END IF;

  -- 3. Lock and retrieve table
  SELECT * INTO v_table
  FROM public.restaurant_tables
  WHERE id = p_table_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Table ID % does not exist.', p_table_id;
  END IF;

  -- 4. Check that table has no active, unpaid dine-in orders
  IF EXISTS (
    SELECT 1 FROM public.orders
    WHERE table_id = p_table_id
      AND order_type = 'dine_in'
      AND order_status NOT IN ('completed', 'cancelled')
      AND payment_status <> 'paid'
  ) THEN
    RAISE EXCEPTION 'Cannot release table %: there is an active, unpaid dine-in order associated with it.', v_table.table_number;
  END IF;

  -- 5. Release table status to available
  UPDATE public.restaurant_tables
  SET status = 'available'
  WHERE id = p_table_id;

  -- 6. Log audit event
  INSERT INTO public.audit_logs (
    user_id,
    action,
    table_name,
    record_id,
    old_values,
    new_values,
    created_at
  ) VALUES (
    v_user_id,
    'release_table',
    'restaurant_tables',
    p_table_id::text,
    jsonb_build_object('status', v_table.status),
    jsonb_build_object('status', 'available', 'notes', COALESCE(p_notes, '')),
    now()
  );

  SELECT jsonb_build_object(
    'id', t.id,
    'table_number', t.table_number,
    'status', t.status,
    'capacity', t.capacity,
    'is_active', t.is_active
  ) INTO v_result
  FROM public.restaurant_tables t
  WHERE t.id = p_table_id;

  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.release_dining_table(bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.release_dining_table(bigint, text) TO authenticated;

-- ============================================================================
-- Function 5: cancel_waiter_order
-- Atomically cancels an order, records audit history, releases dining table,
-- and emits trusted notifications to Chef and Cashier.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.cancel_waiter_order(
  p_order_id bigint,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_waiter_id uuid;
  v_waiter_role text;
  v_order record;
  v_result jsonb;
BEGIN
  v_waiter_id := auth.uid();
  IF v_waiter_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT role INTO v_waiter_role FROM public.profiles WHERE id = v_waiter_id AND is_active = true;
  IF v_waiter_role IS NULL OR v_waiter_role NOT IN ('waiter', 'admin') THEN
    RAISE EXCEPTION 'Only active waiters or administrators can cancel orders.';
  END IF;

  IF p_reason IS NULL OR trim(p_reason) = '' THEN
    RAISE EXCEPTION 'Cancellation requires a valid reason.';
  END IF;

  -- Lock order row
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % does not exist.', p_order_id;
  END IF;

  IF v_order.waiter_id <> v_waiter_id AND v_waiter_role <> 'admin' THEN
    RAISE EXCEPTION 'You cannot cancel an order registered by another waiter.';
  END IF;

  IF v_order.order_status IN ('completed', 'cancelled') OR v_order.payment_status = 'paid' THEN
    RAISE EXCEPTION 'Completed, cancelled, or paid orders cannot be cancelled.';
  END IF;

  -- Update order status
  UPDATE public.orders
  SET
    order_status = 'cancelled',
    updated_at = now()
  WHERE id = p_order_id;

  -- Record in order status history
  INSERT INTO public.order_status_history (
    order_id,
    previous_status,
    new_status,
    changed_by,
    notes,
    changed_at
  ) VALUES (
    p_order_id,
    v_order.order_status,
    'cancelled',
    v_waiter_id,
    'Order cancelled by waiter. Reason: ' || trim(p_reason),
    now()
  );

  -- Release dining table only if no other active unpaid dine-in orders exist for this table
  IF v_order.table_id IS NOT NULL THEN
    -- Lock table row to prevent race conditions during concurrent cancellations or orders
    PERFORM 1 FROM public.restaurant_tables WHERE id = v_order.table_id FOR UPDATE;

    IF NOT EXISTS (
      SELECT 1 FROM public.orders
      WHERE table_id = v_order.table_id
        AND id <> p_order_id
        AND order_type = 'dine_in'
        AND order_status NOT IN ('completed', 'cancelled')
        AND payment_status <> 'paid'
    ) THEN
      UPDATE public.restaurant_tables
      SET status = 'available'
      WHERE id = v_order.table_id;
    END IF;
  END IF;

  -- Emit trusted system notifications for Chef and Cashier
  INSERT INTO public.notifications (
    recipient_role,
    order_id,
    title,
    message,
    notification_type,
    is_read,
    created_at
  ) VALUES
  (
    'chef',
    p_order_id,
    'Order Cancelled',
    'Order #' || v_order.order_number || ' was cancelled by waiter. Reason: ' || trim(p_reason),
    'order_cancelled',
    false,
    now()
  ),
  (
    'cashier',
    p_order_id,
    'Order Cancelled',
    'Order #' || v_order.order_number || ' was cancelled by waiter. Reason: ' || trim(p_reason),
    'order_cancelled',
    false,
    now()
  );

  SELECT jsonb_build_object(
    'id', o.id,
    'order_number', o.order_number,
    'table_id', o.table_id,
    'order_status', o.order_status,
    'payment_status', o.payment_status,
    'updated_at', o.updated_at
  ) INTO v_result
  FROM public.orders o
  WHERE o.id = p_order_id;

  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.cancel_waiter_order(bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cancel_waiter_order(bigint, text) TO authenticated;

-- ============================================================================
-- Function 6: serve_waiter_order
-- Atomically transitions an order from 'ready' to 'served' and logs audit history.
-- Guarantees status progression and history writes occur in a single transaction.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.serve_waiter_order(
  p_order_id bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_waiter_id uuid;
  v_waiter_role text;
  v_order record;
  v_result jsonb;
BEGIN
  v_waiter_id := auth.uid();
  IF v_waiter_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT role INTO v_waiter_role FROM public.profiles WHERE id = v_waiter_id AND is_active = true;
  IF v_waiter_role IS NULL OR v_waiter_role NOT IN ('waiter', 'admin') THEN
    RAISE EXCEPTION 'Only active waiters or administrators can mark orders as served.';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % does not exist.', p_order_id;
  END IF;

  IF v_order.waiter_id <> v_waiter_id AND v_waiter_role <> 'admin' THEN
    RAISE EXCEPTION 'You cannot mark an order served for another waiter.';
  END IF;

  IF v_order.order_status <> 'ready' THEN
    RAISE EXCEPTION 'Order can only be marked as served when it is in ready status (current status: %).', v_order.order_status;
  END IF;

  UPDATE public.orders
  SET
    order_status = 'served',
    updated_at = now()
  WHERE id = p_order_id;

  INSERT INTO public.order_status_history (
    order_id,
    previous_status,
    new_status,
    changed_by,
    notes,
    changed_at
  ) VALUES (
    p_order_id,
    'ready',
    'served',
    v_waiter_id,
    'Order marked as served by waiter',
    now()
  );

  SELECT jsonb_build_object(
    'id', o.id,
    'order_number', o.order_number,
    'table_id', o.table_id,
    'waiter_id', o.waiter_id,
    'order_type', o.order_type,
    'order_status', o.order_status,
    'payment_status', o.payment_status,
    'notes', o.notes,
    'subtotal', o.subtotal,
    'tax_amount', o.tax_amount,
    'service_charge', o.service_charge,
    'total_amount', o.total_amount,
    'updated_at', o.updated_at
  ) INTO v_result
  FROM public.orders o
  WHERE o.id = p_order_id;

  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.serve_waiter_order(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.serve_waiter_order(bigint) TO authenticated;

-- ============================================================================
-- Function 7: request_order_bill
-- Atomically creates a bill request, prevents duplicates, and emits trusted
-- system notification to Cashier.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.request_order_bill(
  p_order_id bigint,
  p_note text DEFAULT 'Bill requested by customer'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_waiter_id uuid;
  v_waiter_role text;
  v_order record;
  v_existing_req record;
  v_new_req_id bigint;
  v_result jsonb;
BEGIN
  v_waiter_id := auth.uid();
  IF v_waiter_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT role INTO v_waiter_role FROM public.profiles WHERE id = v_waiter_id AND is_active = true;
  IF v_waiter_role IS NULL OR v_waiter_role NOT IN ('waiter', 'admin') THEN
    RAISE EXCEPTION 'Only active waiters or administrators can request bills.';
  END IF;

  -- Verify order
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % does not exist.', p_order_id;
  END IF;

  IF v_order.waiter_id <> v_waiter_id AND v_waiter_role <> 'admin' THEN
    RAISE EXCEPTION 'You cannot request a bill for an order registered by another waiter.';
  END IF;

  IF v_order.order_status IN ('cancelled') THEN
    RAISE EXCEPTION 'Cannot request a bill for a cancelled order.';
  END IF;

  IF v_order.payment_status = 'paid' THEN
    RAISE EXCEPTION 'Order is already paid.';
  END IF;

  -- Check for existing pending bill request
  SELECT id INTO v_existing_req
  FROM public.bill_requests
  WHERE order_id = p_order_id AND status = 'pending'
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'A pending bill request already exists for this order.';
  END IF;

  -- Insert bill request
  INSERT INTO public.bill_requests (
    order_id,
    requested_by,
    status,
    request_note,
    created_at
  ) VALUES (
    p_order_id,
    v_waiter_id,
    'pending',
    COALESCE(p_note, 'Bill requested by customer'),
    now()
  )
  RETURNING id INTO v_new_req_id;

  -- Emit trusted system notification for Cashier
  INSERT INTO public.notifications (
    recipient_role,
    order_id,
    title,
    message,
    notification_type,
    is_read,
    created_at
  ) VALUES (
    'cashier',
    p_order_id,
    'Bill Requested',
    'Waiter requested bill for order #' || v_order.order_number,
    'bill_request',
    false,
    now()
  );

  SELECT jsonb_build_object(
    'id', br.id,
    'order_id', br.order_id,
    'requested_by', br.requested_by,
    'status', br.status,
    'request_note', br.request_note,
    'created_at', br.created_at
  ) INTO v_result
  FROM public.bill_requests br
  WHERE br.id = v_new_req_id;

  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.request_order_bill(bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_order_bill(bigint, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. USER EMAIL CONFIRMATION POLICY
-- ----------------------------------------------------------------------------
-- Global auto-confirmation trigger (trigger_auto_confirm_user) has been removed
-- for production security to ensure unrelated accounts are not auto-confirmed.
-- Authorized staff accounts are confirmed explicitly on a per-account basis via
-- the Supabase Admin API in scripts/provision-staff.ts (email_confirm: true).
DROP TRIGGER IF EXISTS trigger_auto_confirm_user ON auth.users;
DROP FUNCTION IF EXISTS public.handle_auto_confirm_user();

-- ----------------------------------------------------------------------------
-- 8. BASELINE RESTAURANT DATA SEED (Idempotent: ON CONFLICT DO NOTHING)
-- ----------------------------------------------------------------------------

-- Settings (Do not overwrite existing production restaurant name, currency, or rates)
INSERT INTO public.restaurant_settings (id, restaurant_name, currency, tax_rate, service_charge_rate)
VALUES (1, 'Sunny Burger', 'ETB', 0.05, 0.02)
ON CONFLICT (id) DO NOTHING;

-- Restaurant Tables (1 to 12)
INSERT INTO public.restaurant_tables (id, table_number, capacity, status, location, is_active)
VALUES
  (1, '1', 4, 'available', 'Main Dining Room', true),
  (2, '2', 2, 'available', 'Main Dining Room', true),
  (3, '3', 6, 'available', 'Main Dining Room', true),
  (4, '4', 4, 'available', 'Main Dining Room', true),
  (5, '5', 8, 'available', 'Main Dining Room', true),
  (6, '6', 2, 'available', 'Main Dining Room', true),
  (7, '7', 4, 'available', 'Terrace', true),
  (8, '8', 4, 'available', 'Terrace', true),
  (9, '9', 6, 'available', 'Terrace', true),
  (10, '10', 2, 'available', 'Terrace', true),
  (11, '11', 4, 'available', 'Terrace', true),
  (12, '12', 4, 'available', 'Terrace', true)
ON CONFLICT (id) DO NOTHING;

-- Menu Categories
INSERT INTO public.menu_categories (id, name, description, display_order, is_active)
VALUES
  (1, 'Burgers', 'Signature handcrafted flame-grilled beef and chicken burgers', 1, true),
  (2, 'Sides', 'Crispy fries, golden onion rings, and fresh sides', 2, true),
  (3, 'Drinks', 'Refreshing chilled beverages, smoothies, and shakes', 3, true)
ON CONFLICT (id) DO NOTHING;

-- Menu Items
INSERT INTO public.menu_items (id, category_id, name, description, price, is_available, image_url)
VALUES
  (1, 1, 'Classic Sunny Burger', 'Juicy beef patty with fresh lettuce, sun-ripened tomatoes, pickles, and our signature sunny sauce.', 320.00, true, '/images/classic-beef-burger-8c71a987-1795288851854.webp'),
  (2, 1, 'Double Cheese Delight', 'Two flame-grilled beef patties layered with melted cheddar cheese, caramelized onions, and smoky BBQ sauce.', 450.00, true, '/images/cheesy-delight-burger-f86026fc-1795288855523.webp'),
  (3, 1, 'Crispy Chicken Burger', 'Crispy golden fried chicken breast topped with fresh shredded lettuce, creamy garlic mayo, and pickles.', 350.00, true, '/images/crispy-chicken-burger-56d11f62-1795288859132.webp'),
  (4, 1, 'Smoky Bacon Burger', 'Premium beef patty stacked with crispy beef bacon, sharp cheddar cheese, and rich barbecue glaze.', 420.00, true, '/images/bacon-burger-2dfc33bf-1795288863673.webp'),
  (5, 1, 'Spicy Jalapeno Burger', 'Flame-grilled patty loaded with fiery jalapenos, pepper jack cheese, and spicy chipotle sauce.', 380.00, true, '/images/spicy-jalapeno-burger-823a073e-1795288867375.webp'),
  (6, 1, 'Garden Veggie Burger', 'Seasoned plant-based vegetable patty with fresh avocado slices, crispy greens, and vegan garlic aioli.', 290.00, true, '/images/veggie-burger-383f9cb9-1795288871616.webp'),
  (7, 2, 'Golden French Fries', 'Hand-cut crispy golden potatoes tossed with sea salt and rosemary seasoning.', 120.00, true, '/images/crispy-fries-8835824c-1795288875510.webp'),
  (8, 2, 'Crispy Onion Rings', 'Thick-cut sweet yellow onion rings battered and fried to golden crunchy perfection.', 150.00, true, '/images/onion-rings-a5c7c2be-1795288879577.webp'),
  (9, 2, 'Loaded Cheese Fries', 'Crispy fries smothered in warm cheddar cheese sauce, jalapenos, and crispy bits.', 220.00, true, '/images/loaded-fries-036daae8-1795288883588.webp'),
  (10, 3, 'Fresh Berry Shake', 'Rich and creamy hand-spun vanilla ice cream blended with sweet fresh strawberries and blueberries.', 180.00, true, '/images/strawberry-shake-963bca04-1795288887968.webp'),
  (11, 3, 'Iced Lemon Mint Tea', 'Freshly brewed black tea infused with crisp mint leaves, lemon juice, and a touch of organic honey.', 90.00, true, '/images/lemon-tea-8bb4eeb6-1795288892404.webp'),
  (12, 3, 'Chilled Coca-Cola', 'Ice-cold refreshing Coca-Cola served with lemon slice and ice cubes.', 60.00, true, '/images/cola-547a8d56-1795288896570.webp')
ON CONFLICT (id) DO NOTHING;

-- Reset sequence counters if needed
SELECT setval(pg_get_serial_sequence('public.restaurant_tables', 'id'), coalesce(max(id), 1)) FROM public.restaurant_tables;
SELECT setval(pg_get_serial_sequence('public.menu_categories', 'id'), coalesce(max(id), 1)) FROM public.menu_categories;
SELECT setval(pg_get_serial_sequence('public.menu_items', 'id'), coalesce(max(id), 1)) FROM public.menu_items;
SELECT setval('public.order_number_seq', GREATEST(coalesce((SELECT MAX(CASE WHEN order_number ~ '^SB-[0-9]+$' THEN substring(order_number from 4)::bigint ELSE 0 END) FROM public.orders), 1000), 1000), true);
