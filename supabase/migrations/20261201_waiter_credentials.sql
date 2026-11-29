-- ============================================================================
-- SUNNY BURGER RESTAURANT MANAGEMENT SYSTEM
-- File: supabase/migrations/20261201_waiter_credentials.sql
-- Purpose: Per-waiter credential verification, idempotency, and audit trail
-- Transaction: Wrapped in BEGIN ... COMMIT with schema cache reload notification
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Create Table: public.waiter_credentials
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.waiter_credentials (
  waiter_name_id bigint PRIMARY KEY REFERENCES public.waiter_names(id) ON DELETE CASCADE,
  credential_hash text NOT NULL,
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz DEFAULT NULL,
  last_failed_at timestamptz DEFAULT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Enable RLS with ZERO policies to guarantee access strictly through SECURITY DEFINER RPCs
ALTER TABLE public.waiter_credentials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.waiter_credentials FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 2. Add Client Request ID Column & Unique Partial Index to public.orders
-- ============================================================================
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS client_request_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_client_request_id
  ON public.orders (client_request_id)
  WHERE client_request_id IS NOT NULL;

-- ============================================================================
-- 3. Create Admin RPC: public.set_waiter_credential
-- ============================================================================
CREATE OR REPLACE FUNCTION public.set_waiter_credential(
  p_waiter_name_id bigint,
  p_credential text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_caller_id uuid;
  v_caller_role text;
  v_name_exists boolean;
  v_clean_pin text;
  v_hash text;
BEGIN
  -- 1. Caller Authentication & Admin Authorization
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT role INTO v_caller_role
  FROM public.profiles
  WHERE id = v_caller_id AND is_active = true;

  IF v_caller_role IS NULL OR v_caller_role <> 'admin' THEN
    RAISE EXCEPTION 'Access denied. Administrator privileges required.';
  END IF;

  -- 2. Validate Waiter Name Existence
  SELECT EXISTS (
    SELECT 1 FROM public.waiter_names WHERE id = p_waiter_name_id
  ) INTO v_name_exists;

  IF NOT v_name_exists THEN
    RAISE EXCEPTION 'Waiter name ID % does not exist.', p_waiter_name_id;
  END IF;

  -- 3. Validate PIN Format (Numeric, at least 6 digits)
  v_clean_pin := trim(COALESCE(p_credential, ''));
  IF NOT (v_clean_pin ~ '^[0-9]{6,12}$') THEN
    RAISE EXCEPTION 'PIN must consist of 6 to 12 numeric digits.';
  END IF;

  -- 4. Reject Trivial PINs: all same digit (e.g. 111111)
  IF v_clean_pin ~ '^([0-9])\1+$' THEN
    RAISE EXCEPTION 'PIN cannot consist of identical repeated digits (e.g. 111111).';
  END IF;

  -- 5. Reject Trivial PINs: ascending or descending sequential digits
  IF '0123456789012' LIKE '%' || v_clean_pin || '%' OR '9876543210987' LIKE '%' || v_clean_pin || '%' THEN
    RAISE EXCEPTION 'PIN cannot be a sequential series of digits (e.g. 123456 or 654321).';
  END IF;

  -- 6. Hash Credential with bcrypt
  v_hash := extensions.crypt(v_clean_pin, extensions.gen_salt('bf', 10));

  -- 7. Upsert waiter_credentials (resets failures, last_failed_at, and lockout)
  INSERT INTO public.waiter_credentials (
    waiter_name_id,
    credential_hash,
    failed_attempts,
    locked_until,
    last_failed_at,
    updated_at
  ) VALUES (
    p_waiter_name_id,
    v_hash,
    0,
    NULL,
    NULL,
    now()
  )
  ON CONFLICT (waiter_name_id) DO UPDATE SET
    credential_hash = EXCLUDED.credential_hash,
    failed_attempts = 0,
    locked_until = NULL,
    last_failed_at = NULL,
    updated_at = now();

  -- 8. Audit Log Entry (zero secrets or hashes recorded)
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
    'waiter_credential_updated',
    'waiter_credentials',
    p_waiter_name_id::text,
    NULL,
    jsonb_build_object('waiter_name_id', p_waiter_name_id),
    now()
  );

  RETURN jsonb_build_object('success', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.set_waiter_credential(bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_waiter_credential(bigint, text) TO authenticated;

-- ============================================================================
-- 4. Create Admin RPC: public.admin_unlock_waiter_credential
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_unlock_waiter_credential(
  p_waiter_name_id bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_caller_id uuid;
  v_caller_role text;
BEGIN
  -- 1. Caller Authentication & Admin Authorization
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT role INTO v_caller_role
  FROM public.profiles
  WHERE id = v_caller_id AND is_active = true;

  IF v_caller_role IS NULL OR v_caller_role <> 'admin' THEN
    RAISE EXCEPTION 'Access denied. Administrator privileges required.';
  END IF;

  -- 2. Unlock Account & Reset Counter (raise if no credential record exists)
  UPDATE public.waiter_credentials
  SET failed_attempts = 0,
      locked_until = NULL,
      last_failed_at = NULL,
      updated_at = now()
  WHERE waiter_name_id = p_waiter_name_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No credential record found for waiter name ID %.', p_waiter_name_id;
  END IF;

  -- 3. Audit Log Entry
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
    'waiter_credential_unlocked',
    'waiter_credentials',
    p_waiter_name_id::text,
    NULL,
    jsonb_build_object('waiter_name_id', p_waiter_name_id),
    now()
  );

  RETURN jsonb_build_object('success', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_unlock_waiter_credential(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_unlock_waiter_credential(bigint) TO authenticated;

-- ============================================================================
-- 5. Drop 6-Argument create_waiter_order Signature
-- ============================================================================
DROP FUNCTION IF EXISTS public.create_waiter_order(text, bigint, jsonb, text, uuid, text);

-- ============================================================================
-- 6. Replace public.create_waiter_order (8-Argument Signature)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_waiter_order(
  p_order_type text,
  p_table_id bigint,
  p_items jsonb,
  p_notes text DEFAULT ''::text,
  p_waiter_id uuid DEFAULT NULL::uuid,
  p_waiter_name text DEFAULT NULL::text,
  p_credential text DEFAULT NULL::text,
  p_client_request_id uuid DEFAULT NULL::uuid
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_caller_id uuid;
  v_caller_role text;
  v_waiter_id uuid;
  v_clean_name text;
  v_existing_spelling text;
  v_waiter_name_id bigint;
  v_cred_record record;
  v_new_failed integer;
  v_lock_until timestamptz;
  v_existing_order record;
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

  -- 4. Cheap Payload Validation
  IF p_order_type NOT IN ('dine_in', 'takeaway') THEN
    RAISE EXCEPTION 'Invalid order type: %', p_order_type;
  END IF;

  -- Table requirement normalized to NULL (no physical tables assigned in this workflow)
  p_table_id := NULL;

  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Order must contain at least one item.';
  END IF;

  -- 5. Validate and Normalize Waiter Name against approved waiter_names table
  v_clean_name := regexp_replace(trim(COALESCE(p_waiter_name, '')), '\s+', ' ', 'g');
  IF length(v_clean_name) < 1 OR length(v_clean_name) > 60 THEN
    RAISE EXCEPTION 'A valid waiter name between 1 and 60 characters is required.';
  END IF;

  IF lower(v_clean_name) = 'not recorded' THEN
    RAISE EXCEPTION 'The waiter name "Not recorded" is reserved and cannot be used.';
  END IF;

  SELECT w.id, w.full_name
    INTO v_waiter_name_id, v_existing_spelling
    FROM public.waiter_names w
   WHERE lower(trim(w.full_name)) = lower(v_clean_name)
     AND w.is_active = true;

  -- 6. Credential Verification & Rate-Limiting Defense
  -- Path A: Waiter name not found or inactive -> run dummy crypt and return generic rejection (store max 60 chars)
  IF v_existing_spelling IS NULL OR v_waiter_name_id IS NULL THEN
    PERFORM extensions.crypt(
      COALESCE(p_credential, ''),
      '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy'
    );
    INSERT INTO public.audit_logs (
      user_id, action, table_name, record_id, old_values, new_values, created_at
    ) VALUES (
      v_caller_id, 'waiter_credential_failed', 'waiter_names', NULL, NULL,
      jsonb_build_object('waiter_name', left(v_clean_name, 60), 'reason', 'unknown_or_inactive_name'),
      now()
    );
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Incorrect waiter credential or account unavailable',
      'locked', false
    );
  END IF;

  v_clean_name := v_existing_spelling;

  -- Path B: Row lock on waiter_credentials to serialize concurrent attempts
  SELECT wc.waiter_name_id, wc.credential_hash, wc.failed_attempts, wc.locked_until, wc.last_failed_at, wc.updated_at
    INTO v_cred_record
    FROM public.waiter_credentials wc
   WHERE wc.waiter_name_id = v_waiter_name_id
     FOR UPDATE;

  -- Path C: No credential configured for this staff member -> run dummy crypt and return generic rejection
  IF v_cred_record.waiter_name_id IS NULL THEN
    PERFORM extensions.crypt(
      COALESCE(p_credential, ''),
      '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy'
    );
    INSERT INTO public.audit_logs (
      user_id, action, table_name, record_id, old_values, new_values, created_at
    ) VALUES (
      v_caller_id, 'waiter_credential_failed', 'waiter_credentials', v_waiter_name_id::text, NULL,
      jsonb_build_object('waiter_name', v_clean_name, 'reason', 'missing_credential_record'),
      now()
    );
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Incorrect waiter credential or account unavailable',
      'locked', false
    );
  END IF;

  -- Path D: 24-Hour Inactivity Decay measured from last_failed_at (never decays on lock expiration; requires 24h quiet AFTER any lock ended)
  IF v_cred_record.failed_attempts > 0
     AND v_cred_record.last_failed_at IS NOT NULL
     AND (v_cred_record.locked_until IS NULL OR v_cred_record.locked_until <= now())
     AND (now() - GREATEST(v_cred_record.last_failed_at, COALESCE(v_cred_record.locked_until, v_cred_record.last_failed_at)) > interval '24 hours') THEN
    UPDATE public.waiter_credentials
       SET failed_attempts = 0,
           last_failed_at = NULL,
           locked_until = NULL,
           updated_at = now()
     WHERE waiter_name_id = v_waiter_name_id;
    v_cred_record.failed_attempts := 0;
    v_cred_record.last_failed_at := NULL;
    v_cred_record.locked_until := NULL;
  END IF;

  -- Path E: Account Currently Locked -> run dummy crypt and return identical generic message (no counter increment; locked: false)
  IF v_cred_record.locked_until IS NOT NULL AND v_cred_record.locked_until > now() THEN
    PERFORM extensions.crypt(
      COALESCE(p_credential, ''),
      '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy'
    );
    INSERT INTO public.audit_logs (
      user_id, action, table_name, record_id, old_values, new_values, created_at
    ) VALUES (
      v_caller_id, 'waiter_credential_attempt_while_locked', 'waiter_credentials', v_waiter_name_id::text, NULL,
      jsonb_build_object('waiter_name', v_clean_name, 'locked_until', v_cred_record.locked_until),
      now()
    );
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Incorrect waiter credential or account unavailable',
      'locked', false
    );
  END IF;

  -- Path F: Credential Comparison
  IF extensions.crypt(COALESCE(p_credential, ''), v_cred_record.credential_hash) <> v_cred_record.credential_hash THEN
    v_new_failed := v_cred_record.failed_attempts + 1;

    -- Escalating Lockout Schedule: 5 -> 15m; 10 -> 1h; 15+ -> 24h (cap)
    IF v_new_failed >= 15 THEN
      v_lock_until := now() + interval '24 hours';
    ELSIF v_new_failed >= 10 THEN
      v_lock_until := now() + interval '1 hour';
    ELSIF v_new_failed >= 5 THEN
      v_lock_until := now() + interval '15 minutes';
    ELSE
      v_lock_until := NULL;
    END IF;

    UPDATE public.waiter_credentials
       SET failed_attempts = v_new_failed,
           locked_until = v_lock_until,
           last_failed_at = now(),
           updated_at = now()
     WHERE waiter_name_id = v_waiter_name_id;

    IF v_lock_until IS NOT NULL THEN
      INSERT INTO public.audit_logs (
        user_id, action, table_name, record_id, old_values, new_values, created_at
      ) VALUES (
        v_caller_id, 'waiter_account_locked', 'waiter_credentials', v_waiter_name_id::text, NULL,
        jsonb_build_object('waiter_name', v_clean_name, 'failed_attempts', v_new_failed, 'locked_until', v_lock_until),
        now()
      );
    ELSE
      INSERT INTO public.audit_logs (
        user_id, action, table_name, record_id, old_values, new_values, created_at
      ) VALUES (
        v_caller_id, 'waiter_credential_failed', 'waiter_credentials', v_waiter_name_id::text, NULL,
        jsonb_build_object('waiter_name', v_clean_name, 'failed_attempts', v_new_failed),
        now()
      );
    END IF;

    RETURN jsonb_build_object(
      'success', false,
      'error', 'Incorrect waiter credential or account unavailable',
      'locked', false
    );
  END IF;

  -- Path G: Credential Verified Successfully -> Reset failed counter and last_failed_at
  IF v_cred_record.failed_attempts > 0 OR v_cred_record.locked_until IS NOT NULL OR v_cred_record.last_failed_at IS NOT NULL THEN
    UPDATE public.waiter_credentials
       SET failed_attempts = 0,
           locked_until = NULL,
           last_failed_at = NULL,
           updated_at = now()
     WHERE waiter_name_id = v_waiter_name_id;
  END IF;

  INSERT INTO public.audit_logs (
    user_id, action, table_name, record_id, old_values, new_values, created_at
  ) VALUES (
    v_caller_id, 'waiter_credential_verified', 'waiter_credentials', v_waiter_name_id::text, NULL,
    jsonb_build_object('waiter_name', v_clean_name),
    now()
  );

  -- 7. Idempotency Check (Evaluated only AFTER credential verification succeeds)
  IF p_client_request_id IS NOT NULL THEN
    SELECT * INTO v_existing_order
      FROM public.orders
     WHERE client_request_id = p_client_request_id;

    IF v_existing_order.id IS NOT NULL THEN
      -- Replay by same user and same waiter name: return existing order safely
      IF v_existing_order.waiter_id = v_waiter_id
         AND lower(trim(v_existing_order.waiter_name)) = lower(trim(v_clean_name)) THEN
        RETURN jsonb_build_object(
          'success', true,
          'duplicate', true,
          'id', v_existing_order.id,
          'order_id', v_existing_order.id,
          'order_number', v_existing_order.order_number,
          'table_id', v_existing_order.table_id,
          'waiter_id', v_existing_order.waiter_id,
          'waiter_name', v_existing_order.waiter_name,
          'order_type', v_existing_order.order_type,
          'order_status', v_existing_order.order_status,
          'payment_status', v_existing_order.payment_status,
          'subtotal', v_existing_order.subtotal,
          'tax_amount', v_existing_order.tax_amount,
          'service_charge', v_existing_order.service_charge,
          'total_amount', v_existing_order.total_amount,
          'notes', v_existing_order.notes,
          'created_at', v_existing_order.created_at
        );
      ELSE
        -- Idempotency conflict: request ID was previously used for a different staff attribution
        INSERT INTO public.audit_logs (
          user_id, action, table_name, record_id, old_values, new_values, created_at
        ) VALUES (
          v_caller_id, 'order_idempotency_conflict', 'orders', v_existing_order.id::text, NULL,
          jsonb_build_object(
            'client_request_id', p_client_request_id,
            'existing_waiter_id', v_existing_order.waiter_id,
            'attempted_waiter_id', v_waiter_id,
            'existing_waiter_name', v_existing_order.waiter_name,
            'attempted_waiter_name', v_clean_name
          ),
          now()
        );

        RETURN jsonb_build_object(
          'success', false,
          'error', 'Idempotency conflict: request ID already associated with another staff attribution.',
          'conflict', true
        );
      END IF;
    END IF;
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

  -- 12. Insert order master record with waiter_name & client_request_id (Protected against concurrent race)
  BEGIN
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
      client_request_id,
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
      p_client_request_id,
      now(),
      now()
    ) RETURNING id INTO v_new_order_id;
  EXCEPTION WHEN unique_violation THEN
    -- A concurrent transaction inserted with this client_request_id
    IF p_client_request_id IS NOT NULL THEN
      SELECT * INTO v_existing_order
        FROM public.orders
       WHERE client_request_id = p_client_request_id;

      IF v_existing_order.id IS NOT NULL THEN
        IF v_existing_order.waiter_id = v_waiter_id
           AND lower(trim(v_existing_order.waiter_name)) = lower(trim(v_clean_name)) THEN
          RETURN jsonb_build_object(
            'success', true,
            'duplicate', true,
            'id', v_existing_order.id,
            'order_id', v_existing_order.id,
            'order_number', v_existing_order.order_number,
            'table_id', v_existing_order.table_id,
            'waiter_id', v_existing_order.waiter_id,
            'waiter_name', v_existing_order.waiter_name,
            'order_type', v_existing_order.order_type,
            'order_status', v_existing_order.order_status,
            'payment_status', v_existing_order.payment_status,
            'subtotal', v_existing_order.subtotal,
            'tax_amount', v_existing_order.tax_amount,
            'service_charge', v_existing_order.service_charge,
            'total_amount', v_existing_order.total_amount,
            'notes', v_existing_order.notes,
            'created_at', v_existing_order.created_at
          );
        ELSE
          INSERT INTO public.audit_logs (
            user_id, action, table_name, record_id, old_values, new_values, created_at
          ) VALUES (
            v_caller_id, 'order_idempotency_conflict', 'orders', v_existing_order.id::text, NULL,
            jsonb_build_object(
              'client_request_id', p_client_request_id,
              'existing_waiter_id', v_existing_order.waiter_id,
              'attempted_waiter_id', v_waiter_id,
              'existing_waiter_name', v_existing_order.waiter_name,
              'attempted_waiter_name', v_clean_name
            ),
            now()
          );

          RETURN jsonb_build_object(
            'success', false,
            'error', 'Idempotency conflict: request ID already associated with another staff attribution.',
            'conflict', true
          );
        END IF;
      END IF;
    END IF;
    RAISE;
  END;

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
    'success', true,
    'duplicate', false,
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

REVOKE ALL ON FUNCTION public.create_waiter_order(text, bigint, jsonb, text, uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_waiter_order(text, bigint, jsonb, text, uuid, text, text, uuid) TO authenticated;

-- Notify PostgREST to reload schema cache
NOTIFY pgrst, 'reload schema';

COMMIT;
