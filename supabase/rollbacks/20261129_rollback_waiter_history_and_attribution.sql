-- Rollback Script: 20261129_rollback_waiter_history_and_attribution.sql
-- Description: Reverts the changes applied by 20261129_waiter_history_and_attribution.sql.
-- Restores the previous 5-argument create_waiter_order function, drops the new RPCs,
-- drops the orders_waiter_name_check constraint, and drops the waiter_name column.

BEGIN;

-- 1. Drop newly introduced functions
DROP FUNCTION IF EXISTS public.add_items_to_waiter_order(bigint, jsonb, text);
DROP FUNCTION IF EXISTS public.get_waiter_order_detail(bigint);
DROP FUNCTION IF EXISTS public.get_waiter_order_history_page(text, text, text, timestamptz, timestamptz, text, integer, integer);
DROP FUNCTION IF EXISTS public.get_distinct_waiter_names();
DROP FUNCTION IF EXISTS public.create_waiter_order(text, bigint, jsonb, text, uuid, text);

-- 2. Restore previous 5-argument create_waiter_order function
CREATE OR REPLACE FUNCTION public.create_waiter_order(
  p_order_type text,
  p_table_id bigint,
  p_items jsonb,
  p_notes text DEFAULT ''::text,
  p_waiter_id uuid DEFAULT NULL::uuid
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

  -- 2. Caller Authorization (Waiters and Admins)
  SELECT role INTO v_caller_role
  FROM public.profiles
  WHERE id = v_caller_id AND is_active = true;

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('waiter', 'admin') THEN
    RAISE EXCEPTION 'Access denied. Only active waiters or administrators may place orders.';
  END IF;

  -- 3. Resolve & Validate Waiter Attribution (Shared Tablet Workflow)
  IF p_waiter_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = p_waiter_id AND role = 'waiter' AND is_active = true
    ) THEN
      RAISE EXCEPTION 'Assigned waiter profile does not exist or is inactive.';
    END IF;
    v_waiter_id := p_waiter_id;
  ELSE
    IF v_caller_role = 'waiter' THEN
      v_waiter_id := v_caller_id;
    ELSE
      RAISE EXCEPTION 'A valid active waiter must be specified for order attribution.';
    END IF;
  END IF;

  -- 4. Validate Order Type
  IF p_order_type NOT IN ('dine_in', 'takeaway') THEN
    RAISE EXCEPTION 'Invalid order type: %', p_order_type;
  END IF;

  -- 5. Table Requirement Removed
  p_table_id := NULL;

  -- 6. Validate Items Payload
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Order must contain at least one item.';
  END IF;

  -- 7. Lock menu item rows in a deterministic key order
  PERFORM mi.id
  FROM public.menu_items mi
  WHERE mi.id IN (
    SELECT DISTINCT (x.item->>'menu_item_id')::bigint
    FROM jsonb_array_elements(p_items) AS x(item)
    WHERE x.item ? 'menu_item_id'
  )
  ORDER BY mi.id
  FOR SHARE;

  -- 8. Read menu items ONCE, validate availability, calculate totals, and preserve exact snapshot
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

  -- 9. Read tax & service charge rates from restaurant_settings (id = 1)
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

  -- 10. Generate unique reference number using dedicated sequence
  LOOP
    v_seq_val := nextval('public.order_number_seq');
    v_order_number := 'SB-' || CASE 
      WHEN v_seq_val < 10000 THEN lpad(v_seq_val::text, 4, '0')
      ELSE v_seq_val::text
    END;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.orders WHERE order_number = v_order_number);
  END LOOP;

  -- 11. Insert order master record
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
    NULL,
    v_waiter_id,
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

  -- 12. Insert order items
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

  -- 13. Record initial status history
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
    'Order created via Waiter Module',
    now()
  );

  -- 14. Insert notifications for Chef, Cashier, and Admin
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

  -- 15. Return full created order object
  SELECT jsonb_build_object(
    'id', o.id,
    'order_id', o.id,
    'order_number', o.order_number,
    'table_id', o.table_id,
    'waiter_id', o.waiter_id,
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

REVOKE ALL ON FUNCTION public.create_waiter_order(text, bigint, jsonb, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_waiter_order(text, bigint, jsonb, text, uuid) TO authenticated;

-- 3. Drop constraint from public.orders
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_waiter_name_check;

-- WARNING: Dropping the waiter_name column will PERMANENTLY DESTROY all recorded waiter attribution names.
-- To preserve historic attribution data while reverting RPC behavior, this column is retained by default.
-- If you explicitly wish to drop the column, uncomment the line below:
-- ALTER TABLE public.orders DROP COLUMN IF EXISTS waiter_name;

-- 4. Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';

COMMIT;
