-- ==============================================================================
-- Comprehensive SQL Test Suite: Waiter Credentials and Idempotent Submission
-- File: tests/waiter_credentials_test.sql
-- STATUS: NOT EXECUTED / NEEDS MANUAL TESTING
-- Known Issues: Must be executed manually in Supabase SQL Editor.
-- Assumptions: Single real live profile Henok Lema ('4650812c-70c1-40f7-ac26-6b152c273c84')
-- Security Invariants:
--   - Uses throwaway test PINs exclusively during execution.
--   - Zero real passwords or service role secrets used.
--   - Does NOT insert or upsert into public.profiles.
--   - WARNING: Test 8b temporarily promotes the real profile ('4650812c-70c1-40f7-ac26-6b152c273c84') to 'admin' and restores it. NEVER execute this file with COMMIT.
--   - Wrapped in BEGIN ... ROLLBACK to guarantee ZERO persistent state.
-- ==============================================================================

BEGIN;

SET LOCAL search_path = pg_catalog, public;

-- ------------------------------------------------------------------------------
-- 1. Verify Real Profile & Setup Test Fixtures as postgres / table owner
-- ------------------------------------------------------------------------------
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);

DO $$
DECLARE
  v_waiter_id uuid := '4650812c-70c1-40f7-ac26-6b152c273c84'::uuid; -- Henok Lema
  v_prof record;
  v_settings record;
  v_name_1_id bigint;
  v_name_2_id bigint;
  v_name_missing_id bigint;
  v_menu_id bigint;
  v_pin_1 text := '928371'; -- Throwaway test PIN 1
  v_pin_2 text := '847261'; -- Throwaway test PIN 2
BEGIN
  -- Assert Henok's real profile exists and is active waiter (do NOT upsert into profiles)
  SELECT id, full_name, role, is_active
    INTO v_prof
    FROM public.profiles
   WHERE id = v_waiter_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PREREQUISITE FAILED: Real profile % (Henok Lema) does not exist in public.profiles.', v_waiter_id;
  END IF;

  IF v_prof.role <> 'waiter' OR v_prof.is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'PREREQUISITE FAILED: Profile % must be an active waiter (found role=%, is_active=%).', v_waiter_id, v_prof.role, v_prof.is_active;
  END IF;

  -- Seed non-colliding test names in waiter_names
  INSERT INTO public.waiter_names (full_name, is_active)
  VALUES ('ZZ Cred Test Waiter', true)
  ON CONFLICT (lower(trim(full_name))) DO UPDATE
  SET is_active = true
  RETURNING id INTO v_name_1_id;

  INSERT INTO public.waiter_names (full_name, is_active)
  VALUES ('ZZ Cred Test Waiter 2', true)
  ON CONFLICT (lower(trim(full_name))) DO UPDATE
  SET is_active = true
  RETURNING id INTO v_name_2_id;

  INSERT INTO public.waiter_names (full_name, is_active)
  VALUES ('ZZ Cred Missing Waiter', true)
  ON CONFLICT (lower(trim(full_name))) DO UPDATE
  SET is_active = true
  RETURNING id INTO v_name_missing_id;

  -- Ensure ZZ Cred Missing Waiter has NO credential record
  DELETE FROM public.waiter_credentials WHERE waiter_name_id = v_name_missing_id;

  -- Assert restaurant_settings (id = 1) exists with non-null tax_rate and service_charge_rate
  SELECT tax_rate, service_charge_rate
    INTO v_settings
    FROM public.restaurant_settings
   WHERE id = 1;

  IF NOT FOUND OR v_settings.tax_rate IS NULL OR v_settings.service_charge_rate IS NULL THEN
    RAISE EXCEPTION 'PREREQUISITE FAILED: public.restaurant_settings (id = 1) must exist with non-null tax_rate and service_charge_rate.';
  END IF;

  -- Ensure at least one available menu item exists
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;
  IF v_menu_id IS NULL THEN
    INSERT INTO public.menu_items (name, price, is_available)
    VALUES ('ZZ Test Credential Burger', 150.00, true)
    RETURNING id INTO v_menu_id;
  END IF;

  -- Seed credentials for ZZ Cred Test Waiter & ZZ Cred Test Waiter 2
  INSERT INTO public.waiter_credentials (
    waiter_name_id, credential_hash, failed_attempts, locked_until, last_failed_at, updated_at
  ) VALUES (
    v_name_1_id, extensions.crypt(v_pin_1, extensions.gen_salt('bf', 10)), 0, NULL, NULL, now()
  )
  ON CONFLICT (waiter_name_id) DO UPDATE
  SET credential_hash = EXCLUDED.credential_hash,
      failed_attempts = 0, locked_until = NULL, last_failed_at = NULL, updated_at = now();

  INSERT INTO public.waiter_credentials (
    waiter_name_id, credential_hash, failed_attempts, locked_until, last_failed_at, updated_at
  ) VALUES (
    v_name_2_id, extensions.crypt(v_pin_2, extensions.gen_salt('bf', 10)), 0, NULL, NULL, now()
  )
  ON CONFLICT (waiter_name_id) DO UPDATE
  SET credential_hash = EXCLUDED.credential_hash,
      failed_attempts = 0, locked_until = NULL, last_failed_at = NULL, updated_at = now();

  RAISE NOTICE '[SETUP] Fixtures initialized cleanly for profile %.', v_prof.full_name;
END $$;

-- ------------------------------------------------------------------------------
-- 2. Verify Direct Table Permissions Denial on public.waiter_credentials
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
    PERFORM 1 FROM public.waiter_credentials LIMIT 1;
  EXCEPTION WHEN insufficient_privilege THEN
    v_denied := true;
  END;

  IF NOT v_denied THEN
    RAISE EXCEPTION 'TEST FAILED: authenticated role has direct SELECT access to public.waiter_credentials!';
  END IF;

  RAISE NOTICE '[CHECK] Test 1: Direct SELECT on public.waiter_credentials denied to authenticated.';
END $$;

-- ------------------------------------------------------------------------------
-- 3. Test Order Creation with Correct PIN & Idempotent Replay vs Conflict
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_menu_id bigint;
  v_res jsonb;
  v_order_id bigint;
  v_req_id uuid := 'a1b2c3d4-e5f6-4a1b-8c2d-3e4f5a6b7c8d'::uuid;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;

  -- 3a. Valid PIN creates order
  v_res := public.create_waiter_order(
    p_order_type := 'dine_in',
    p_table_id := NULL,
    p_items := jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
    p_notes := 'Valid PIN test order',
    p_waiter_id := NULL,
    p_waiter_name := 'ZZ Cred Test Waiter',
    p_credential := '928371',
    p_client_request_id := v_req_id
  );

  IF (v_res->>'success')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST FAILED: Order creation with correct PIN failed: %', v_res;
  END IF;

  v_order_id := (v_res->>'id')::bigint;
  IF v_res ? 'credential_hash' OR v_res ? 'hash' OR v_res ? 'password' THEN
    RAISE EXCEPTION 'TEST FAILED: Security invariant violated: credential hash leaked in return JSON!';
  END IF;

  -- 3b. Idempotent replay with same waiter returns existing order
  v_res := public.create_waiter_order(
    p_order_type := 'dine_in',
    p_table_id := NULL,
    p_items := jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
    p_notes := 'Replay same waiter test',
    p_waiter_id := NULL,
    p_waiter_name := 'ZZ Cred Test Waiter',
    p_credential := '928371',
    p_client_request_id := v_req_id
  );

  IF (v_res->>'success')::boolean IS NOT TRUE OR (v_res->>'duplicate')::boolean IS NOT TRUE OR (v_res->>'id')::bigint <> v_order_id THEN
    RAISE EXCEPTION 'TEST FAILED: Idempotent replay failed to return duplicate order %: %', v_order_id, v_res;
  END IF;

  -- 3c. Idempotent replay with DIFFERENT waiter name returns structured conflict
  v_res := public.create_waiter_order(
    p_order_type := 'dine_in',
    p_table_id := NULL,
    p_items := jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
    p_notes := 'Replay different waiter conflict test',
    p_waiter_id := NULL,
    p_waiter_name := 'ZZ Cred Test Waiter 2',
    p_credential := '847261',
    p_client_request_id := v_req_id
  );

  IF (v_res->>'success')::boolean IS NOT FALSE OR (v_res->>'conflict')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST FAILED: Replay with different waiter name did not return structured conflict: %', v_res;
  END IF;

  RAISE NOTICE '[CHECK] Test 2-4: Correct PIN created order %, duplicate replay passed, and different-name replay returned conflict.', v_order_id;
END $$;

-- ------------------------------------------------------------------------------
-- 4. Test Dummy-Hash Paths (Unknown Name & Missing Credential) Do Not Raise
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_menu_id bigint;
  v_res jsonb;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;

  -- Unknown name
  v_res := public.create_waiter_order(
    p_order_type := 'dine_in',
    p_table_id := NULL,
    p_items := jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
    p_notes := 'Unknown name dummy hash test',
    p_waiter_id := NULL,
    p_waiter_name := 'CompletelyUnknownName',
    p_credential := '928371',
    p_client_request_id := NULL
  );

  IF (v_res->>'success')::boolean IS NOT FALSE
     OR v_res->>'error' <> 'Incorrect waiter credential or account unavailable'
     OR (v_res->>'locked')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'TEST FAILED: Unknown-name dummy-hash path failed: %', v_res;
  END IF;

  -- Missing credential record
  v_res := public.create_waiter_order(
    p_order_type := 'dine_in',
    p_table_id := NULL,
    p_items := jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
    p_notes := 'Missing credential dummy hash test',
    p_waiter_id := NULL,
    p_waiter_name := 'ZZ Cred Missing Waiter',
    p_credential := '928371',
    p_client_request_id := NULL
  );

  IF (v_res->>'success')::boolean IS NOT FALSE
     OR v_res->>'error' <> 'Incorrect waiter credential or account unavailable'
     OR (v_res->>'locked')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'TEST FAILED: Missing-credential dummy-hash path failed: %', v_res;
  END IF;

  RAISE NOTICE '[CHECK] Test 5: Unknown-name and missing-credential paths executed cleanly without raising.';
END $$;

-- ------------------------------------------------------------------------------
-- 5. Test Wrong PIN: Order Count & Sequence Unchanged (Verified Under RESET ROLE)
-- ------------------------------------------------------------------------------
RESET ROLE;

DO $$
DECLARE
  v_orders_before integer;
  v_seq_before bigint;
  v_seq_called_before boolean;
BEGIN
  SELECT count(*) INTO v_orders_before FROM public.orders;
  SELECT last_value, is_called INTO v_seq_before, v_seq_called_before FROM public.order_number_seq;
  PERFORM set_config('test.orders_before', v_orders_before::text, true);
  PERFORM set_config('test.seq_before', v_seq_before::text, true);
  PERFORM set_config('test.seq_called_before', v_seq_called_before::text, true);
END $$;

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
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;

  v_res := public.create_waiter_order(
    p_order_type := 'dine_in',
    p_table_id := NULL,
    p_items := jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
    p_notes := 'Wrong PIN test',
    p_waiter_id := NULL,
    p_waiter_name := 'ZZ Cred Test Waiter',
    p_credential := '000000',
    p_client_request_id := NULL
  );

  IF (v_res->>'success')::boolean IS NOT FALSE
     OR v_res->>'error' <> 'Incorrect waiter credential or account unavailable'
     OR (v_res->>'locked')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'TEST FAILED: Wrong PIN did not return expected generic rejection: %', v_res;
  END IF;
END $$;

RESET ROLE;

DO $$
DECLARE
  v_orders_before integer := current_setting('test.orders_before')::integer;
  v_seq_before bigint := current_setting('test.seq_before')::bigint;
  v_seq_called_before boolean := current_setting('test.seq_called_before')::boolean;
  v_orders_after integer;
  v_seq_after bigint;
  v_seq_called_after boolean;
  v_failed integer;
  v_last_fail timestamptz;
BEGIN
  SELECT count(*) INTO v_orders_after FROM public.orders;
  SELECT last_value, is_called INTO v_seq_after, v_seq_called_after FROM public.order_number_seq;

  IF v_orders_after <> v_orders_before THEN
    RAISE EXCEPTION 'TEST FAILED: Order count changed from % to % despite wrong PIN!', v_orders_before, v_orders_after;
  END IF;

  -- Note: In an isolated SQL Editor transaction, sequence remains unchanged if nextval was not invoked
  IF v_seq_after <> v_seq_before OR v_seq_called_after <> v_seq_called_before THEN
    RAISE EXCEPTION 'TEST FAILED: order_number_seq consumed (% -> %) despite wrong PIN!', v_seq_before, v_seq_after;
  END IF;

  SELECT wc.failed_attempts, wc.last_failed_at INTO v_failed, v_last_fail
    FROM public.waiter_credentials wc
    JOIN public.waiter_names wn ON wn.id = wc.waiter_name_id
   WHERE lower(trim(wn.full_name)) = 'zz cred test waiter';

  IF v_failed <> 1 OR v_last_fail IS NULL THEN
    RAISE EXCEPTION 'TEST FAILED: Expected failed_attempts=1 and non-null last_failed_at, got failed_attempts=%', v_failed;
  END IF;

  RAISE NOTICE '[CHECK] Test 6: Wrong PIN left order count (%) and sequence (%) untouched and set failed_attempts=1.', v_orders_after, v_seq_after;
END $$;

-- ------------------------------------------------------------------------------
-- 6. Test Lockout Thresholds (5, 10, 15), Expiration Persistence, Decay & Reset
-- ------------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}',
  true
);

-- Trigger 4 more wrong PIN calls (reaching 5 total -> 15 min lock)
DO $$
DECLARE
  v_menu_id bigint;
  v_res jsonb;
  i integer;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;

  FOR i IN 1..4 LOOP
    v_res := public.create_waiter_order(
      p_order_type := 'dine_in',
      p_table_id := NULL,
      p_items := jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
      p_notes := 'Lockout trigger loop',
      p_waiter_id := NULL,
      p_waiter_name := 'ZZ Cred Test Waiter',
      p_credential := '000000',
      p_client_request_id := NULL
    );
    IF (v_res->>'success')::boolean IS NOT FALSE THEN
      RAISE EXCEPTION 'TEST FAILED: Wrong PIN succeeded at iteration %', i;
    END IF;
  END LOOP;

  -- Locked path check with CORRECT PIN (must return generic rejection, locked: false, without raising)
  v_res := public.create_waiter_order(
    p_order_type := 'dine_in',
    p_table_id := NULL,
    p_items := jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)),
    p_notes := 'Locked attempt with correct PIN',
    p_waiter_id := NULL,
    p_waiter_name := 'ZZ Cred Test Waiter',
    p_credential := '928371',
    p_client_request_id := NULL
  );

  IF (v_res->>'success')::boolean IS NOT FALSE
     OR v_res->>'error' <> 'Incorrect waiter credential or account unavailable'
     OR (v_res->>'locked')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'TEST FAILED: Locked account returned wrong payload or accepted valid PIN: %', v_res;
  END IF;
END $$;

RESET ROLE;

DO $$
DECLARE
  v_name_id bigint;
  v_cred record;
BEGIN
  SELECT id INTO v_name_id FROM public.waiter_names WHERE lower(trim(full_name)) = 'zz cred test waiter';
  SELECT failed_attempts, locked_until INTO v_cred FROM public.waiter_credentials WHERE waiter_name_id = v_name_id;

  IF v_cred.failed_attempts <> 5 OR v_cred.locked_until <= now() + interval '14 minutes' THEN
    RAISE EXCEPTION 'TEST FAILED: Expected failed_attempts=5 and 15m lock, got failed=%, locked=%', v_cred.failed_attempts, v_cred.locked_until;
  END IF;

  -- Expire 15m lock cleanly without clearing failed_attempts (simulate lock expiration at +16m)
  UPDATE public.waiter_credentials
     SET locked_until = now() - interval '1 second',
         last_failed_at = now() - interval '16 minutes'
   WHERE waiter_name_id = v_name_id;
END $$;

-- Call after lock expired: expired lock keeps counter (5 -> 6)
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}', true);

DO $$
DECLARE
  v_menu_id bigint;
  v_res jsonb;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;
  v_res := public.create_waiter_order('dine_in', NULL, jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)), 'Post-expiry failure', NULL, 'ZZ Cred Test Waiter', '000000', NULL);
END $$;

RESET ROLE;

DO $$
DECLARE
  v_name_id bigint;
  v_cred record;
BEGIN
  SELECT id INTO v_name_id FROM public.waiter_names WHERE lower(trim(full_name)) = 'zz cred test waiter';
  SELECT failed_attempts, locked_until INTO v_cred FROM public.waiter_credentials WHERE waiter_name_id = v_name_id;

  IF v_cred.failed_attempts <> 6 THEN
    RAISE EXCEPTION 'TEST FAILED: Expired lock did not preserve failure counter (expected 6, got %)', v_cred.failed_attempts;
  END IF;

  -- Advance to 9 failures, expire lock, test 10th failure -> 1 hour lock
  UPDATE public.waiter_credentials
     SET failed_attempts = 9,
         locked_until = now() - interval '1 second',
         last_failed_at = now() - interval '20 minutes'
   WHERE waiter_name_id = v_name_id;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}', true);

DO $$
DECLARE
  v_menu_id bigint;
  v_res jsonb;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;
  v_res := public.create_waiter_order('dine_in', NULL, jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)), '10th failure', NULL, 'ZZ Cred Test Waiter', '000000', NULL);
END $$;

RESET ROLE;

DO $$
DECLARE
  v_name_id bigint;
  v_cred record;
BEGIN
  SELECT id INTO v_name_id FROM public.waiter_names WHERE lower(trim(full_name)) = 'zz cred test waiter';
  SELECT failed_attempts, locked_until INTO v_cred FROM public.waiter_credentials WHERE waiter_name_id = v_name_id;

  IF v_cred.failed_attempts <> 10 OR v_cred.locked_until <= now() + interval '59 minutes' THEN
    RAISE EXCEPTION 'TEST FAILED: 10th failure did not apply 1h lock (failed=%, locked=%)', v_cred.failed_attempts, v_cred.locked_until;
  END IF;

  -- Advance to 14 failures, expire lock, test 15th failure -> 24 hour lock
  UPDATE public.waiter_credentials
     SET failed_attempts = 14,
         locked_until = now() - interval '1 second',
         last_failed_at = now() - interval '2 hours'
   WHERE waiter_name_id = v_name_id;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}', true);

DO $$
DECLARE
  v_menu_id bigint;
  v_res jsonb;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;
  v_res := public.create_waiter_order('dine_in', NULL, jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)), '15th failure', NULL, 'ZZ Cred Test Waiter', '000000', NULL);
END $$;

RESET ROLE;

DO $$
DECLARE
  v_name_id bigint;
  v_cred record;
BEGIN
  SELECT id INTO v_name_id FROM public.waiter_names WHERE lower(trim(full_name)) = 'zz cred test waiter';
  SELECT failed_attempts, locked_until INTO v_cred FROM public.waiter_credentials WHERE waiter_name_id = v_name_id;

  IF v_cred.failed_attempts <> 15 OR v_cred.locked_until <= now() + interval '23 hours' THEN
    RAISE EXCEPTION 'TEST FAILED: 15th failure did not apply 24h lock (failed=%, locked=%)', v_cred.failed_attempts, v_cred.locked_until;
  END IF;

  -- Simulate exact moment 24h lock expires (last_failed_at = 24h 1s ago, locked_until = 1s ago)
  -- Decay MUST NOT clear the 15 failures on the call the lock expires!
  UPDATE public.waiter_credentials
     SET locked_until = now() - interval '1 second',
         last_failed_at = now() - interval '24 hours 1 second'
   WHERE waiter_name_id = v_name_id;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}', true);

DO $$
DECLARE
  v_menu_id bigint;
  v_res jsonb;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;
  v_res := public.create_waiter_order('dine_in', NULL, jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)), '16th failure after 24h expiry', NULL, 'ZZ Cred Test Waiter', '000000', NULL);
END $$;

RESET ROLE;

DO $$
DECLARE
  v_name_id bigint;
  v_cred record;
BEGIN
  SELECT id INTO v_name_id FROM public.waiter_names WHERE lower(trim(full_name)) = 'zz cred test waiter';
  SELECT failed_attempts, locked_until INTO v_cred FROM public.waiter_credentials WHERE waiter_name_id = v_name_id;

  IF v_cred.failed_attempts <> 16 OR v_cred.locked_until <= now() + interval '23 hours' THEN
    RAISE EXCEPTION 'TEST FAILED: 15-failure counter cleared upon 24h lock expiration! Expected failed_attempts=16, got %', v_cred.failed_attempts;
  END IF;

  -- Test quiet >24h post-lock decay (3 failures, NULL lock, 25h old)
  UPDATE public.waiter_credentials
     SET failed_attempts = 3,
         locked_until = NULL,
         last_failed_at = now() - interval '25 hours'
   WHERE waiter_name_id = v_name_id;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}', true);

DO $$
DECLARE
  v_menu_id bigint;
  v_res jsonb;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;
  v_res := public.create_waiter_order('dine_in', NULL, jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)), 'Post-decay failure', NULL, 'ZZ Cred Test Waiter', '000000', NULL);
END $$;

RESET ROLE;

DO $$
DECLARE
  v_name_id bigint;
  v_cred record;
BEGIN
  SELECT id INTO v_name_id FROM public.waiter_names WHERE lower(trim(full_name)) = 'zz cred test waiter';
  SELECT failed_attempts INTO v_cred FROM public.waiter_credentials WHERE waiter_name_id = v_name_id;

  IF v_cred.failed_attempts <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED: 24h inactivity decay failed (expected 1 after decay+failure, got %)', v_cred.failed_attempts;
  END IF;
END $$;

-- Test success resets counter to 0 and clears last_failed_at
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}', true);

DO $$
DECLARE
  v_menu_id bigint;
  v_res jsonb;
BEGIN
  SELECT id INTO v_menu_id FROM public.menu_items WHERE is_available = true LIMIT 1;
  v_res := public.create_waiter_order('dine_in', NULL, jsonb_build_array(jsonb_build_object('menu_item_id', v_menu_id, 'quantity', 1)), 'Success resets counter', NULL, 'ZZ Cred Test Waiter', '928371', NULL);
  IF (v_res->>'success')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST FAILED: Valid PIN rejected during reset test: %', v_res;
  END IF;
END $$;

RESET ROLE;

DO $$
DECLARE
  v_name_id bigint;
  v_cred record;
BEGIN
  SELECT id INTO v_name_id FROM public.waiter_names WHERE lower(trim(full_name)) = 'zz cred test waiter';
  SELECT failed_attempts, locked_until, last_failed_at INTO v_cred FROM public.waiter_credentials WHERE waiter_name_id = v_name_id;

  IF v_cred.failed_attempts <> 0 OR v_cred.locked_until IS NOT NULL OR v_cred.last_failed_at IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED: Successful verification did not reset counters (failed=%, locked=%, last_fail=%)', v_cred.failed_attempts, v_cred.locked_until, v_cred.last_failed_at;
  END IF;

  RAISE NOTICE '[CHECK] Test 7: Escalating lockouts (5->15m, 10->1h, 15->24h), 24h persistence, decay, and success reset verified.';
END $$;

-- ------------------------------------------------------------------------------
-- 7. Test set_waiter_credential & admin_unlock_waiter_credential Authorization & Rules
-- ------------------------------------------------------------------------------
-- 7a. Non-admin (waiter role) must be rejected
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}', true);

DO $$
DECLARE
  v_name_id bigint;
  v_rejected boolean := false;
BEGIN
  v_name_id := 1;
  BEGIN
    PERFORM public.set_waiter_credential(v_name_id, '749263');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%Administrator privileges required%' THEN
      v_rejected := true;
    END IF;
  END;

  IF NOT v_rejected THEN
    RAISE EXCEPTION 'TEST FAILED: Waiter caller was able to invoke set_waiter_credential!';
  END IF;

  v_rejected := false;
  BEGIN
    PERFORM public.admin_unlock_waiter_credential(v_name_id);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%Administrator privileges required%' THEN
      v_rejected := true;
    END IF;
  END;

  IF NOT v_rejected THEN
    RAISE EXCEPTION 'TEST FAILED: Waiter caller was able to invoke admin_unlock_waiter_credential!';
  END IF;

  RAISE NOTICE '[CHECK] Test 8a: Non-admin callers rejected by set_waiter_credential and admin_unlock_waiter_credential.';
END $$;

-- 7b. Test Admin PIN Validation, Hashing & Unlock (temporarily elevate Henok inside ROLLBACK transaction)
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);
UPDATE public.profiles SET role = 'admin' WHERE id = '4650812c-70c1-40f7-ac26-6b152c273c84'::uuid;

DO $$
DECLARE
  v_name_id bigint;
  v_missing_id bigint;
BEGIN
  SELECT id INTO v_name_id FROM public.waiter_names WHERE lower(trim(full_name)) = 'zz cred test waiter';
  SELECT id INTO v_missing_id FROM public.waiter_names WHERE lower(trim(full_name)) = 'zz cred missing waiter';
  PERFORM set_config('test.name_1_id', v_name_id::text, true);
  PERFORM set_config('test.name_missing_id', v_missing_id::text, true);
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"4650812c-70c1-40f7-ac26-6b152c273c84","role":"authenticated"}', true);

DO $$
DECLARE
  v_name_id bigint := current_setting('test.name_1_id')::bigint;
  v_missing_id bigint := current_setting('test.name_missing_id')::bigint;
  v_rejected boolean;
  v_res jsonb;
  v_bad_pins text[] := ARRAY['111111', '123456', '654321', '12345'];
  v_pin text;
BEGIN
  -- Reject trivial & short PINs
  FOREACH v_pin IN ARRAY v_bad_pins LOOP
    v_rejected := false;
    BEGIN
      PERFORM public.set_waiter_credential(v_name_id, v_pin);
    EXCEPTION WHEN OTHERS THEN
      v_rejected := true;
    END;
    IF NOT v_rejected THEN
      RAISE EXCEPTION 'TEST FAILED: Trivial/invalid PIN % was accepted by set_waiter_credential!', v_pin;
    END IF;
  END LOOP;

  -- Accept valid PIN
  v_res := public.set_waiter_credential(v_name_id, '749263');
  IF (v_res->>'success')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST FAILED: set_waiter_credential failed for valid PIN!';
  END IF;

  -- admin_unlock_waiter_credential must raise if no credential row exists
  v_rejected := false;
  BEGIN
    PERFORM public.admin_unlock_waiter_credential(v_missing_id);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%No credential record found%' THEN
      v_rejected := true;
    END IF;
  END;

  IF NOT v_rejected THEN
    RAISE EXCEPTION 'TEST FAILED: admin_unlock_waiter_credential did not raise on missing credential row!';
  END IF;
END $$;

RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);
UPDATE public.profiles SET role = 'waiter' WHERE id = '4650812c-70c1-40f7-ac26-6b152c273c84'::uuid;

DO $$
DECLARE
  v_name_id bigint := current_setting('test.name_1_id')::bigint;
  v_stored_hash text;
BEGIN
  SELECT credential_hash INTO v_stored_hash FROM public.waiter_credentials WHERE waiter_name_id = v_name_id;
  IF v_stored_hash IS NULL OR v_stored_hash NOT LIKE '$2%' OR v_stored_hash = '749263' THEN
    RAISE EXCEPTION 'TEST FAILED: Stored credential is not a valid bcrypt hash: %', v_stored_hash;
  END IF;

  RAISE NOTICE '[CHECK] Test 8b: set_waiter_credential rejected trivial PINs, stored bcrypt hash, and unlock raised on missing row.';
END $$;

-- ------------------------------------------------------------------------------
-- 8. Verify Audit Logs Recorded Events Without Secrets
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_leaked integer;
  v_audit_count integer;
BEGIN
  SELECT count(*) INTO v_audit_count
  FROM public.audit_logs
  WHERE action IN (
    'waiter_credential_verified',
    'waiter_credential_failed',
    'waiter_account_locked',
    'waiter_credential_attempt_while_locked',
    'order_idempotency_conflict',
    'waiter_credential_updated'
  );

  IF v_audit_count = 0 THEN
    RAISE EXCEPTION 'TEST FAILED: Zero audit logs recorded for credential operations!';
  END IF;

  SELECT count(*) INTO v_leaked
  FROM public.audit_logs
  WHERE (new_values::text LIKE '%928371%' OR new_values::text LIKE '%847261%' OR new_values::text LIKE '%749263%' OR new_values::text LIKE '%$2%')
     OR (old_values::text LIKE '%928371%' OR old_values::text LIKE '%847261%' OR old_values::text LIKE '%749263%' OR old_values::text LIKE '%$2%');

  IF v_leaked > 0 THEN
    RAISE EXCEPTION 'TEST FAILED: Plaintext PIN or hash discovered in audit log tables!';
  END IF;

  RAISE NOTICE '[CHECK] Test 9: Verified % audit log entries with ZERO leaked secrets or hashes.', v_audit_count;
END $$;

-- ------------------------------------------------------------------------------
-- 9. Verify Exactly One Overload & Exact ACLs on All Three Functions
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_overload_count integer;
  v_acl text;
  v_fn text;
BEGIN
  SELECT count(*) INTO v_overload_count
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname = 'create_waiter_order';

  IF v_overload_count <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED: Expected exactly 1 overload for create_waiter_order, found %!', v_overload_count;
  END IF;

  FOR v_fn IN SELECT unnest(ARRAY['create_waiter_order', 'set_waiter_credential', 'admin_unlock_waiter_credential']) LOOP
    SELECT p.proacl::text INTO v_acl
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = v_fn;

    IF v_acl IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}' THEN
      RAISE EXCEPTION 'TEST FAILED: Exact ACL mismatch on %! Expected {postgres=X/postgres,authenticated=X/postgres}, got %', v_fn, v_acl;
    END IF;
  END LOOP;

  RAISE NOTICE '[CHECK] Test 10: Confirmed 1 create_waiter_order overload and exact ACL {postgres=X/postgres,authenticated=X/postgres} for all 3 functions.';
END $$;

-- Guarantee ZERO persistent state in database
ROLLBACK;
