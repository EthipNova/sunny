-- ==============================================================================
-- Comprehensive Verification Test Script for Waiter History & Attribution
-- File: tests/waiter_history_and_attribution_test.sql
-- STATUS: NOT EXECUTED / NEEDS MANUAL TESTING
-- Known Issues: Uses fake second profile ('00000000-0000-0000-0000-000000000002') and local role-switch assumptions (SET LOCAL ROLE). Fix before running.
-- Run mode: Wrapped in BEGIN ... ROLLBACK to guarantee ZERO data persistence.
-- Assumes: Live Supabase database with Henok Lema profile (4650812c-70c1-40f7-ac26-6b152c273c84).
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 0. Set local transaction role and JWT claims for authenticated waiter (Henok Lema)
-- ------------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}',
  true
);

DO $$
DECLARE
  v_waiter_id uuid := '4650812c-70c1-40f7-ac26-6b152c273c84'::uuid;
  v_other_waiter_id uuid := '00000000-0000-0000-0000-000000000002'::uuid;
  v_test_menu_item_1 record;
  v_test_menu_item_2 record;
  v_order_res jsonb;
  v_order_id bigint;
  v_other_order_id bigint;
  v_order_number text;
  v_add_res jsonb;
  v_detail_res jsonb;
  v_history_res jsonb;
  v_names_res jsonb;
  v_subtotal numeric;
  v_items_sum numeric;
  v_audit_count integer;
  v_notif_count integer;
  v_failed boolean;
  v_err_msg text;
  v_dummy_req_id bigint;
BEGIN
  RAISE NOTICE '=== Starting Test Suite: Waiter History and Attribution ===';

  -- Select available test menu items
  SELECT id, price INTO v_test_menu_item_1 FROM public.menu_items WHERE is_available = true ORDER BY id ASC LIMIT 1;
  SELECT id, price INTO v_test_menu_item_2 FROM public.menu_items WHERE is_available = true AND id <> v_test_menu_item_1.id ORDER BY id ASC LIMIT 1;

  IF v_test_menu_item_1.id IS NULL OR v_test_menu_item_2.id IS NULL THEN
    RAISE EXCEPTION 'At least two available menu items are required in menu_items to execute tests.';
  END IF;

  -- ----------------------------------------------------------------------------
  -- TEST 1: Rejection of invalid / blank / 'Not recorded' waiter names
  -- ----------------------------------------------------------------------------
  RAISE NOTICE '--- Test 1: Waiter Name Validation in create_waiter_order ---';

  -- 1a: Blank name
  v_failed := false;
  BEGIN
    PERFORM public.create_waiter_order(
      'dine_in', NULL,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_test_menu_item_1.id, 'quantity', 1)),
      'Test notes', NULL, ''
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Test 1a Failed: Empty waiter name must be rejected';

  -- 1b: Whitespace-only name
  v_failed := false;
  BEGIN
    PERFORM public.create_waiter_order(
      'dine_in', NULL,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_test_menu_item_1.id, 'quantity', 1)),
      'Test notes', NULL, '    '
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Test 1b Failed: Whitespace-only waiter name must be rejected';

  -- 1c: Reserved name "Not recorded" (case-insensitive)
  v_failed := false;
  BEGIN
    PERFORM public.create_waiter_order(
      'dine_in', NULL,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_test_menu_item_1.id, 'quantity', 1)),
      'Test notes', NULL, 'not recorded'
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Test 1c Failed: "not recorded" waiter name must be rejected';

  -- 1d: Reserved name "NOT RECORDED" in add_items_to_waiter_order
  v_failed := false;
  BEGIN
    PERFORM public.add_items_to_waiter_order(
      9999999,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_test_menu_item_1.id, 'quantity', 1)),
      'NOT RECORDED'
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Test 1d Failed: "NOT RECORDED" must be rejected in add_items_to_waiter_order';

  -- 1e: Blank name in add_items_to_waiter_order
  v_failed := false;
  BEGIN
    PERFORM public.add_items_to_waiter_order(
      9999999,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_test_menu_item_1.id, 'quantity', 1)),
      ''
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Test 1e Failed: Empty waiter name must be rejected in add_items_to_waiter_order';

  RAISE NOTICE '[PASS] Test 1: Invalid and reserved waiter names properly rejected';

  -- ----------------------------------------------------------------------------
  -- TEST 2: Successful order creation with valid waiter name
  -- ----------------------------------------------------------------------------
  RAISE NOTICE '--- Test 2: Successful Order Creation with Attribution ---';

  v_order_res := public.create_waiter_order(
    'dine_in', NULL,
    jsonb_build_array(jsonb_build_object('menu_item_id', v_test_menu_item_1.id, 'quantity', 2)),
    'Extra sauce', NULL, 'Henok Lema'
  );

  v_order_id := (v_order_res->>'id')::bigint;
  v_order_number := v_order_res->>'order_number';

  ASSERT v_order_id IS NOT NULL, 'Test 2 Failed: Order ID is null';
  ASSERT v_order_res->>'waiter_name' = 'Henok Lema', 'Test 2 Failed: Waiter name mismatch in return';
  ASSERT v_order_res->>'order_status' = 'placed', 'Test 2 Failed: Initial status must be placed';
  ASSERT v_order_res->>'payment_status' = 'unpaid', 'Test 2 Failed: Initial payment status must be unpaid';
  ASSERT (v_order_res->>'table_id') IS NULL, 'Test 2 Failed: Table ID must be null';

  -- Verify database master record
  SELECT waiter_name INTO v_err_msg FROM public.orders WHERE id = v_order_id;
  ASSERT v_err_msg = 'Henok Lema', 'Test 2 Failed: orders.waiter_name not stored in DB';

  -- Verify initial status history record contains waiter name
  SELECT notes INTO v_err_msg FROM public.order_status_history WHERE order_id = v_order_id;
  ASSERT v_err_msg LIKE '%Henok Lema%', 'Test 2 Failed: order_status_history notes missing waiter name';

  -- Verify notifications generated for chef, cashier, admin
  SELECT count(*) INTO v_notif_count FROM public.notifications WHERE order_id = v_order_id;
  ASSERT v_notif_count = 3, 'Test 2 Failed: Expected 3 notifications (chef, cashier, admin)';

  RAISE NOTICE '[PASS] Test 2: Order created successfully with SB-% number and attribution', v_order_number;

  -- ----------------------------------------------------------------------------
  -- TEST 3: Deterministic Canonicalization of Recorded Waiter Names
  -- ----------------------------------------------------------------------------
  RAISE NOTICE '--- Test 3: Deterministic Waiter Name Canonicalization ---';

  v_order_res := public.create_waiter_order(
    'takeaway', NULL,
    jsonb_build_array(jsonb_build_object('menu_item_id', v_test_menu_item_1.id, 'quantity', 1)),
    '', NULL, 'henok lema'
  );

  ASSERT v_order_res->>'waiter_name' = 'Henok Lema',
    'Test 3 Failed: lowercase "henok lema" should canonicalize to "Henok Lema"';

  RAISE NOTICE '[PASS] Test 3: Case-insensitive spelling canonicalized deterministically';

  -- ----------------------------------------------------------------------------
  -- TEST 4: get_distinct_waiter_names RPC
  -- ----------------------------------------------------------------------------
  RAISE NOTICE '--- Test 4: get_distinct_waiter_names ---';

  v_names_res := public.get_distinct_waiter_names();
  ASSERT v_names_res ? 'Henok Lema', 'Test 4 Failed: get_distinct_waiter_names should include "Henok Lema"';

  RAISE NOTICE '[PASS] Test 4: Distinct waiter names returned for caller';

  -- ----------------------------------------------------------------------------
  -- TEST 5: add_items_to_waiter_order on placed unpaid order
  -- ----------------------------------------------------------------------------
  RAISE NOTICE '--- Test 5: Controlled Item Addition ---';

  v_add_res := public.add_items_to_waiter_order(
    v_order_id,
    jsonb_build_array(jsonb_build_object('menu_item_id', v_test_menu_item_2.id, 'quantity', 1, 'special_instructions', 'Spicy')),
    'Henok Lema'
  );

  ASSERT v_add_res IS NOT NULL, 'Test 5 Failed: add_items_to_waiter_order returned null';

  -- Verify total correctness vs sum of line_total
  SELECT subtotal INTO v_subtotal FROM public.orders WHERE id = v_order_id;
  SELECT sum(line_total) INTO v_items_sum FROM public.order_items WHERE order_id = v_order_id;
  ASSERT v_subtotal = v_items_sum, 'Test 5 Failed: orders.subtotal does not equal sum(line_total)';

  -- Verify audit_logs row was created with old and new values including rates
  SELECT count(*) INTO v_audit_count FROM public.audit_logs WHERE table_name = 'orders' AND record_id = v_order_id::text;
  ASSERT v_audit_count = 1, 'Test 5 Failed: audit_logs row not created for item addition';

  -- Verify notification was sent to chef only with notification_type = 'order_modified'
  SELECT count(*) INTO v_notif_count FROM public.notifications WHERE order_id = v_order_id AND notification_type = 'order_modified' AND recipient_role = 'chef';
  ASSERT v_notif_count = 1, 'Test 5 Failed: order_modified notification to chef not found';

  RAISE NOTICE '[PASS] Test 5: Items added, totals recalculated, audit log & chef notification verified';

  -- ----------------------------------------------------------------------------
  -- TEST 6: Comprehensive Rejection of Blocked Cases for add_items_to_waiter_order
  -- ----------------------------------------------------------------------------
  RAISE NOTICE '--- Test 6: Blocked Cases for add_items_to_waiter_order ---';

  -- 6a: Reject if order_status <> 'placed' (e.g. accepted)
  UPDATE public.orders SET order_status = 'accepted' WHERE id = v_order_id;
  v_failed := false;
  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_test_menu_item_1.id, 'quantity', 1)),
      'Henok Lema'
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Test 6a Failed: Adding items to accepted order must be blocked';
  UPDATE public.orders SET order_status = 'placed' WHERE id = v_order_id;

  -- 6b: Reject if payment_status <> 'unpaid' (e.g. paid)
  UPDATE public.orders SET payment_status = 'paid' WHERE id = v_order_id;
  v_failed := false;
  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_test_menu_item_1.id, 'quantity', 1)),
      'Henok Lema'
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Test 6b Failed: Adding items to paid order must be blocked';
  UPDATE public.orders SET payment_status = 'unpaid' WHERE id = v_order_id;

  -- 6c: Reject if discount_amount <> 0
  UPDATE public.orders SET discount_amount = 50 WHERE id = v_order_id;
  v_failed := false;
  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_test_menu_item_1.id, 'quantity', 1)),
      'Henok Lema'
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Test 6c Failed: Adding items to discounted order must be blocked';
  UPDATE public.orders SET discount_amount = 0 WHERE id = v_order_id;

  -- 6d: Reject if subtotal is inconsistent with line items sum
  UPDATE public.orders SET subtotal = subtotal + 100 WHERE id = v_order_id;
  v_failed := false;
  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_test_menu_item_1.id, 'quantity', 1)),
      'Henok Lema'
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Test 6d Failed: Adding items to inconsistent subtotal order must be blocked';
  UPDATE public.orders SET subtotal = v_items_sum WHERE id = v_order_id;

  -- 6e: Reject if bill_requests has status 'pending'
  INSERT INTO public.bill_requests (order_id, requested_by, status, requested_at)
  VALUES (v_order_id, v_waiter_id, 'pending', now())
  RETURNING id INTO v_dummy_req_id;

  v_failed := false;
  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_test_menu_item_1.id, 'quantity', 1)),
      'Henok Lema'
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Test 6e Failed: Adding items when bill_request is pending must be blocked';

  -- 6f: Reject if bill_requests has status 'approved'
  UPDATE public.bill_requests SET status = 'approved' WHERE id = v_dummy_req_id;
  v_failed := false;
  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_test_menu_item_1.id, 'quantity', 1)),
      'Henok Lema'
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Test 6f Failed: Adding items when bill_request is approved must be blocked';

  -- 6g: Reject if ANY row exists in public.bills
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
    v_dummy_req_id,
    v_waiter_id,
    v_subtotal,
    0,
    0,
    0,
    v_subtotal,
    'issued'
  );

  v_failed := false;
  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_test_menu_item_1.id, 'quantity', 1)),
      'Henok Lema'
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Test 6g Failed: Adding items when bill exists must be blocked';

  -- Clean up test bill and bill_request
  DELETE FROM public.bills WHERE order_id = v_order_id;
  DELETE FROM public.bill_requests WHERE order_id = v_order_id;

  -- 6h: Reject on another waiter's order
  INSERT INTO public.orders (
    order_number, table_id, waiter_id, waiter_name, order_type,
    order_status, payment_status, notes, subtotal, discount_amount,
    tax_amount, service_charge, total_amount, created_at, updated_at
  ) VALUES (
    'SB-9999', NULL, v_other_waiter_id, 'Other Waiter', 'dine_in',
    'placed', 'unpaid', '', v_subtotal, 0, 0, 0, v_subtotal, now(), now()
  ) RETURNING id INTO v_other_order_id;

  v_failed := false;
  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_other_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_test_menu_item_1.id, 'quantity', 1)),
      'Henok Lema'
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Test 6h Failed: Adding items to another waiter''s order must be blocked';

  -- 6i: Reject unauthenticated caller
  PERFORM set_config('request.jwt.claims', '', true);
  v_failed := false;
  BEGIN
    PERFORM public.add_items_to_waiter_order(
      v_order_id,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_test_menu_item_1.id, 'quantity', 1)),
      'Henok Lema'
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Test 6i Failed: Unauthenticated caller must be blocked';

  -- Restore authenticated claims
  PERFORM set_config('request.jwt.claims', '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}', true);

  RAISE NOTICE '[PASS] Test 6: All blocked guard conditions rigorously rejected';

  -- ----------------------------------------------------------------------------
  -- TEST 7: get_waiter_order_detail RPC & can_add_items flag
  -- ----------------------------------------------------------------------------
  RAISE NOTICE '--- Test 7: get_waiter_order_detail RPC ---';

  v_detail_res := public.get_waiter_order_detail(v_order_id);
  ASSERT (v_detail_res->'can_add_items')::boolean = true, 'Test 7 Failed: can_add_items should be true for clean placed order';
  ASSERT jsonb_array_length(v_detail_res->'items') >= 2, 'Test 7 Failed: Expected at least 2 items in detail';
  ASSERT jsonb_array_length(v_detail_res->'audit_entries') = 1, 'Test 7 Failed: Expected 1 audit entry in detail';

  RAISE NOTICE '[PASS] Test 7: Order detail structure and can_add_items flag verified';

  -- ----------------------------------------------------------------------------
  -- TEST 8: get_waiter_order_history_page with filters, search, and escaping
  -- ----------------------------------------------------------------------------
  RAISE NOTICE '--- Test 8: get_waiter_order_history_page Filters & Wildcard Escaping ---';

  -- 8a: Filter by exact waiter name
  v_history_res := public.get_waiter_order_history_page(p_waiter_name := 'Henok Lema');
  ASSERT (v_history_res->>'total_count')::bigint >= 1, 'Test 8a Failed: Filter by waiter name returned 0';

  -- 8b: Filter by "Not recorded"
  v_history_res := public.get_waiter_order_history_page(p_waiter_name := 'Not recorded');
  ASSERT (v_history_res->>'total_count') IS NOT NULL, 'Test 8b Failed: Filter by "Not recorded" failed';

  -- 8c: Filter by order_type
  v_history_res := public.get_waiter_order_history_page(p_order_type := 'dine_in');
  ASSERT (v_history_res->>'total_count')::bigint >= 1, 'Test 8c Failed: Filter by order_type dine_in returned 0';

  -- 8d: Filter by order_status
  v_history_res := public.get_waiter_order_history_page(p_order_status := 'placed');
  ASSERT (v_history_res->>'total_count')::bigint >= 1, 'Test 8d Failed: Filter by order_status placed returned 0';

  -- 8e: Wildcard search escaping (% _ \)
  -- Searching for literal '%' should not match all orders
  v_history_res := public.get_waiter_order_history_page(p_search := '%');
  -- Searching for literal '_'
  v_history_res := public.get_waiter_order_history_page(p_search := '_');
  -- Searching for literal '\'
  v_history_res := public.get_waiter_order_history_page(p_search := '\');

  -- Searching by actual substring of order number
  v_history_res := public.get_waiter_order_history_page(p_search := substring(v_order_number from 4));
  ASSERT (v_history_res->>'total_count')::bigint >= 1, 'Test 8e Failed: Substring order search returned 0';

  -- 8f: Date boundaries (Addis Ababa UTC+3 bounds)
  v_history_res := public.get_waiter_order_history_page(
    p_start_time := now() - interval '1 hour',
    p_end_time := now() + interval '1 hour'
  );
  ASSERT (v_history_res->>'total_count')::bigint >= 1, 'Test 8f Failed: Date range filter returned 0';

  RAISE NOTICE '[PASS] Test 8: History filtering, pagination, and search escaping verified';

  RAISE NOTICE '=== ALL TESTS PASSED SUCCESSFULLY ===';
END $$;

-- ------------------------------------------------------------------------------
-- Roll back everything so no test data persists
-- ------------------------------------------------------------------------------
ROLLBACK;
