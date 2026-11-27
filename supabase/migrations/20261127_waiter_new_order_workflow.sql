-- ============================================================================
-- SUNNY BURGER — ADDITIVE MIGRATION: Waiter New Order Workflow Refinement
-- File: supabase/migrations/20261127_waiter_new_order_workflow.sql
-- ============================================================================
-- Purpose:
-- 1. Safely expose active waiter display names and IDs for the shared-tablet
--    dropdown without exposing email addresses, phone numbers, or other sensitive
--    profile fields, restricted strictly to authorized staff roles.
-- 2. Refactor create_waiter_order RPC to:
--    - Preserve the original signature parameter order:
--      (p_order_type text, p_table_id bigint, p_items jsonb, p_notes text DEFAULT '', p_waiter_id uuid DEFAULT NULL)
--    - Prevent function overloading by safely dropping legacy variants
--    - Enforce check constraint ck_dine_in_requires_table (table required for dine_in, null for takeaway)
--    - Use deterministic single price snapshot with FOR SHARE row locking on menu_items
--    - Restore notifications for chef, cashier, and admin
-- 3. Defend sequence privileges without granting unnecessary permissions to authenticated.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. DROP BROAD TABLE POLICY ON public.profiles
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "profiles_select_active_waiters" ON public.profiles;

-- ----------------------------------------------------------------------------
-- 2. SECURE RPC FUNCTION: get_active_waiters()
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_active_waiters()
RETURNS TABLE (
  id uuid,
  full_name text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Restrict access strictly to authorized staff roles
  IF public.current_user_role() NOT IN ('waiter', 'cashier', 'chef', 'admin') THEN
    RAISE EXCEPTION 'Access denied. Only authorized staff can view active waiter list.';
  END IF;

  RETURN QUERY
  SELECT p.id, p.full_name
  FROM public.profiles p
  WHERE p.role = 'waiter'
    AND p.is_active = true
  ORDER BY p.full_name ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_active_waiters() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_active_waiters() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_active_waiters() TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. SECURE BARRIER VIEW: active_waiters
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.active_waiters
WITH (security_barrier = true) AS
  SELECT p.id, p.full_name
  FROM public.profiles p
  WHERE p.role = 'waiter'
    AND p.is_active = true
    AND public.current_user_role() IN ('waiter', 'cashier', 'chef', 'admin');

REVOKE ALL ON public.active_waiters FROM PUBLIC;
REVOKE ALL ON public.active_waiters FROM anon;
GRANT SELECT ON public.active_waiters TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. SEQUENCE PRIVILEGES DEFENSE-IN-DEPTH
-- ----------------------------------------------------------------------------
-- Ensure sequence exists with START WITH 10000 if not already created.
-- Preserves existing sequence on MAIN without resetting or altering.
CREATE SEQUENCE IF NOT EXISTS public.order_number_seq START WITH 10000;

-- Callers do not need direct USAGE/SELECT permissions on the sequence because
-- create_waiter_order is a SECURITY DEFINER function executing as owner (postgres).
-- Revoke direct permissions from authenticated and PUBLIC to prevent manual sequence exhaustion.
REVOKE ALL ON SEQUENCE public.order_number_seq FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. SAFELY DROP LEGACY OR OVERLOADED create_waiter_order VARIANTS
-- ----------------------------------------------------------------------------
-- In PostgreSQL, altering argument types or counts creates a new overload rather than
-- replacing the function. To prevent signature ambiguity and guarantee clean replacement:
DROP FUNCTION IF EXISTS public.create_waiter_order(text, bigint, jsonb, text);
DROP FUNCTION IF EXISTS public.create_waiter_order(text, jsonb, text, bigint, uuid);
DROP FUNCTION IF EXISTS public.create_waiter_order(text, bigint, jsonb, text, uuid);

-- ----------------------------------------------------------------------------
-- 6. AUTHORITATIVE RPC: create_waiter_order
-- ----------------------------------------------------------------------------
-- Preserves original signature parameter order:
--   p_order_type text, p_table_id bigint, p_items jsonb, p_notes text, p_waiter_id uuid
CREATE OR REPLACE FUNCTION public.create_waiter_order(
  p_order_type text,
  p_table_id bigint,
  p_items jsonb,
  p_notes text DEFAULT '',
  p_waiter_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_waiter_id uuid;
  v_caller_role text;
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
  v_line_total numeric(12,2) := 0;
  v_snapshotted_items jsonb := '[]'::jsonb;
  v_snap record;
BEGIN
  -- 1. Identify and authenticate caller
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT role INTO v_caller_role FROM public.profiles WHERE id = auth.uid() AND is_active = true;
  IF v_caller_role IS NULL OR v_caller_role NOT IN ('waiter', 'admin') THEN
    RAISE EXCEPTION 'Only active waiters or administrators can register customer orders.';
  END IF;

  -- Default order waiter to authenticated session user
  v_waiter_id := auth.uid();

  -- If a specific waiter was selected on the shared tablet, verify they are an active waiter
  IF p_waiter_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = p_waiter_id AND role = 'waiter' AND is_active = true
    ) THEN
      v_waiter_id := p_waiter_id;
    ELSE
      RAISE EXCEPTION 'Selected waiter profile is invalid or inactive.';
    END IF;
  END IF;

  -- 2. Validate order type and items
  IF p_order_type NOT IN ('dine_in', 'takeaway') THEN
    RAISE EXCEPTION 'Invalid order type: %', p_order_type;
  END IF;

  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Order must contain at least one item.';
  END IF;

  -- 3. Table locking and validation enforcing constraint ck_dine_in_requires_table
  IF p_order_type = 'dine_in' THEN
    IF p_table_id IS NULL THEN
      RAISE EXCEPTION 'A valid dining table must be selected for dine-in orders.';
    END IF;

    -- Row-level lock on table to prevent concurrent assignment race condition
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

  -- 4. Row-Locking & Single-Price-Snapshot Strategy:
  -- Lock all distinct referenced menu item rows ordered by primary key to prevent deadlocks.
  PERFORM mi.id
  FROM public.menu_items mi
  WHERE mi.id IN (
    SELECT DISTINCT (x.item->>'menu_item_id')::bigint
    FROM jsonb_array_elements(p_items) AS x(item)
    WHERE x.item ? 'menu_item_id'
  )
  ORDER BY mi.id
  FOR SHARE;

  -- Read menu items ONCE, validate availability, calculate totals, and preserve exact snapshot
  FOR v_item IN SELECT * FROM jsonb_to_recordset(p_items) AS x(
    menu_item_id bigint,
    quantity integer,
    special_instructions text
  )
  LOOP
    IF v_item.quantity IS NULL OR v_item.quantity <= 0 THEN
      RAISE EXCEPTION 'Item quantity must be greater than zero.';
    END IF;

    SELECT id, name, price, is_available
    INTO v_menu_item
    FROM public.menu_items
    WHERE id = v_item.menu_item_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Menu item ID % does not exist.', v_item.menu_item_id;
    END IF;

    IF NOT v_menu_item.is_available THEN
      RAISE EXCEPTION 'Menu item "%" is currently unavailable.', v_menu_item.name;
    END IF;

    v_line_total := round(v_menu_item.price * v_item.quantity, 2);
    v_subtotal := v_subtotal + v_line_total;
    v_item_count := v_item_count + v_item.quantity;

    -- Store snapshotted item with authoritative name, unit_price, line_total
    v_snapshotted_items := v_snapshotted_items || jsonb_build_object(
      'menu_item_id', v_menu_item.id,
      'item_name', v_menu_item.name,
      'unit_price', v_menu_item.price,
      'quantity', v_item.quantity,
      'line_total', v_line_total,
      'special_instructions', v_item.special_instructions
    );
  END LOOP;

  -- 5. Read tax & service charge rates from restaurant_settings
  SELECT COALESCE(tax_rate, 0), COALESCE(service_charge_rate, 0)
  INTO v_tax_rate, v_service_charge_rate
  FROM public.restaurant_settings
  WHERE id = 1;

  v_tax_amount := round(v_subtotal * v_tax_rate, 2);
  v_service_charge := round(v_subtotal * v_service_charge_rate, 2);
  v_total_amount := v_subtotal + v_tax_amount + v_service_charge;

  -- 6. Generate unique reference number using dedicated PostgreSQL sequence
  LOOP
    v_seq_val := nextval('public.order_number_seq');
    v_order_number := 'SB-' || CASE 
      WHEN v_seq_val < 10000 THEN lpad(v_seq_val::text, 4, '0')
      ELSE v_seq_val::text
    END;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.orders WHERE order_number = v_order_number);
  END LOOP;

  -- 7. Insert order master record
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
    p_order_type::public.order_type,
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
  ) RETURNING id INTO v_new_order_id;

  -- 8. Insert order items strictly from the preserved in-memory snapshot
  FOR v_snap IN SELECT * FROM jsonb_to_recordset(v_snapshotted_items) AS s(
    menu_item_id bigint,
    item_name text,
    unit_price numeric(12,2),
    quantity integer,
    line_total numeric(12,2),
    special_instructions text
  )
  LOOP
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
      v_snap.menu_item_id,
      v_snap.item_name,
      v_snap.quantity,
      v_snap.unit_price,
      v_snap.line_total,
      v_snap.special_instructions,
      now()
    );
  END LOOP;

  -- 9. Record initial status history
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

  -- 10. Insert notifications for Chef, Cashier, and Admin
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
  ),
  (
    'admin',
    v_new_order_id,
    'New Order Created',
    'Order ' || v_order_number || ' (' || p_order_type || ') registered by staff. Total: ETB ' || v_total_amount || '.',
    'new_order',
    false,
    now()
  );

  -- 11. Return full created order object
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

-- ----------------------------------------------------------------------------
-- 7. PERMISSIONS & PRIVILEGES
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.create_waiter_order(text, bigint, jsonb, text, uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.create_waiter_order(text, bigint, jsonb, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_waiter_order(text, bigint, jsonb, text, uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.create_waiter_order(text, bigint, jsonb, text, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.create_waiter_order(text, bigint, jsonb, text, uuid) TO authenticated;
