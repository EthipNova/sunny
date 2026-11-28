-- ==============================================================================
-- SQL Test Suite: Waiter Order History Server-Side Filters & Pagination
-- File: tests/waiter_history_filters_test.sql
-- STATUS: NOT EXECUTED / NEEDS MANUAL TESTING
-- Note: Do not run automatically against live Supabase database.
-- Prerequisites: Requires applied migrations:
--   - supabase/migrations/20261129_waiter_history_and_attribution.sql
--   - supabase/migrations/20261130_waiter_names_and_dashboard.sql
-- Run Mode: Executable in Supabase SQL Editor.
-- Transaction: Wrapped in BEGIN ... ROLLBACK to guarantee ZERO persistent state.
-- Transaction ends in ROLLBACK only.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Setup Test Fixtures as postgres / table owner
-- ------------------------------------------------------------------------------
RESET ROLE;

DO $$
DECLARE
  v_waiter_id uuid := '4650812c-70c1-40f7-ac26-6b152c273c84'::uuid; -- Henok Lema
  v_menu_id bigint;
BEGIN
  -- Verify or seed active waiter profile for Henok Lema
  INSERT INTO public.profiles (id, full_name, role, is_active)
  VALUES (v_waiter_id, 'Henok Lema', 'waiter', true)
  ON CONFLICT (id) DO UPDATE
  SET role = 'waiter', is_active = true;

  -- Seed non-colliding ZZ test names in waiter_names
  INSERT INTO public.waiter_names (full_name, is_active)
  VALUES
    ('ZZ Filter Waiter A', true),
    ('ZZ Filter Waiter B', true)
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
    VALUES ('ZZ Filter Test Burger', 150.00, true);
  END IF;

  RAISE NOTICE 'Fixtures initialized successfully.';
END $$;

-- ------------------------------------------------------------------------------
-- 2. Create 13 Test Orders via create_waiter_order under authenticated waiter role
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
  v_res jsonb;
  v_order_ids bigint[] := ARRAY[]::bigint[];
  v_i int;
  v_name text;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;

  FOR v_i IN 1..13 LOOP
    IF v_i = 11 THEN
      v_name := 'ZZ Filter Waiter B';
    ELSE
      v_name := 'ZZ Filter Waiter A';
    END IF;

    v_res := public.create_waiter_order(
      'dine_in',
      NULL,
      jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
      'Test order ' || v_i,
      NULL,
      v_name
    );

    v_order_ids := array_append(v_order_ids, (v_res->>'id')::bigint);
  END LOOP;

  -- Stash order IDs in session setting for subsequent fixture variation step
  PERFORM set_config('test.filter_order_ids', array_to_string(v_order_ids, ','), true);
  RAISE NOTICE 'Created 13 test orders: %', array_to_string(v_order_ids, ',');
END $$;

-- ------------------------------------------------------------------------------
-- 3. Configure Varied Attributes as postgres / table owner
--    Sets order_status, order_type, waiter_name, created_at, and order_number.
--    Straddles Addis Ababa calendar boundary (2026-11-27 21:00:00Z).
-- ------------------------------------------------------------------------------
RESET ROLE;

DO $$
DECLARE
  v_ids text[];
  v_id bigint;
BEGIN
  v_ids := string_to_array(current_setting('test.filter_order_ids', true), ',');

  -- Order 1: 2026-11-27 20:59:59Z (Addis day 2026-11-27), dine_in, placed, Waiter A
  v_id := v_ids[1]::bigint;
  UPDATE public.orders
  SET order_status = 'placed',
      order_type = 'dine_in',
      waiter_name = 'ZZ Filter Waiter A',
      created_at = '2026-11-27 20:59:59+00',
      order_number = 'SB-ZZ1001'
  WHERE id = v_id;

  -- Order 2: 2026-11-27 21:00:00Z (Addis day 2026-11-28 boundary), takeaway, accepted, Waiter A
  v_id := v_ids[2]::bigint;
  UPDATE public.orders
  SET order_status = 'accepted',
      order_type = 'takeaway',
      waiter_name = 'ZZ Filter Waiter A',
      created_at = '2026-11-27 21:00:00+00',
      order_number = 'SB-ZZ1002'
  WHERE id = v_id;

  -- Order 3: 2026-11-28 08:00:00Z (Addis day 2026-11-28), dine_in, preparing, Waiter A
  v_id := v_ids[3]::bigint;
  UPDATE public.orders
  SET order_status = 'preparing',
      order_type = 'dine_in',
      waiter_name = 'ZZ Filter Waiter A',
      created_at = '2026-11-28 08:00:00+00',
      order_number = 'SB-ZZ1003'
  WHERE id = v_id;

  -- Order 4: 2026-11-28 09:00:00Z, takeaway, preparing, Waiter A
  v_id := v_ids[4]::bigint;
  UPDATE public.orders
  SET order_status = 'preparing',
      order_type = 'takeaway',
      waiter_name = 'ZZ Filter Waiter A',
      created_at = '2026-11-28 09:00:00+00',
      order_number = 'SB-ZZ1004'
  WHERE id = v_id;

  -- Order 5: 2026-11-28 10:00:00Z, dine_in, ready, Waiter A
  v_id := v_ids[5]::bigint;
  UPDATE public.orders
  SET order_status = 'ready',
      order_type = 'dine_in',
      waiter_name = 'ZZ Filter Waiter A',
      created_at = '2026-11-28 10:00:00+00',
      order_number = 'SB-ZZ1005'
  WHERE id = v_id;

  -- Order 6: 2026-11-28 11:00:00Z, takeaway, ready, Waiter A
  v_id := v_ids[6]::bigint;
  UPDATE public.orders
  SET order_status = 'ready',
      order_type = 'takeaway',
      waiter_name = 'ZZ Filter Waiter A',
      created_at = '2026-11-28 11:00:00+00',
      order_number = 'SB-ZZ1006'
  WHERE id = v_id;

  -- Order 7: 2026-11-28 12:00:00Z, dine_in, served, Waiter A
  v_id := v_ids[7]::bigint;
  UPDATE public.orders
  SET order_status = 'served',
      order_type = 'dine_in',
      waiter_name = 'ZZ Filter Waiter A',
      created_at = '2026-11-28 12:00:00+00',
      order_number = 'SB-ZZ1007'
  WHERE id = v_id;

  -- Order 8: 2026-11-28 13:00:00Z, takeaway, cancelled, Waiter A
  v_id := v_ids[8]::bigint;
  UPDATE public.orders
  SET order_status = 'cancelled',
      order_type = 'takeaway',
      waiter_name = 'ZZ Filter Waiter A',
      created_at = '2026-11-28 13:00:00+00',
      order_number = 'SB-ZZ1008'
  WHERE id = v_id;

  -- Order 9: 2026-11-28 14:00:00Z, dine_in, preparing, Waiter A, number with '_' wildcard
  v_id := v_ids[9]::bigint;
  UPDATE public.orders
  SET order_status = 'preparing',
      order_type = 'dine_in',
      waiter_name = 'ZZ Filter Waiter A',
      created_at = '2026-11-28 14:00:00+00',
      order_number = 'SB-ZZ_1009'
  WHERE id = v_id;

  -- Order 10: 2026-11-28 15:00:00Z, takeaway, ready, Waiter A, number with '%' wildcard
  v_id := v_ids[10]::bigint;
  UPDATE public.orders
  SET order_status = 'ready',
      order_type = 'takeaway',
      waiter_name = 'ZZ Filter Waiter A',
      created_at = '2026-11-28 15:00:00+00',
      order_number = 'SB-ZZ%1010'
  WHERE id = v_id;

  -- Order 11: 2026-11-28 16:00:00Z, dine_in, preparing, Waiter B
  v_id := v_ids[11]::bigint;
  UPDATE public.orders
  SET order_status = 'preparing',
      order_type = 'dine_in',
      waiter_name = 'ZZ Filter Waiter B',
      created_at = '2026-11-28 16:00:00+00',
      order_number = 'SB-ZZ1011'
  WHERE id = v_id;

  -- Order 12: 2026-11-28 17:00:00Z, takeaway, ready, waiter_name IS NULL ('Not recorded')
  v_id := v_ids[12]::bigint;
  UPDATE public.orders
  SET order_status = 'ready',
      order_type = 'takeaway',
      waiter_name = NULL,
      created_at = '2026-11-28 17:00:00+00',
      order_number = 'SB-ZZ1012'
  WHERE id = v_id;

  -- Order 13: 2026-11-28 18:00:00Z, dine_in, placed, Waiter A, number with '\' wildcard
  v_id := v_ids[13]::bigint;
  UPDATE public.orders
  SET order_status = 'placed',
      order_type = 'dine_in',
      waiter_name = 'ZZ Filter Waiter A',
      created_at = '2026-11-28 18:00:00+00',
      order_number = 'SB-ZZ\1013'
  WHERE id = v_id;

  RAISE NOTICE 'Order fixture attributes updated successfully.';
END $$;

-- ------------------------------------------------------------------------------
-- 4. Test RPC get_waiter_order_history_page under authenticated waiter role
-- ------------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}',
  true
);

DO $$
DECLARE
  v_res jsonb;
  v_count bigint;
  v_orders jsonb;
  v_err text := '';
  v_p1 jsonb;
  v_p2 jsonb;
  v_p3 jsonb;
  v_sum int;
BEGIN
  -- ----------------------------------------------------------------------------
  -- Test 1: Waiter Name Filter Alone ('ZZ Filter Waiter A')
  -- Orders 1-10, 13 (11 orders total)
  -- ----------------------------------------------------------------------------
  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_limit => 50,
    p_offset => 0
  );
  v_count := (v_res->>'total_count')::bigint;
  IF v_count <> 11 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 1 expected total_count 11, got %', v_count;
  END IF;
  RAISE NOTICE '[PASS] Test 1: Waiter name filter alone returned exactly 11 orders for Waiter A.';

  -- ----------------------------------------------------------------------------
  -- Test 2: Waiter Name Filter Alone ('ZZ Filter Waiter B')
  -- Order 11 only
  -- ----------------------------------------------------------------------------
  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter B',
    p_limit => 50,
    p_offset => 0
  );
  v_count := (v_res->>'total_count')::bigint;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 2 expected total_count 1, got %', v_count;
  END IF;
  RAISE NOTICE '[PASS] Test 2: Waiter name filter alone returned exactly 1 order for Waiter B.';

  -- ----------------------------------------------------------------------------
  -- Test 3: Waiter Name 'Not recorded' Filter Alone (scoped with search SB-ZZ)
  -- Order 12 only
  -- ----------------------------------------------------------------------------
  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'Not recorded',
    p_search => 'SB-ZZ',
    p_limit => 50,
    p_offset => 0
  );
  v_count := (v_res->>'total_count')::bigint;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 3 expected total_count 1, got %', v_count;
  END IF;
  RAISE NOTICE '[PASS] Test 3: "Not recorded" filter returned unrecorded order.';

  -- ----------------------------------------------------------------------------
  -- Test 4: Status Filter Alone ('preparing') under Waiter A
  -- Orders 3, 4, 9 (3 orders)
  -- ----------------------------------------------------------------------------
  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_order_status => 'preparing',
    p_limit => 50,
    p_offset => 0
  );
  v_count := (v_res->>'total_count')::bigint;
  IF v_count <> 3 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 4 expected total_count 3, got %', v_count;
  END IF;
  RAISE NOTICE '[PASS] Test 4: Status filter "preparing" returned exactly 3 orders.';

  -- ----------------------------------------------------------------------------
  -- Test 5: Status Filter Alone ('ready') under Waiter A
  -- Orders 5, 6, 10 (3 orders)
  -- ----------------------------------------------------------------------------
  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_order_status => 'ready',
    p_limit => 50,
    p_offset => 0
  );
  v_count := (v_res->>'total_count')::bigint;
  IF v_count <> 3 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 5 expected total_count 3, got %', v_count;
  END IF;
  RAISE NOTICE '[PASS] Test 5: Status filter "ready" returned exactly 3 orders.';

  -- ----------------------------------------------------------------------------
  -- Test 6: Status Filter = NULL ('All Orders') under Waiter A
  -- Must return ALL 11 orders including placed, accepted, served, and cancelled!
  -- ----------------------------------------------------------------------------
  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_order_status => NULL,
    p_limit => 50,
    p_offset => 0
  );
  v_count := (v_res->>'total_count')::bigint;
  IF v_count <> 11 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 6 expected total_count 11 for unfiltered status, got %', v_count;
  END IF;
  RAISE NOTICE '[PASS] Test 6: All Orders (status = NULL) includes placed, accepted, preparing, ready, served, and cancelled.';

  -- ----------------------------------------------------------------------------
  -- Test 7: Order Type Filter Alone ('dine_in' vs 'takeaway') under Waiter A
  -- Dine-in: Orders 1, 3, 5, 7, 9, 13 (6 orders)
  -- Takeaway: Orders 2, 4, 6, 8, 10 (5 orders)
  -- ----------------------------------------------------------------------------
  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_order_type => 'dine_in',
    p_limit => 50,
    p_offset => 0
  );
  v_count := (v_res->>'total_count')::bigint;
  IF v_count <> 6 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 7 expected 6 dine_in orders, got %', v_count;
  END IF;

  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_order_type => 'takeaway',
    p_limit => 50,
    p_offset => 0
  );
  v_count := (v_res->>'total_count')::bigint;
  IF v_count <> 5 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 7 expected 5 takeaway orders, got %', v_count;
  END IF;
  RAISE NOTICE '[PASS] Test 7: Order type filters returned expected dine_in (6) and takeaway (5) counts.';

  -- ----------------------------------------------------------------------------
  -- Test 8: Addis Ababa Calendar Boundary Straddling (UTC+3, no DST)
  -- Day 2026-11-27 UTC range: [2026-11-26 21:00:00Z, 2026-11-27 21:00:00Z)
  -- Day 2026-11-28 UTC range: [2026-11-27 21:00:00Z, 2026-11-28 21:00:00Z)
  -- ----------------------------------------------------------------------------
  -- 2026-11-27: includes Order 1 (at 20:59:59Z), excludes Order 2 (at 21:00:00Z)
  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_start_time => '2026-11-26 21:00:00+00'::timestamptz,
    p_end_time => '2026-11-27 21:00:00+00'::timestamptz,
    p_limit => 50,
    p_offset => 0
  );
  v_count := (v_res->>'total_count')::bigint;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 8 day 2026-11-27 expected 1 order, got %', v_count;
  END IF;

  -- 2026-11-28: includes Order 2 (at 21:00:00Z) and all remaining Waiter A orders (Orders 2-10, 13 = 10 orders)
  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_start_time => '2026-11-27 21:00:00+00'::timestamptz,
    p_end_time => '2026-11-28 21:00:00+00'::timestamptz,
    p_limit => 50,
    p_offset => 0
  );
  v_count := (v_res->>'total_count')::bigint;
  IF v_count <> 10 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 8 day 2026-11-28 expected 10 orders, got %', v_count;
  END IF;
  RAISE NOTICE '[PASS] Test 8: Addis Ababa midnight boundary (21:00:00Z) correctly partitions orders between consecutive local calendar days.';

  -- ----------------------------------------------------------------------------
  -- Test 9: Combinations
  -- ----------------------------------------------------------------------------
  -- 9a: status + type (preparing + dine_in, Waiter A): Orders 3, 9 -> count = 2
  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_order_type => 'dine_in',
    p_order_status => 'preparing',
    p_limit => 50,
    p_offset => 0
  );
  IF (v_res->>'total_count')::bigint <> 2 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 9a expected 2 orders, got %', (v_res->>'total_count')::bigint;
  END IF;

  -- 9b: status + name (preparing + Waiter B): Order 11 -> count = 1
  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter B',
    p_order_status => 'preparing',
    p_limit => 50,
    p_offset => 0
  );
  IF (v_res->>'total_count')::bigint <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 9b expected 1 order, got %', (v_res->>'total_count')::bigint;
  END IF;

  -- 9c: type + name (takeaway + Waiter A): count = 5
  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_order_type => 'takeaway',
    p_limit => 50,
    p_offset => 0
  );
  IF (v_res->>'total_count')::bigint <> 5 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 9c expected 5 orders, got %', (v_res->>'total_count')::bigint;
  END IF;

  -- 9d: name + date (Waiter A on 2026-11-28): count = 10
  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_start_time => '2026-11-27 21:00:00+00'::timestamptz,
    p_end_time => '2026-11-28 21:00:00+00'::timestamptz,
    p_limit => 50,
    p_offset => 0
  );
  IF (v_res->>'total_count')::bigint <> 10 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 9d expected 10 orders, got %', (v_res->>'total_count')::bigint;
  END IF;

  -- 9e: status + search (preparing + SB-ZZ1003): count = 1
  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_order_status => 'preparing',
    p_search => 'SB-ZZ1003',
    p_limit => 50,
    p_offset => 0
  );
  IF (v_res->>'total_count')::bigint <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 9e expected 1 order, got %', (v_res->>'total_count')::bigint;
  END IF;

  -- 9f: all filters together (preparing + dine_in + Waiter A + 2026-11-28 + SB-ZZ1003) -> Order 3 (count = 1)
  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_order_type => 'dine_in',
    p_order_status => 'preparing',
    p_start_time => '2026-11-27 21:00:00+00'::timestamptz,
    p_end_time => '2026-11-28 21:00:00+00'::timestamptz,
    p_search => 'SB-ZZ1003',
    p_limit => 50,
    p_offset => 0
  );
  IF (v_res->>'total_count')::bigint <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 9f expected 1 order, got %', (v_res->>'total_count')::bigint;
  END IF;
  RAISE NOTICE '[PASS] Test 9: All filter combinations passed successfully.';

  -- ----------------------------------------------------------------------------
  -- Test 10: Pagination (small p_limit, offsets, sums equal total_count)
  -- Waiter A has 11 orders. With limit = 4:
  -- Page 1: 4 orders
  -- Page 2: 4 orders
  -- Page 3: 3 orders
  -- Sum = 11 = total_count
  -- ----------------------------------------------------------------------------
  v_p1 := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_limit => 4,
    p_offset => 0
  );
  v_p2 := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_limit => 4,
    p_offset => 4
  );
  v_p3 := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_limit => 4,
    p_offset => 8
  );

  v_sum := jsonb_array_length(v_p1->'orders') +
           jsonb_array_length(v_p2->'orders') +
           jsonb_array_length(v_p3->'orders');

  IF (v_p1->>'total_count')::bigint <> 11 OR v_sum <> 11 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 10 pagination page size sum (%) does not equal total_count (11)', v_sum;
  END IF;
  RAISE NOTICE '[PASS] Test 10: Pagination pages 1..3 sum exactly to total_count (11).';

  -- ----------------------------------------------------------------------------
  -- Test 10b: Status Alone, Type Alone, Status+Type, and Status+Type+Waiter with Pagination
  -- ----------------------------------------------------------------------------
  -- (i) Status alone (preparing) across all waiters scoped by search SB-ZZ:
  -- Orders 3, 4, 9 (Waiter A) + Order 11 (Waiter B) = 4 orders
  v_res := public.get_waiter_order_history_page(
    p_order_status => 'preparing',
    p_search => 'SB-ZZ',
    p_limit => 50,
    p_offset => 0
  );
  IF (v_res->>'total_count')::bigint <> 4 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 10b(i) expected 4 preparing orders, got %', (v_res->>'total_count')::bigint;
  END IF;

  -- (ii) Status alone (ready) across all waiters scoped by search SB-ZZ:
  -- Orders 5, 6, 10 (Waiter A) + Order 12 (unrecorded) = 4 orders
  v_res := public.get_waiter_order_history_page(
    p_order_status => 'ready',
    p_search => 'SB-ZZ',
    p_limit => 50,
    p_offset => 0
  );
  IF (v_res->>'total_count')::bigint <> 4 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 10b(ii) expected 4 ready orders, got %', (v_res->>'total_count')::bigint;
  END IF;

  -- (iii) Type alone (dine_in) across all waiters scoped by search SB-ZZ:
  -- Orders 1, 3, 5, 7, 9, 11, 13 = 7 orders
  v_res := public.get_waiter_order_history_page(
    p_order_type => 'dine_in',
    p_search => 'SB-ZZ',
    p_limit => 50,
    p_offset => 0
  );
  IF (v_res->>'total_count')::bigint <> 7 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 10b(iii) expected 7 dine_in orders, got %', (v_res->>'total_count')::bigint;
  END IF;

  -- (iv) Type alone (takeaway) across all waiters scoped by search SB-ZZ:
  -- Orders 2, 4, 6, 8, 10, 12 = 6 orders
  v_res := public.get_waiter_order_history_page(
    p_order_type => 'takeaway',
    p_search => 'SB-ZZ',
    p_limit => 50,
    p_offset => 0
  );
  IF (v_res->>'total_count')::bigint <> 6 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 10b(iv) expected 6 takeaway orders, got %', (v_res->>'total_count')::bigint;
  END IF;

  -- (v) Status + Type (preparing + dine_in) across all waiters scoped by search SB-ZZ:
  -- Orders 3, 9 (Waiter A) + Order 11 (Waiter B) = 3 orders
  v_res := public.get_waiter_order_history_page(
    p_order_status => 'preparing',
    p_order_type => 'dine_in',
    p_search => 'SB-ZZ',
    p_limit => 50,
    p_offset => 0
  );
  IF (v_res->>'total_count')::bigint <> 3 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 10b(v) expected 3 preparing dine_in orders, got %', (v_res->>'total_count')::bigint;
  END IF;

  -- (vi) Status + Type + Waiter with Pagination:
  -- Status = 'ready', Type = 'takeaway', Waiter = 'ZZ Filter Waiter A'
  -- Orders 6, 10 (2 orders total). Paginate with limit = 1:
  v_p1 := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_order_status => 'ready',
    p_order_type => 'takeaway',
    p_limit => 1,
    p_offset => 0
  );
  v_p2 := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_order_status => 'ready',
    p_order_type => 'takeaway',
    p_limit => 1,
    p_offset => 1
  );

  IF (v_p1->>'total_count')::bigint <> 2 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 10b(vi) expected total_count 2, got %', (v_p1->>'total_count')::bigint;
  END IF;
  IF jsonb_array_length(v_p1->'orders') <> 1 OR jsonb_array_length(v_p2->'orders') <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 10b(vi) expected 1 order per page';
  END IF;
  RAISE NOTICE '[PASS] Test 10b: Additional status alone, type alone, status+type, and status+type+waiter pagination verified.';

  -- ----------------------------------------------------------------------------
  -- Test 11: Wildcard Escaping for %, _, and \ in Search
  -- ----------------------------------------------------------------------------
  -- 11a: '_' should match literal '_' in 'SB-ZZ_1009', not any character
  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_search => 'SB-ZZ_1009',
    p_limit => 50,
    p_offset => 0
  );
  IF (v_res->>'total_count')::bigint <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 11a expected 1 order matching literal _, got %', (v_res->>'total_count')::bigint;
  END IF;

  -- 11b: '%' should match literal '%' in 'SB-ZZ%1010', not any sequence
  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_search => 'SB-ZZ%1010',
    p_limit => 50,
    p_offset => 0
  );
  IF (v_res->>'total_count')::bigint <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 11b expected 1 order matching literal %, got %', (v_res->>'total_count')::bigint;
  END IF;

  -- 11c: '\' should match literal '\' in 'SB-ZZ\1013'
  v_res := public.get_waiter_order_history_page(
    p_waiter_name => 'ZZ Filter Waiter A',
    p_search => 'SB-ZZ\1013',
    p_limit => 50,
    p_offset => 0
  );
  IF (v_res->>'total_count')::bigint <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED: Test 11c expected 1 order matching literal \, got %', (v_res->>'total_count')::bigint;
  END IF;
  RAISE NOTICE '[PASS] Test 11: Wildcards _, %, and \ are safely escaped and match literal order numbers.';

  -- ----------------------------------------------------------------------------
  -- Test 12: Negative Assertions on Domain Constraints (check SQLERRM LIKE)
  -- ----------------------------------------------------------------------------
  -- 12a: Empty string status rejection
  BEGIN
    PERFORM public.get_waiter_order_history_page(p_order_status => '');
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  IF v_err NOT LIKE '%Invalid order_status filter%' THEN
    RAISE EXCEPTION 'TEST FAILED: Test 12a empty status did not raise expected error! Got: %', v_err;
  END IF;

  -- 12b: Invented 'finished' status rejection
  v_err := '';
  BEGIN
    PERFORM public.get_waiter_order_history_page(p_order_status => 'finished');
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  IF v_err NOT LIKE '%Invalid order_status filter: finished%' THEN
    RAISE EXCEPTION 'TEST FAILED: Test 12b finished status did not raise expected error! Got: %', v_err;
  END IF;

  -- 12c: Empty string order_type rejection
  v_err := '';
  BEGIN
    PERFORM public.get_waiter_order_history_page(p_order_type => '');
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  IF v_err NOT LIKE '%Invalid order_type filter%' THEN
    RAISE EXCEPTION 'TEST FAILED: Test 12c empty order_type did not raise expected error! Got: %', v_err;
  END IF;

  -- 12d: Invented 'delivery' order_type rejection
  v_err := '';
  BEGIN
    PERFORM public.get_waiter_order_history_page(p_order_type => 'delivery');
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  IF v_err NOT LIKE '%Invalid order_type filter: delivery%' THEN
    RAISE EXCEPTION 'TEST FAILED: Test 12d delivery order_type did not raise expected error! Got: %', v_err;
  END IF;

  RAISE NOTICE '[PASS] Test 12: Negative domain validation tests passed with expected error text.';
  RAISE NOTICE '========================================================';
  RAISE NOTICE '=== ALL WAITER HISTORY FILTER SQL TESTS PASSED       ===';
  RAISE NOTICE '========================================================';
END $$;

-- ------------------------------------------------------------------------------
-- ALWAYS ROLLBACK TO LEAVE DATABASE COMPLETELY UNCHANGED
-- ------------------------------------------------------------------------------
ROLLBACK;
