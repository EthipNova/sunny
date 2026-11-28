-- ==============================================================================
-- Comprehensive SQL Test Suite: Waiter Names and Dashboard Integration
-- File: tests/waiter_names_and_dashboard_test.sql
-- STATUS: NOT EXECUTED / NEEDS MANUAL TESTING
-- Known Issues: Uses fake second profile ('00000000-0000-0000-0000-000000000002') and local role-switch assumptions (SET LOCAL ROLE). Fix before running.
-- Run Mode: Must be run inside Supabase SQL Editor.
-- Transaction: Wrapped in BEGIN ... ROLLBACK to guarantee ZERO persistent state.
-- Live Schema Verified:
--   - profiles: id, full_name, role, is_active
--   - waiter_names: id, full_name, is_active, created_at
--   - orders: id, order_number, table_id, waiter_id, waiter_name, order_type, order_status,
--             payment_status, notes, subtotal, discount_amount, tax_amount, service_charge,
--             total_amount, created_at, updated_at
--   - order_items: id, order_id, menu_item_id, item_name, quantity, unit_price, line_total, special_instructions, created_at
--   - order_status_history: id, order_id, previous_status, new_status, changed_by, notes, changed_at
--   - audit_logs: id, user_id, action, table_name, record_id, old_values, new_values, created_at
--   - notifications: id, recipient_user_id, recipient_role, order_id, title, message, notification_type, is_read, created_at
--   - bill_requests: id, order_id, requested_by, status, requested_at
--   - bills: id, order_id, bill_request_id, prepared_by, subtotal, discount_amount, tax_amount, service_charge, total_amount, status, created_at, updated_at
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Setup Test Fixtures as postgres / table owner
-- ------------------------------------------------------------------------------
RESET ROLE;

DO $$
DECLARE
  v_waiter_1_id uuid := '4650812c-70c1-40f7-ac26-6b152c273c84'::uuid; -- Henok Lema
  v_waiter_2_id uuid := '87654321-70c1-40f7-ac26-6b152c273c84'::uuid; -- Desta Baye (second waiter)
  v_menu_id bigint;
BEGIN
  -- Verify or seed active waiter profile for Henok Lema (Waiter 1)
  INSERT INTO public.profiles (id, full_name, role, is_active)
  VALUES (v_waiter_1_id, 'Henok Lema', 'waiter', true)
  ON CONFLICT (id) DO UPDATE
  SET role = 'waiter', is_active = true;

  -- Verify or seed active waiter profile for Desta Baye (Waiter 2)
  INSERT INTO public.profiles (id, full_name, role, is_active)
  VALUES (v_waiter_2_id, 'Desta Baye', 'waiter', true)
  ON CONFLICT (id) DO UPDATE
  SET role = 'waiter', is_active = true;

  -- Seed non-colliding test names in waiter_names
  INSERT INTO public.waiter_names (full_name, is_active)
  VALUES
    ('ZZ Test Name A', true),
    ('ZZ Test Name B', true),
    ('ZZ Test Inactive', false)
  ON CONFLICT (lower(trim(full_name))) DO UPDATE
  SET is_active = EXCLUDED.is_active;

  -- Ensure restaurant_settings (id = 1) is configured
  INSERT INTO public.restaurant_settings (id, tax_rate, service_charge_rate)
  VALUES (1, 0.1500, 0.1000)
  ON CONFLICT (id) DO UPDATE
  SET tax_rate = COALESCE(public.restaurant_settings.tax_rate, 0.1500),
      service_charge_rate = COALESCE(public.restaurant_settings.service_charge_rate, 0.1000);

  -- Ensure at least one available menu item exists
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;
  IF v_menu_id IS NULL THEN
    INSERT INTO public.menu_items (name, price, is_available)
    VALUES ('ZZ Test Burger', 120.00, true);
  END IF;

  RAISE NOTICE 'Fixtures initialized successfully.';
END $$;

-- ------------------------------------------------------------------------------
-- 2. Test Direct Table Permissions Denial under authenticated role
-- ------------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}',
  true
);

DO $$
DECLARE
  v_denied boolean := false;
BEGIN
  BEGIN
    PERFORM 1 FROM public.waiter_names LIMIT 1;
  EXCEPTION WHEN insufficient_privilege THEN
    v_denied := true;
  END;

  IF NOT v_denied THEN
    RAISE EXCEPTION 'TEST FAILED: authenticated role has direct SELECT access to public.waiter_names! REVOKE ALL was expected.';
  END IF;

  RAISE NOTICE '[PASS] Test 1: Direct SELECT on public.waiter_names is strictly denied to authenticated role.';
END $$;

-- ------------------------------------------------------------------------------
-- 3. Test get_active_waiter_names() RPC under authenticated role
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_names jsonb;
BEGIN
  v_names := public.get_active_waiter_names();

  IF NOT (v_names @> '["ZZ Test Name A"]'::jsonb AND v_names @> '["ZZ Test Name B"]'::jsonb) THEN
    RAISE EXCEPTION 'TEST FAILED: get_active_waiter_names() missing active test names. Returned: %', v_names;
  END IF;

  IF v_names @> '["ZZ Test Inactive"]'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED: get_active_waiter_names() returned inactive test name! Returned: %', v_names;
  END IF;

  RAISE NOTICE '[PASS] Test 2: get_active_waiter_names() successfully executed by authenticated waiter and filtered inactive names.';
END $$;

-- ------------------------------------------------------------------------------
-- 4. Test Unauthenticated Callers (create_waiter_order & add_items_to_waiter_order)
-- ------------------------------------------------------------------------------
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '', true);

DO $$
DECLARE
  v_menu_id bigint;
  v_err text := '';
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;

  -- 4a: create_waiter_order unauthenticated
  BEGIN
    PERFORM public.create_waiter_order(
      'dine_in',
      NULL,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
      'Unauthenticated test',
      NULL,
      'ZZ Test Name A'
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;

  IF v_err NOT LIKE '%Authentication required to create orders%' THEN
    RAISE EXCEPTION 'TEST FAILED: unauthenticated create_waiter_order did not raise expected error! Got: %', v_err;
  END IF;

  -- 4b: add_items_to_waiter_order unauthenticated
  v_err := '';
  BEGIN
    PERFORM public.add_items_to_waiter_order(
      1,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
      'ZZ Test Name A'
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;

  IF v_err NOT LIKE '%Authentication required%' THEN
    RAISE EXCEPTION 'TEST FAILED: unauthenticated add_items_to_waiter_order did not raise expected error! Got: %', v_err;
  END IF;

  RAISE NOTICE '[PASS] Test 3: Unauthenticated calls to create_waiter_order and add_items_to_waiter_order strictly rejected with expected error text.';
END $$;

-- ------------------------------------------------------------------------------
-- 5. Test create_waiter_order Name Validations under authenticated role
-- ------------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}',
  true
);

DO $$
DECLARE
  v_menu_id bigint;
  v_err text := '';
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;

  -- 5a: Unregistered/unapproved waiter name rejection
  BEGIN
    PERFORM public.create_waiter_order(
      'dine_in',
      NULL,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
      'Test order',
      NULL,
      'ZZ Unapproved Waiter Name'
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;

  IF v_err NOT LIKE '%is not active or registered in approved staff list%' THEN
    RAISE EXCEPTION 'TEST FAILED: create_waiter_order with unregistered name did not raise expected error! Got: %', v_err;
  END IF;

  -- 5b: Inactive waiter name rejection
  v_err := '';
  BEGIN
    PERFORM public.create_waiter_order(
      'dine_in',
      NULL,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
      'Test order',
      NULL,
      'ZZ Test Inactive'
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;

  IF v_err NOT LIKE '%is not active or registered in approved staff list%' THEN
    RAISE EXCEPTION 'TEST FAILED: create_waiter_order with inactive name did not raise expected error! Got: %', v_err;
  END IF;

  -- 5c: Blank waiter name rejection
  v_err := '';
  BEGIN
    PERFORM public.create_waiter_order(
      'dine_in',
      NULL,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
      'Test order',
      NULL,
      '   '
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;

  IF v_err NOT LIKE '%A valid waiter name between 1 and 60 characters is required%' THEN
    RAISE EXCEPTION 'TEST FAILED: create_waiter_order with blank name did not raise expected error! Got: %', v_err;
  END IF;

  -- 5d: Reserved 'Not recorded' name rejection
  v_err := '';
  BEGIN
    PERFORM public.create_waiter_order(
      'dine_in',
      NULL,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
      'Test order',
      NULL,
      'Not recorded'
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;

  IF v_err NOT LIKE '%The waiter name "Not recorded" is reserved and cannot be used%' THEN
    RAISE EXCEPTION 'TEST FAILED: create_waiter_order with "Not recorded" did not raise expected error! Got: %', v_err;
  END IF;

  RAISE NOTICE '[PASS] Test 4: create_waiter_order name validation negative tests passed with expected error text.';
END $$;

-- ------------------------------------------------------------------------------
-- 6. POSITIVE TEST: Fresh Order Creation and Item Addition Success
--    Verifies add_items succeeds on a fresh placed, unpaid order with valid name
--    and leaves orders.waiter_name unchanged.
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_waiter_id uuid := '4650812c-70c1-40f7-ac26-6b152c273c84'::uuid;
  v_menu_id bigint;
  v_res jsonb;
  v_order_id bigint;
  v_order_rec record;
  v_items_subtotal numeric;
  v_history_count int;
  v_audit_count int;
  v_audit_old jsonb;
  v_audit_new jsonb;
  v_notif_count int;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;

  -- Create fresh order with 'ZZ Test Name A'
  v_res := public.create_waiter_order(
    'dine_in',
    NULL,
    jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
    'Initial positive test order',
    NULL,
    'ZZ Test Name A'
  );
  v_order_id := (v_res->>'id')::bigint;

  -- Verify initial order row has waiter_name = 'ZZ Test Name A'
  SELECT waiter_name, order_status, payment_status, subtotal
  INTO v_order_rec
  FROM public.orders
  WHERE id = v_order_id;

  IF v_order_rec.waiter_name <> 'ZZ Test Name A' THEN
    RAISE EXCEPTION 'TEST FAILED: Initial order waiter_name expected "ZZ Test Name A", got "%"', v_order_rec.waiter_name;
  END IF;

  -- Add items as modifying waiter 'ZZ Test Name B'
  PERFORM public.add_items_to_waiter_order(
    v_order_id,
    jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 2)),
    'ZZ Test Name B'
  );

  -- 6a: Assert orders.waiter_name remains strictly unchanged ('ZZ Test Name A')
  SELECT waiter_name, order_status, payment_status, subtotal
  INTO v_order_rec
  FROM public.orders
  WHERE id = v_order_id;

  IF v_order_rec.waiter_name <> 'ZZ Test Name A' THEN
    RAISE EXCEPTION 'TEST FAILED: orders.waiter_name was overwritten! Expected "ZZ Test Name A", got "%"', v_order_rec.waiter_name;
  END IF;

  -- 6b: Assert subtotal matches sum of line totals
  SELECT COALESCE(SUM(line_total), 0) INTO v_items_subtotal
  FROM public.order_items
  WHERE order_id = v_order_id;

  IF v_order_rec.subtotal <> v_items_subtotal THEN
    RAISE EXCEPTION 'TEST FAILED: Order subtotal (%) does not equal line items total (%)',
      v_order_rec.subtotal, v_items_subtotal;
  END IF;

  -- 6c: Assert order_status is still 'placed' and payment_status is 'unpaid'
  IF v_order_rec.order_status <> 'placed' OR v_order_rec.payment_status <> 'unpaid' THEN
    RAISE EXCEPTION 'TEST FAILED: Order status or payment status corrupted. Status: %, Payment: %',
      v_order_rec.order_status, v_order_rec.payment_status;
  END IF;

  -- 6d: Assert no duplicate same-status row inserted into order_status_history
  SELECT COUNT(*) INTO v_history_count
  FROM public.order_status_history
  WHERE order_id = v_order_id;

  IF v_history_count <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED: order_status_history contains % rows, expected exactly 1 initial placed row', v_history_count;
  END IF;

  -- 6e: Assert audit_logs recorded add_items with added_by_name = 'ZZ Test Name B'
  SELECT COUNT(*), old_values, new_values
  INTO v_audit_count, v_audit_old, v_audit_new
  FROM public.audit_logs
  WHERE table_name = 'orders'
    AND record_id = v_order_id::text
    AND action = 'add_items'
  GROUP BY old_values, new_values;

  IF v_audit_count <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED: Expected exactly 1 audit_logs row for add_items, found %', v_audit_count;
  END IF;

  IF v_audit_new->>'added_by_name' <> 'ZZ Test Name B' THEN
    RAISE EXCEPTION 'TEST FAILED: audit_logs added_by_name mismatch. Expected "ZZ Test Name B", got "%"',
      v_audit_new->>'added_by_name';
  END IF;

  -- 6f: Assert chef notification emitted with type 'order_modified'
  SELECT COUNT(*) INTO v_notif_count
  FROM public.notifications
  WHERE order_id = v_order_id
    AND notification_type = 'order_modified'
    AND recipient_role = 'chef';

  IF v_notif_count < 1 THEN
    RAISE EXCEPTION 'TEST FAILED: No chef notification emitted for add_items!';
  END IF;

  RAISE NOTICE '[PASS] Test 5: Positive test passed. add_items succeeded on fresh order, left orders.waiter_name unchanged, updated subtotal correctly, and created audit/notification rows.';
END $$;

-- ------------------------------------------------------------------------------
-- 7. Negative Test: Inactive & Unregistered Name Rejection on add_items
--    Each test creates its own fresh order via create_waiter_order.
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_menu_id bigint;
  v_res jsonb;
  v_order_id bigint;
  v_err text := '';
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;

  -- Create fresh order for 7a
  v_res := public.create_waiter_order(
    'dine_in', NULL,
    jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
    'Test order 7a', NULL, 'ZZ Test Name A'
  );
  v_order_id := (v_res->>'id')::bigint;

  -- 7a: Inactive name rejection
  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
      'ZZ Test Inactive'
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;

  IF v_err NOT LIKE '%is not active or registered in approved staff list%' THEN
    RAISE EXCEPTION 'TEST FAILED: add_items with inactive name did not raise expected error! Got: %', v_err;
  END IF;

  -- Create fresh order for 7b
  v_res := public.create_waiter_order(
    'dine_in', NULL,
    jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
    'Test order 7b', NULL, 'ZZ Test Name A'
  );
  v_order_id := (v_res->>'id')::bigint;

  -- 7b: Unregistered name rejection
  v_err := '';
  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
      'ZZ Nonexistent Waiter'
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;

  IF v_err NOT LIKE '%is not active or registered in approved staff list%' THEN
    RAISE EXCEPTION 'TEST FAILED: add_items with unregistered name did not raise expected error! Got: %', v_err;
  END IF;

  RAISE NOTICE '[PASS] Test 6: add_items_to_waiter_order inactive and unregistered name rejection passed with expected error text.';
END $$;

-- ------------------------------------------------------------------------------
-- 8. Negative Test: Another Waiter''s Order Rejection on add_items
--    Creates fresh order under Waiter 2, attempts addition under Waiter 1.
-- ------------------------------------------------------------------------------
-- Step 8.1: Create order as Waiter 2 (Desta Baye)
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"87654321-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}',
  true
);

DO $$
DECLARE
  v_menu_id bigint;
  v_res jsonb;
  v_waiter_2_order_id bigint;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;

  v_res := public.create_waiter_order(
    'dine_in', NULL,
    jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
    'Waiter 2 fresh order', NULL, 'ZZ Test Name A'
  );
  v_waiter_2_order_id := (v_res->>'id')::bigint;

  -- Stash order id in a temporary setting or let subsequent block read it
  PERFORM set_config('test.waiter_2_order_id', v_waiter_2_order_id::text, true);
END $$;

-- Step 8.2: Switch back to Waiter 1 (Henok Lema) and attempt to add items
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}',
  true
);

DO $$
DECLARE
  v_menu_id bigint;
  v_order_id bigint;
  v_err text := '';
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;
  v_order_id := current_setting('test.waiter_2_order_id', true)::bigint;

  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
      'ZZ Test Name A'
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;

  IF v_err NOT LIKE '%Access denied: you can only add items to your own orders%' THEN
    RAISE EXCEPTION 'TEST FAILED: add_items on another waiter''s order did not raise expected error! Got: %', v_err;
  END IF;

  RAISE NOTICE '[PASS] Test 7: add_items_to_waiter_order on another waiter''s order strictly rejected with expected error text.';
END $$;

-- ------------------------------------------------------------------------------
-- 9. Negative Test: Non-placed Order Status Rejection on add_items
--    Creates fresh order, updates status to 'preparing', asserts rejection.
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_menu_id bigint;
  v_res jsonb;
  v_order_id bigint;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;

  v_res := public.create_waiter_order(
    'dine_in', NULL,
    jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
    'Status test order', NULL, 'ZZ Test Name A'
  );
  v_order_id := (v_res->>'id')::bigint;
  PERFORM set_config('test.status_order_id', v_order_id::text, true);
END $$;

-- Update status to 'preparing' as owner
RESET ROLE;
DO $$
BEGIN
  UPDATE public.orders
  SET order_status = 'preparing'
  WHERE id = current_setting('test.status_order_id', true)::bigint;
END $$;

-- Switch to authenticated waiter and attempt add_items
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}',
  true
);

DO $$
DECLARE
  v_menu_id bigint;
  v_order_id bigint;
  v_err text := '';
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;
  v_order_id := current_setting('test.status_order_id', true)::bigint;

  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
      'ZZ Test Name A'
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;

  IF v_err NOT LIKE '%Items can only be added while order status is placed%' THEN
    RAISE EXCEPTION 'TEST FAILED: add_items on non-placed order did not raise expected error! Got: %', v_err;
  END IF;

  RAISE NOTICE '[PASS] Test 8: add_items_to_waiter_order on non-placed status order strictly rejected with expected error text.';
END $$;

-- ------------------------------------------------------------------------------
-- 10. Negative Test: Non-unpaid Payment Status Rejection on add_items
--     Creates fresh order, updates payment_status to 'paid', asserts rejection.
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_menu_id bigint;
  v_res jsonb;
  v_order_id bigint;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;

  v_res := public.create_waiter_order(
    'dine_in', NULL,
    jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
    'Payment test order', NULL, 'ZZ Test Name A'
  );
  v_order_id := (v_res->>'id')::bigint;
  PERFORM set_config('test.payment_order_id', v_order_id::text, true);
END $$;

-- Update payment_status to 'paid' as owner
RESET ROLE;
DO $$
BEGIN
  UPDATE public.orders
  SET payment_status = 'paid'
  WHERE id = current_setting('test.payment_order_id', true)::bigint;
END $$;

-- Switch to authenticated waiter and attempt add_items
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}',
  true
);

DO $$
DECLARE
  v_menu_id bigint;
  v_order_id bigint;
  v_err text := '';
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;
  v_order_id := current_setting('test.payment_order_id', true)::bigint;

  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
      'ZZ Test Name A'
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;

  IF v_err NOT LIKE '%Items can only be added to unpaid orders%' THEN
    RAISE EXCEPTION 'TEST FAILED: add_items on paid order did not raise expected error! Got: %', v_err;
  END IF;

  RAISE NOTICE '[PASS] Test 9: add_items_to_waiter_order on non-unpaid payment status order strictly rejected with expected error text.';
END $$;

-- ------------------------------------------------------------------------------
-- 11. Negative Test: Active Discount Rejection on add_items
--     Creates fresh order, updates discount_amount to 25.00, asserts rejection.
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_menu_id bigint;
  v_res jsonb;
  v_order_id bigint;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;

  v_res := public.create_waiter_order(
    'dine_in', NULL,
    jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
    'Discount test order', NULL, 'ZZ Test Name A'
  );
  v_order_id := (v_res->>'id')::bigint;
  PERFORM set_config('test.discount_order_id', v_order_id::text, true);
END $$;

-- Set active discount as owner
RESET ROLE;
DO $$
BEGIN
  UPDATE public.orders
  SET discount_amount = 25.00
  WHERE id = current_setting('test.discount_order_id', true)::bigint;
END $$;

-- Switch to authenticated waiter and attempt add_items
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}',
  true
);

DO $$
DECLARE
  v_menu_id bigint;
  v_order_id bigint;
  v_err text := '';
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;
  v_order_id := current_setting('test.discount_order_id', true)::bigint;

  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
      'ZZ Test Name A'
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;

  IF v_err NOT LIKE '%Cannot add items to an order with an active discount%' THEN
    RAISE EXCEPTION 'TEST FAILED: add_items on order with active discount did not raise expected error! Got: %', v_err;
  END IF;

  RAISE NOTICE '[PASS] Test 10: add_items_to_waiter_order on order with active discount strictly rejected with expected error text.';
END $$;

-- ------------------------------------------------------------------------------
-- 12. Negative Test: Inconsistent Stored Subtotal Rejection on add_items
--     Creates fresh order, tampers subtotal, asserts rejection.
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_menu_id bigint;
  v_res jsonb;
  v_order_id bigint;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;

  v_res := public.create_waiter_order(
    'dine_in', NULL,
    jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
    'Subtotal consistency test order', NULL, 'ZZ Test Name A'
  );
  v_order_id := (v_res->>'id')::bigint;
  PERFORM set_config('test.subtotal_order_id', v_order_id::text, true);
END $$;

-- Tamper with subtotal as owner
RESET ROLE;
DO $$
BEGIN
  UPDATE public.orders
  SET subtotal = subtotal + 75.00
  WHERE id = current_setting('test.subtotal_order_id', true)::bigint;
END $$;

-- Switch to authenticated waiter and attempt add_items
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}',
  true
);

DO $$
DECLARE
  v_menu_id bigint;
  v_order_id bigint;
  v_err text := '';
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;
  v_order_id := current_setting('test.subtotal_order_id', true)::bigint;

  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
      'ZZ Test Name A'
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;

  IF v_err NOT LIKE '%does not match current line items total%' THEN
    RAISE EXCEPTION 'TEST FAILED: add_items on inconsistent subtotal order did not raise expected error! Got: %', v_err;
  END IF;

  RAISE NOTICE '[PASS] Test 11: add_items_to_waiter_order on order with inconsistent subtotal strictly rejected with expected error text.';
END $$;

-- ------------------------------------------------------------------------------
-- 13. Negative Test: Pending Bill Request Rejection on add_items
--     Creates fresh order, INSERTS pending bill_request as owner, asserts rejection.
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_menu_id bigint;
  v_res jsonb;
  v_order_id bigint;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;

  v_res := public.create_waiter_order(
    'dine_in', NULL,
    jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
    'Pending bill request test order', NULL, 'ZZ Test Name A'
  );
  v_order_id := (v_res->>'id')::bigint;
  PERFORM set_config('test.pending_bill_order_id', v_order_id::text, true);
END $$;

-- Insert pending bill_request as owner
RESET ROLE;
DO $$
DECLARE
  v_waiter_id uuid := '4650812c-70c1-40f7-ac26-6b152c273c84'::uuid;
  v_order_id bigint;
BEGIN
  v_order_id := current_setting('test.pending_bill_order_id', true)::bigint;

  INSERT INTO public.bill_requests (order_id, requested_by, status, requested_at)
  VALUES (v_order_id, v_waiter_id, 'pending', now());
END $$;

-- Switch to authenticated waiter and attempt add_items
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}',
  true
);

DO $$
DECLARE
  v_menu_id bigint;
  v_order_id bigint;
  v_err text := '';
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;
  v_order_id := current_setting('test.pending_bill_order_id', true)::bigint;

  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
      'ZZ Test Name A'
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;

  IF v_err NOT LIKE '%A bill request is pending or approved for this order%' THEN
    RAISE EXCEPTION 'TEST FAILED: add_items with pending bill request did not raise expected error! Got: %', v_err;
  END IF;

  RAISE NOTICE '[PASS] Test 12: add_items_to_waiter_order when a bill request is pending strictly rejected with expected error text.';
END $$;

-- ------------------------------------------------------------------------------
-- 14. Negative Test: Approved Bill Request Rejection on add_items
--     Creates fresh order, INSERTS approved bill_request as owner, asserts rejection.
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_menu_id bigint;
  v_res jsonb;
  v_order_id bigint;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;

  v_res := public.create_waiter_order(
    'dine_in', NULL,
    jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
    'Approved bill request test order', NULL, 'ZZ Test Name A'
  );
  v_order_id := (v_res->>'id')::bigint;
  PERFORM set_config('test.approved_bill_order_id', v_order_id::text, true);
END $$;

-- Insert approved bill_request as owner
RESET ROLE;
DO $$
DECLARE
  v_waiter_id uuid := '4650812c-70c1-40f7-ac26-6b152c273c84'::uuid;
  v_order_id bigint;
BEGIN
  v_order_id := current_setting('test.approved_bill_order_id', true)::bigint;

  INSERT INTO public.bill_requests (order_id, requested_by, status, requested_at)
  VALUES (v_order_id, v_waiter_id, 'approved', now());
END $$;

-- Switch to authenticated waiter and attempt add_items
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}',
  true
);

DO $$
DECLARE
  v_menu_id bigint;
  v_order_id bigint;
  v_err text := '';
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;
  v_order_id := current_setting('test.approved_bill_order_id', true)::bigint;

  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
      'ZZ Test Name A'
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;

  IF v_err NOT LIKE '%A bill request is pending or approved for this order%' THEN
    RAISE EXCEPTION 'TEST FAILED: add_items with approved bill request did not raise expected error! Got: %', v_err;
  END IF;

  RAISE NOTICE '[PASS] Test 13: add_items_to_waiter_order when a bill request is approved strictly rejected with expected error text.';
END $$;

-- ------------------------------------------------------------------------------
-- 15. Negative Test: Bills Row Exists Rejection on add_items
--     Creates fresh order, INSERTS rejected bill_request and bills row as owner,
--     asserts rejection specifically on Guard 12 (bills row exists).
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_menu_id bigint;
  v_res jsonb;
  v_order_id bigint;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;

  v_res := public.create_waiter_order(
    'dine_in', NULL,
    jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
    'Bills row exists test order', NULL, 'ZZ Test Name A'
  );
  v_order_id := (v_res->>'id')::bigint;
  PERFORM set_config('test.bills_row_order_id', v_order_id::text, true);
END $$;

-- Insert rejected bill_request (so Guard 11 passes) and valid bills row as owner
RESET ROLE;
DO $$
DECLARE
  v_waiter_id uuid := '4650812c-70c1-40f7-ac26-6b152c273c84'::uuid;
  v_order_id bigint;
  v_req_id bigint;
BEGIN
  v_order_id := current_setting('test.bills_row_order_id', true)::bigint;

  -- Insert a bill_request with status 'rejected' so Guard 11 (pending/approved) passes
  -- and Guard 12 (ANY row exists in public.bills) is specifically tested
  INSERT INTO public.bill_requests (order_id, requested_by, status, requested_at)
  VALUES (v_order_id, v_waiter_id, 'rejected', now())
  RETURNING id INTO v_req_id;

  INSERT INTO public.bills (
    order_id,
    bill_request_id,
    prepared_by,
    subtotal,
    discount_amount,
    tax_amount,
    service_charge,
    total_amount,
    status
  ) VALUES (
    v_order_id,
    v_req_id,
    v_waiter_id,
    100.00,
    0,
    15.00,
    10.00,
    125.00,
    'issued'
  );
END $$;

-- Switch to authenticated waiter and attempt add_items
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}',
  true
);

DO $$
DECLARE
  v_menu_id bigint;
  v_order_id bigint;
  v_err text := '';
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;
  v_order_id := current_setting('test.bills_row_order_id', true)::bigint;

  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
      'ZZ Test Name A'
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;

  IF v_err NOT LIKE '%A bill has already been created for this order%' THEN
    RAISE EXCEPTION 'TEST FAILED: add_items with bills row did not raise expected error! Got: %', v_err;
  END IF;

  RAISE NOTICE '[PASS] Test 14: add_items_to_waiter_order when a bills row exists strictly rejected with expected error text.';
END $$;

-- ------------------------------------------------------------------------------
-- 16. Test Summary
-- ------------------------------------------------------------------------------
RESET ROLE;
DO $$
BEGIN
  RAISE NOTICE '========================================================';
  RAISE NOTICE '=== ALL SQL VERIFICATION TESTS PASSED SPECIFICATION  ===';
  RAISE NOTICE '========================================================';
END $$;

-- ALWAYS ROLLBACK TO LEAVE DATABASE COMPLETELY UNCHANGED
ROLLBACK;
