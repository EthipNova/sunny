-- Migration: 20261129_waiter_history_and_attribution.sql
-- Description: Adds waiter-name attribution to public.orders, read RPCs for waiter order history and detail,
--              replaces create_waiter_order with a 6-argument signature, and introduces add_items_to_waiter_order.
-- Assumptions: Live Supabase database facts from Revision 2 (orders has RLS on with 0 policies,
--              order_items.line_total is GENERATED ALWAYS, notifications enforces ck_notification_recipient).
-- Rollback: See supabase/rollbacks/20261129_rollback_waiter_history_and_attribution.sql

BEGIN;

-- 1. Idempotently add waiter_name column to public.orders
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS waiter_name text;

-- 2. Idempotently add check constraint on waiter_name (1 to 60 non-empty characters or NULL)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'orders_waiter_name_check'
  ) THEN
    ALTER TABLE public.orders ADD CONSTRAINT orders_waiter_name_check
      CHECK (waiter_name IS NULL OR (length(trim(waiter_name)) > 0 AND length(trim(waiter_name)) <= 60));
  END IF;
END $$;

-- 3. Replace public.create_waiter_order
-- Drop older 5-argument version to prevent ambiguous overloads
DROP FUNCTION IF EXISTS public.create_waiter_order(text, bigint, jsonb, text, uuid);

CREATE OR REPLACE FUNCTION public.create_waiter_order(
  p_order_type text,
  p_table_id bigint,
  p_items jsonb,
  p_notes text DEFAULT ''::text,
  p_waiter_id uuid DEFAULT NULL::uuid,
  p_waiter_name text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_caller_id uuid;
  v_caller_role text;
  v_waiter_id uuid;
  v_clean_name text;
  v_existing_spelling text;
  v_seq_val bigint;
  v_order_number text;
  v_new_order_id bigint;
  v_tax_rate numeric(5,4);
  v_service_charge_rate numeric(5,4);
  v_tax_amount numeric(10,2) := 0;
  v_service_charge numeric(10,2) := 0;
  v_subtotal numeric(10,2) := 0;
  v_total_amount numeric(10,2) := 0;
  v_item record;
  v_menu_item record;
  v_snap record;
  v_line_total numeric(10,2);
  v_item_count int := 0;
  v_snapshotted_items jsonb := '[]'::jsonb;
  v_result jsonb;
BEGIN
  -- 1. Caller Authentication
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to create orders.';
  END IF;

  -- 2. Caller Authorization (Waiters and Admins via profiles)
  SELECT role INTO v_caller_role
  FROM public.profiles
  WHERE id = v_caller_id AND is_active = true;

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('waiter', 'admin') THEN
    RAISE EXCEPTION 'Access denied. Only active waiters or administrators may place orders.';
  END IF;

  -- 3. Resolve & Validate Waiter Attribution
  IF v_caller_role = 'waiter' THEN
    -- Waiters are strictly assigned to their own authenticated profile
    IF p_waiter_id IS NOT NULL AND p_waiter_id <> v_caller_id THEN
      RAISE EXCEPTION 'Waiters cannot assign orders to another staff profile.';
    END IF;
    v_waiter_id := v_caller_id;
  ELSE
    -- Admin callers must specify a valid active waiter
    IF p_waiter_id IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = p_waiter_id AND role = 'waiter' AND is_active = true
      ) THEN
        RAISE EXCEPTION 'Assigned waiter profile does not exist or is inactive.';
      END IF;
      v_waiter_id := p_waiter_id;
    ELSE
      RAISE EXCEPTION 'A valid active waiter must be specified for order attribution.';
    END IF;
  END IF;

  -- 4. Validate and Normalize Waiter Name
  v_clean_name := regexp_replace(trim(COALESCE(p_waiter_name, '')), '\s+', ' ', 'g');
  IF length(v_clean_name) < 1 OR length(v_clean_name) > 60 THEN
    RAISE EXCEPTION 'A valid waiter name between 1 and 60 characters is required.';
  END IF;

  IF lower(v_clean_name) = 'not recorded' THEN
    RAISE EXCEPTION 'The waiter name "Not recorded" is reserved and cannot be used.';
  END IF;

  -- Deterministic canonicalization to existing spelling (ordered by id)
  SELECT o.waiter_name INTO v_existing_spelling
  FROM public.orders o
  WHERE o.waiter_name IS NOT NULL AND lower(trim(o.waiter_name)) = lower(v_clean_name)
  ORDER BY o.id ASC
  LIMIT 1;

  IF v_existing_spelling IS NOT NULL THEN
    v_clean_name := v_existing_spelling;
  END IF;

  -- 5. Validate Order Type
  IF p_order_type NOT IN ('dine_in', 'takeaway') THEN
    RAISE EXCEPTION 'Invalid order type: %', p_order_type;
  END IF;

  -- 6. Table requirement normalized to NULL (no physical tables assigned in this workflow)
  p_table_id := NULL;

  -- 7. Validate Items Payload
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Order must contain at least one item.';
  END IF;

  -- 8. Lock candidate menu items deterministically to prevent deadlocks and concurrent pricing changes
  PERFORM mi.id
  FROM public.menu_items mi
  WHERE mi.id IN (
    SELECT DISTINCT (x.item->>'menu_item_id')::bigint
    FROM jsonb_array_elements(p_items) AS x(item)
    WHERE x.item ? 'menu_item_id'
  )
  ORDER BY mi.id
  FOR SHARE;

  -- 9. Authoritative pricing, availability check, and snapshot generation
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

    v_snapshotted_items := v_snapshotted_items || jsonb_build_object(
      'menu_item_id', v_menu_item.id,
      'item_name', v_menu_item.name,
      'unit_price', v_menu_item.price,
      'quantity', v_item.quantity,
      'line_total', v_line_total,
      'special_instructions', COALESCE(v_item.special_instructions, '')
    );
  END LOOP;

  -- 10. Fetch tax & service charge rates from restaurant_settings (id = 1)
  SELECT tax_rate, service_charge_rate
  INTO v_tax_rate, v_service_charge_rate
  FROM public.restaurant_settings
  WHERE id = 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Restaurant settings record (id = 1) is missing.';
  END IF;

  IF v_tax_rate IS NULL OR v_service_charge_rate IS NULL THEN
    RAISE EXCEPTION 'Restaurant settings tax_rate and service_charge_rate must be configured.';
  END IF;

  v_tax_amount := round(v_subtotal * v_tax_rate, 2);
  v_service_charge := round(v_subtotal * v_service_charge_rate, 2);
  v_total_amount := v_subtotal + v_tax_amount + v_service_charge;

  -- 11. Generate unique reference number using sequence
  LOOP
    v_seq_val := nextval('public.order_number_seq');
    v_order_number := 'SB-' || CASE 
      WHEN v_seq_val < 10000 THEN lpad(v_seq_val::text, 4, '0')
      ELSE v_seq_val::text
    END;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.orders WHERE order_number = v_order_number);
  END LOOP;

  -- 12. Insert order master record with waiter_name
  INSERT INTO public.orders (
    order_number,
    table_id,
    waiter_id,
    waiter_name,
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
    NULL,
    v_waiter_id,
    v_clean_name,
    p_order_type,
    'placed',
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

  -- 13. Insert order items (line_total is GENERATED ALWAYS AS ((quantity)::numeric * unit_price))
  FOR v_snap IN SELECT * FROM jsonb_to_recordset(v_snapshotted_items) AS s(
    menu_item_id bigint,
    item_name text,
    unit_price numeric(10,2),
    quantity integer,
    line_total numeric(10,2),
    special_instructions text
  )
  LOOP
    INSERT INTO public.order_items (
      order_id,
      menu_item_id,
      item_name,
      quantity,
      unit_price,
      special_instructions,
      created_at
    ) VALUES (
      v_new_order_id,
      v_snap.menu_item_id,
      v_snap.item_name,
      v_snap.quantity,
      v_snap.unit_price,
      v_snap.special_instructions,
      now()
    );
  END LOOP;

  -- 14. Record initial status history with waiter name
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
    'placed',
    v_waiter_id,
    'Order created via Waiter Module (recorded by ' || v_clean_name || ')',
    now()
  );

  -- 15. Insert notifications for Chef, Cashier, and Admin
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
    'Order ' || v_order_number || ' (' || p_order_type || ') registered by ' || v_clean_name || '. Total: ETB ' || v_total_amount || '.',
    'new_order',
    false,
    now()
  );

  -- 16. Return created order JSON
  SELECT jsonb_build_object(
    'id', o.id,
    'order_id', o.id,
    'order_number', o.order_number,
    'table_id', o.table_id,
    'waiter_id', o.waiter_id,
    'waiter_name', o.waiter_name,
    'order_type', o.order_type,
    'order_status', o.order_status,
    'payment_status', o.payment_status,
    'subtotal', o.subtotal,
    'tax_amount', o.tax_amount,
    'service_charge', o.service_charge,
    'total_amount', o.total_amount,
    'notes', o.notes,
    'created_at', o.created_at
  ) INTO v_result
  FROM public.orders o
  WHERE o.id = v_new_order_id;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_waiter_order(text, bigint, jsonb, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_waiter_order(text, bigint, jsonb, text, uuid, text) TO authenticated;

-- 4. Function: public.get_distinct_waiter_names
CREATE OR REPLACE FUNCTION public.get_distinct_waiter_names()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $function$
DECLARE
  v_caller_id uuid;
  v_caller_role text;
  v_result jsonb;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT role INTO v_caller_role
  FROM public.profiles
  WHERE id = v_caller_id AND is_active = true;

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('waiter', 'admin') THEN
    RAISE EXCEPTION 'Access denied. Only active waiters or administrators may access waiter names.';
  END IF;

  IF v_caller_role = 'admin' THEN
    SELECT COALESCE(jsonb_agg(sub.name ORDER BY sub.name ASC), '[]'::jsonb)
    INTO v_result
    FROM (
      SELECT DISTINCT trim(waiter_name) AS name
      FROM public.orders
      WHERE waiter_name IS NOT NULL AND length(trim(waiter_name)) > 0
    ) sub;
  ELSE
    SELECT COALESCE(jsonb_agg(sub.name ORDER BY sub.name ASC), '[]'::jsonb)
    INTO v_result
    FROM (
      SELECT DISTINCT trim(waiter_name) AS name
      FROM public.orders
      WHERE waiter_id = v_caller_id
        AND waiter_name IS NOT NULL
        AND length(trim(waiter_name)) > 0
    ) sub;
  END IF;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_distinct_waiter_names() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_distinct_waiter_names() TO authenticated;

-- 5. Function: public.get_waiter_order_history_page
CREATE OR REPLACE FUNCTION public.get_waiter_order_history_page(
  p_waiter_name text DEFAULT NULL,
  p_order_type text DEFAULT NULL,
  p_order_status text DEFAULT NULL,
  p_start_time timestamptz DEFAULT NULL,
  p_end_time timestamptz DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $function$
DECLARE
  v_caller_id uuid;
  v_caller_role text;
  v_limit integer;
  v_offset integer;
  v_search text;
  v_total_count bigint;
  v_orders jsonb;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT role INTO v_caller_role
  FROM public.profiles
  WHERE id = v_caller_id AND is_active = true;

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('waiter', 'admin') THEN
    RAISE EXCEPTION 'Access denied. Only active waiters or administrators may view order history.';
  END IF;

  -- Validate filter values against domain allowlists
  IF p_order_type IS NOT NULL AND p_order_type NOT IN ('dine_in', 'takeaway') THEN
    RAISE EXCEPTION 'Invalid order_type filter: %', p_order_type;
  END IF;

  IF p_order_status IS NOT NULL AND p_order_status NOT IN ('placed', 'accepted', 'preparing', 'ready', 'served', 'cancelled') THEN
    RAISE EXCEPTION 'Invalid order_status filter: %', p_order_status;
  END IF;

  v_limit := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
  v_offset := GREATEST(COALESCE(p_offset, 0), 0);

  IF p_search IS NOT NULL AND length(trim(p_search)) > 0 THEN
    -- Escape backslash, percent, and underscore to prevent ILIKE wildcard injection
    v_search := replace(replace(replace(trim(p_search), '\', '\\'), '%', '\%'), '_', '\_');
  ELSE
    v_search := NULL;
  END IF;

  -- Calculate total filtered count
  SELECT count(*) INTO v_total_count
  FROM public.orders o
  WHERE (v_caller_role = 'admin' OR o.waiter_id = v_caller_id)
    AND (
      p_waiter_name IS NULL
      OR (p_waiter_name = 'Not recorded' AND o.waiter_name IS NULL)
      OR (p_waiter_name <> 'Not recorded' AND trim(o.waiter_name) = trim(p_waiter_name))
    )
    AND (p_order_type IS NULL OR o.order_type = p_order_type)
    AND (p_order_status IS NULL OR o.order_status = p_order_status)
    AND (p_start_time IS NULL OR o.created_at >= p_start_time)
    AND (p_end_time IS NULL OR o.created_at < p_end_time)
    AND (v_search IS NULL OR o.order_number ILIKE ('%' || v_search || '%') ESCAPE '\');

  -- Fetch page of orders with item counts
  SELECT COALESCE(jsonb_agg(sub.order_obj), '[]'::jsonb)
  INTO v_orders
  FROM (
    SELECT jsonb_build_object(
      'id', o.id,
      'order_number', o.order_number,
      'order_type', o.order_type,
      'order_status', o.order_status,
      'payment_status', o.payment_status,
      'waiter_id', o.waiter_id,
      'waiter_name', o.waiter_name,
      'total_amount', o.total_amount,
      'subtotal', o.subtotal,
      'created_at', o.created_at,
      'item_count', COALESCE((
        SELECT sum(oi.quantity)::int
        FROM public.order_items oi
        WHERE oi.order_id = o.id
      ), 0)
    ) AS order_obj
    FROM public.orders o
    WHERE (v_caller_role = 'admin' OR o.waiter_id = v_caller_id)
      AND (
        p_waiter_name IS NULL
        OR (p_waiter_name = 'Not recorded' AND o.waiter_name IS NULL)
        OR (p_waiter_name <> 'Not recorded' AND trim(o.waiter_name) = trim(p_waiter_name))
      )
      AND (p_order_type IS NULL OR o.order_type = p_order_type)
      AND (p_order_status IS NULL OR o.order_status = p_order_status)
      AND (p_start_time IS NULL OR o.created_at >= p_start_time)
      AND (p_end_time IS NULL OR o.created_at < p_end_time)
      AND (v_search IS NULL OR o.order_number ILIKE ('%' || v_search || '%') ESCAPE '\')
    ORDER BY o.created_at DESC, o.id DESC
    LIMIT v_limit OFFSET v_offset
  ) sub;

  RETURN jsonb_build_object(
    'total_count', v_total_count,
    'limit', v_limit,
    'offset', v_offset,
    'orders', v_orders
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_waiter_order_history_page(text, text, text, timestamptz, timestamptz, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_waiter_order_history_page(text, text, text, timestamptz, timestamptz, text, integer, integer) TO authenticated;

-- 6. Function: public.get_waiter_order_detail
CREATE OR REPLACE FUNCTION public.get_waiter_order_detail(
  p_order_id bigint
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $function$
DECLARE
  v_caller_id uuid;
  v_caller_role text;
  v_order record;
  v_items jsonb;
  v_status_history jsonb;
  v_audit_logs jsonb;
  v_has_pending_bill_request boolean := false;
  v_has_approved_bill_request boolean := false;
  v_bill_exists boolean := false;
  v_can_add boolean := true;
  v_reason text := NULL;
  v_current_items_subtotal numeric(10,2) := 0;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT role INTO v_caller_role
  FROM public.profiles
  WHERE id = v_caller_id AND is_active = true;

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('waiter', 'admin') THEN
    RAISE EXCEPTION 'Access denied. Only active waiters or administrators may view order details.';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order ID % not found.', p_order_id;
  END IF;

  IF v_caller_role = 'waiter' AND v_order.waiter_id <> v_caller_id THEN
    RAISE EXCEPTION 'Access denied: you can only view your own orders.';
  END IF;

  -- Fetch items
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', oi.id,
    'menu_item_id', oi.menu_item_id,
    'item_name', oi.item_name,
    'quantity', oi.quantity,
    'unit_price', oi.unit_price,
    'line_total', oi.line_total,
    'special_instructions', oi.special_instructions,
    'created_at', oi.created_at
  ) ORDER BY oi.id ASC), '[]'::jsonb)
  INTO v_items
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id;

  -- Fetch status history
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', h.id,
    'previous_status', h.previous_status,
    'new_status', h.new_status,
    'changed_by', h.changed_by,
    'notes', h.notes,
    'changed_at', h.changed_at
  ) ORDER BY h.changed_at ASC, h.id ASC), '[]'::jsonb)
  INTO v_status_history
  FROM public.order_status_history h
  WHERE h.order_id = p_order_id;

  -- Fetch audit logs for item additions
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', a.id,
    'action', a.action,
    'user_id', a.user_id,
    'old_values', a.old_values,
    'new_values', a.new_values,
    'created_at', a.created_at
  ) ORDER BY a.created_at ASC, a.id ASC), '[]'::jsonb)
  INTO v_audit_logs
  FROM public.audit_logs a
  WHERE a.table_name = 'orders' AND a.record_id = p_order_id::text;

  -- Evaluate bill state
  SELECT EXISTS (
    SELECT 1 FROM public.bill_requests
    WHERE order_id = p_order_id AND status = 'pending'
  ) INTO v_has_pending_bill_request;

  SELECT EXISTS (
    SELECT 1 FROM public.bill_requests
    WHERE order_id = p_order_id AND status = 'approved'
  ) INTO v_has_approved_bill_request;

  SELECT EXISTS (
    SELECT 1 FROM public.bills
    WHERE order_id = p_order_id
  ) INTO v_bill_exists;

  -- Subtotal consistency check
  SELECT COALESCE(SUM(line_total), 0) INTO v_current_items_subtotal
  FROM public.order_items
  WHERE order_id = p_order_id;

  -- Compute can_add_items and reason
  IF v_order.order_status <> 'placed' THEN
    v_can_add := false;
    v_reason := 'Order is already ' || v_order.order_status || '. Items can only be added to placed orders.';
  ELSIF v_order.payment_status <> 'unpaid' THEN
    v_can_add := false;
    v_reason := 'Order has payment status ' || v_order.payment_status || '. Items can only be added to unpaid orders.';
  ELSIF v_order.discount_amount <> 0 THEN
    v_can_add := false;
    v_reason := 'Order has an applied discount (ETB ' || v_order.discount_amount || '). Modifications must be handled by cashier.';
  ELSIF v_order.subtotal <> v_current_items_subtotal THEN
    v_can_add := false;
    v_reason := 'Order subtotal (ETB ' || v_order.subtotal || ') does not match line items total (ETB ' || v_current_items_subtotal || '). Inconsistent order cannot be modified.';
  ELSIF v_has_pending_bill_request OR v_has_approved_bill_request THEN
    v_can_add := false;
    v_reason := 'A bill request is pending or approved for this order. Please contact the cashier.';
  ELSIF v_bill_exists THEN
    v_can_add := false;
    v_reason := 'A bill has already been created for this order. Please contact the cashier.';
  ELSE
    v_can_add := true;
    v_reason := NULL;
  END IF;

  RETURN jsonb_build_object(
    'order', jsonb_build_object(
      'id', v_order.id,
      'order_number', v_order.order_number,
      'order_type', v_order.order_type,
      'order_status', v_order.order_status,
      'payment_status', v_order.payment_status,
      'waiter_id', v_order.waiter_id,
      'waiter_name', v_order.waiter_name,
      'notes', v_order.notes,
      'subtotal', v_order.subtotal,
      'discount_amount', v_order.discount_amount,
      'tax_amount', v_order.tax_amount,
      'service_charge', v_order.service_charge,
      'total_amount', v_order.total_amount,
      'created_at', v_order.created_at,
      'updated_at', v_order.updated_at
    ),
    'items', v_items,
    'status_history', v_status_history,
    'audit_entries', v_audit_logs,
    'bill_state', jsonb_build_object(
      'has_pending_bill_request', v_has_pending_bill_request,
      'has_approved_bill_request', v_has_approved_bill_request,
      'bill_exists', v_bill_exists,
      'bill_requested_or_issued', (v_has_pending_bill_request OR v_has_approved_bill_request OR v_bill_exists)
    ),
    'can_add_items', v_can_add,
    'can_add_items_reason', v_reason
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_waiter_order_detail(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_waiter_order_detail(bigint) TO authenticated;

-- 7. Function: public.add_items_to_waiter_order
CREATE OR REPLACE FUNCTION public.add_items_to_waiter_order(
  p_order_id bigint,
  p_items jsonb,
  p_waiter_name text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $function$
DECLARE
  v_caller_id uuid;
  v_caller_role text;
  v_order record;
  v_clean_name text;
  v_current_items_subtotal numeric(10,2) := 0;
  v_tax_rate numeric(5,4);
  v_service_charge_rate numeric(5,4);
  v_new_subtotal numeric(10,2) := 0;
  v_new_tax numeric(10,2) := 0;
  v_new_service_charge numeric(10,2) := 0;
  v_new_total numeric(10,2) := 0;
  v_item record;
  v_menu_item record;
  v_snap record;
  v_line_total numeric(10,2);
  v_added_count int := 0;
  v_snapshotted_items jsonb := '[]'::jsonb;
  v_result jsonb;
BEGIN
  -- 1. Caller Authentication
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  -- 2. Caller Authorization
  SELECT role INTO v_caller_role
  FROM public.profiles
  WHERE id = v_caller_id AND is_active = true;

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('waiter', 'admin') THEN
    RAISE EXCEPTION 'Access denied. Only active waiters or administrators may add items.';
  END IF;

  -- 3. Validate Items Payload
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Must provide at least one item to add.';
  END IF;

  -- 4. Validate Waiter Name for attribution
  v_clean_name := regexp_replace(trim(COALESCE(p_waiter_name, '')), '\s+', ' ', 'g');
  IF length(v_clean_name) < 1 OR length(v_clean_name) > 60 THEN
    RAISE EXCEPTION 'A valid waiter name between 1 and 60 characters is required.';
  END IF;

  IF lower(v_clean_name) = 'not recorded' THEN
    RAISE EXCEPTION 'The waiter name "Not recorded" is reserved and cannot be used.';
  END IF;

  -- 5. Lock order row FOR UPDATE
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order ID % does not exist.', p_order_id;
  END IF;

  -- 6. Ownership Verification
  IF v_caller_role = 'waiter' AND v_order.waiter_id <> v_caller_id THEN
    RAISE EXCEPTION 'Access denied: you can only add items to your own orders.';
  END IF;

  -- 7. Guard: Status must be placed
  IF v_order.order_status <> 'placed' THEN
    RAISE EXCEPTION 'Items can only be added while order status is placed. Current status is %.', v_order.order_status;
  END IF;

  -- 8. Guard: Payment status must be unpaid
  IF v_order.payment_status <> 'unpaid' THEN
    RAISE EXCEPTION 'Items can only be added to unpaid orders. Current payment status is %.', v_order.payment_status;
  END IF;

  -- 9. Guard: Discount amount must be zero
  IF v_order.discount_amount <> 0 THEN
    RAISE EXCEPTION 'Cannot add items to an order with an active discount (ETB %). Please contact cashier.', v_order.discount_amount;
  END IF;

  -- 10. Guard: Subtotal consistency check
  SELECT COALESCE(SUM(line_total), 0) INTO v_current_items_subtotal
  FROM public.order_items
  WHERE order_id = p_order_id;

  IF v_order.subtotal <> v_current_items_subtotal THEN
    RAISE EXCEPTION 'Order subtotal (ETB %) does not match current line items total (ETB %). Inconsistent order cannot be modified.', v_order.subtotal, v_current_items_subtotal;
  END IF;

  -- 11. Guard: Bill requests (pending or approved block addition)
  IF EXISTS (
    SELECT 1 FROM public.bill_requests
    WHERE order_id = p_order_id AND status IN ('pending', 'approved')
  ) THEN
    RAISE EXCEPTION 'A bill request is pending or approved for this order. Please contact the cashier.';
  END IF;

  -- 12. Guard: Any bill record blocks addition
  IF EXISTS (
    SELECT 1 FROM public.bills
    WHERE order_id = p_order_id
  ) THEN
    RAISE EXCEPTION 'A bill has already been created for this order. Please contact the cashier.';
  END IF;

  -- 13. Lock candidate menu items in deterministic key order FOR SHARE
  PERFORM mi.id
  FROM public.menu_items mi
  WHERE mi.id IN (
    SELECT DISTINCT (x.item->>'menu_item_id')::bigint
    FROM jsonb_array_elements(p_items) AS x(item)
    WHERE x.item ? 'menu_item_id'
  )
  ORDER BY mi.id
  FOR SHARE;

  -- 14. Validate each item to add and build in-memory snapshot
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
    v_added_count := v_added_count + v_item.quantity;

    v_snapshotted_items := v_snapshotted_items || jsonb_build_object(
      'menu_item_id', v_menu_item.id,
      'item_name', v_menu_item.name,
      'unit_price', v_menu_item.price,
      'quantity', v_item.quantity,
      'line_total', v_line_total,
      'special_instructions', COALESCE(v_item.special_instructions, '')
    );
  END LOOP;

  -- 15. Insert added items into public.order_items (line_total is GENERATED ALWAYS)
  FOR v_snap IN SELECT * FROM jsonb_to_recordset(v_snapshotted_items) AS s(
    menu_item_id bigint,
    item_name text,
    unit_price numeric(10,2),
    quantity integer,
    line_total numeric(10,2),
    special_instructions text
  )
  LOOP
    INSERT INTO public.order_items (
      order_id,
      menu_item_id,
      item_name,
      quantity,
      unit_price,
      special_instructions,
      created_at
    ) VALUES (
      p_order_id,
      v_snap.menu_item_id,
      v_snap.item_name,
      v_snap.quantity,
      v_snap.unit_price,
      v_snap.special_instructions,
      now()
    );
  END LOOP;

  -- 16. Recalculate totals from sum of all line items
  SELECT COALESCE(SUM(line_total), 0) INTO v_new_subtotal
  FROM public.order_items
  WHERE order_id = p_order_id;

  SELECT tax_rate, service_charge_rate
  INTO v_tax_rate, v_service_charge_rate
  FROM public.restaurant_settings
  WHERE id = 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Restaurant settings record (id = 1) is missing.';
  END IF;

  IF v_tax_rate IS NULL OR v_service_charge_rate IS NULL THEN
    RAISE EXCEPTION 'Restaurant settings tax_rate and service_charge_rate must be configured.';
  END IF;

  v_new_tax := round(v_new_subtotal * v_tax_rate, 2);
  v_new_service_charge := round(v_new_subtotal * v_service_charge_rate, 2);
  v_new_total := v_new_subtotal + v_new_tax + v_new_service_charge;

  -- 17. Update orders master record (do NOT overwrite orders.waiter_name)
  UPDATE public.orders
  SET subtotal = v_new_subtotal,
      tax_amount = v_new_tax,
      service_charge = v_new_service_charge,
      total_amount = v_new_total,
      updated_at = now()
  WHERE id = p_order_id;

  -- 18. Log addition in public.audit_logs
  INSERT INTO public.audit_logs (
    user_id,
    action,
    table_name,
    record_id,
    old_values,
    new_values,
    created_at
  ) VALUES (
    v_caller_id,
    'add_items',
    'orders',
    p_order_id::text,
    jsonb_build_object(
      'subtotal', v_order.subtotal,
      'tax_amount', v_order.tax_amount,
      'service_charge', v_order.service_charge,
      'total_amount', v_order.total_amount,
      'tax_rate', v_tax_rate,
      'service_charge_rate', v_service_charge_rate
    ),
    jsonb_build_object(
      'added_by_name', v_clean_name,
      'added_items', v_snapshotted_items,
      'subtotal', v_new_subtotal,
      'tax_amount', v_new_tax,
      'service_charge', v_new_service_charge,
      'total_amount', v_new_total,
      'tax_rate', v_tax_rate,
      'service_charge_rate', v_service_charge_rate
    ),
    now()
  );

  -- 19. Send notification to Kitchen (recipient_role = 'chef' only)
  INSERT INTO public.notifications (
    recipient_role,
    order_id,
    title,
    message,
    notification_type,
    is_read,
    created_at
  ) VALUES (
    'chef',
    p_order_id,
    'Order Items Added',
    'Items were added to Order ' || v_order.order_number || ' by ' || v_clean_name || '. New total: ETB ' || v_new_total || '.',
    'order_modified',
    false,
    now()
  );

  -- 20. Return updated order object
  SELECT jsonb_build_object(
    'id', o.id,
    'order_id', o.id,
    'order_number', o.order_number,
    'table_id', o.table_id,
    'waiter_id', o.waiter_id,
    'waiter_name', o.waiter_name,
    'order_type', o.order_type,
    'order_status', o.order_status,
    'payment_status', o.payment_status,
    'subtotal', o.subtotal,
    'tax_amount', o.tax_amount,
    'service_charge', o.service_charge,
    'total_amount', o.total_amount,
    'notes', o.notes,
    'created_at', o.created_at,
    'updated_at', o.updated_at
  ) INTO v_result
  FROM public.orders o
  WHERE o.id = p_order_id;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.add_items_to_waiter_order(bigint, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_items_to_waiter_order(bigint, jsonb, text) TO authenticated;

-- 8. Post-migration read-only verification queries
-- Verification 1: Verify ACL is {postgres=X/postgres,authenticated=X/postgres} for all 5 functions
-- and verify exactly one create_waiter_order overload exists.
SELECT 
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS arguments,
  p.proacl AS acl,
  p.prosecdef AS is_security_definer
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'create_waiter_order',
    'get_distinct_waiter_names',
    'get_waiter_order_history_page',
    'get_waiter_order_detail',
    'add_items_to_waiter_order'
  )
ORDER BY p.proname, p.oid;

-- Verification 2: Verify exactly one create_waiter_order overload exists
SELECT count(*) AS create_waiter_order_overload_count
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'create_waiter_order';

-- Verification 3: Verify waiter_name column and constraint
SELECT 
  column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'waiter_name';

SELECT conname, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conname = 'orders_waiter_name_check';

-- 9. Notify PostgREST schema cache
NOTIFY pgrst, 'reload schema';

COMMIT;
