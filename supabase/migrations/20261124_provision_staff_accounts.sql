-- ============================================================================
-- SUNNY BURGER RESTAURANT MANAGEMENT SYSTEM
-- File: supabase/migrations/20261124_provision_staff_accounts.sql
-- ============================================================================
-- ⚠️ WARNING: NOT SUPPORTED FOR MANAGED SUPABASE PRODUCTION PROVISIONING
-- ============================================================================
-- This SQL script directly mutates internal Supabase auth tables (auth.users,
-- auth.identities). Direct manipulation of internal auth schemas is UNSUPPORTED
-- in managed Supabase production environments and can be broken by GoTrue
-- schema migrations or permission restrictions.
--
-- OFFICIAL PRODUCTION PROCEDURE:
-- Use the official TypeScript Admin API script instead:
--   SUPABASE_SERVICE_ROLE_KEY="<key>" node --env-file=.env --experimental-strip-types scripts/provision-staff.ts
--
-- This SQL script is retained ONLY as an emergency local/offline fallback for
-- non-managed PostgreSQL development environments.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
DECLARE
  v_encrypted_pw text;
  v_rec record;
  v_user_id uuid;
  v_identity_exists boolean;

  -- Array of staff accounts to provision
  staff_members CONSTANT jsonb := '[
    {
      "id": "00000000-0000-0000-0000-000000000001",
      "email": "admin@sunnyburger.com",
      "full_name": "Kidus Haile",
      "role": "admin",
      "phone": "0911-000-001"
    },
    {
      "id": "00000000-0000-0000-0000-000000000002",
      "email": "waiter1@sunnyburger.com",
      "full_name": "Selam Tesfaye",
      "role": "waiter",
      "phone": "0911-000-002"
    },
    {
      "id": "00000000-0000-0000-0000-000000000003",
      "email": "waiter2@sunnyburger.com",
      "full_name": "Daniel Kebede",
      "role": "waiter",
      "phone": "0911-000-003"
    },
    {
      "id": "00000000-0000-0000-0000-000000000004",
      "email": "chef1@sunnyburger.com",
      "full_name": "Chef Dawit Bekele",
      "role": "chef",
      "phone": "0911-000-004"
    },
    {
      "id": "00000000-0000-0000-0000-000000000005",
      "email": "cashier1@sunnyburger.com",
      "full_name": "Tigist Alem",
      "role": "cashier",
      "phone": "0911-000-005"
    }
  ]'::jsonb;

BEGIN
  -- Standard bcrypt hash for 'sunny123'
  v_encrypted_pw := crypt('sunny123', gen_salt('bf'));

  FOR v_rec IN SELECT * FROM jsonb_to_recordset(staff_members) AS x(
    id uuid,
    email text,
    full_name text,
    role text,
    phone text
  )
  LOOP
    -- 1. Check if user already exists in auth.users by email
    SELECT id INTO v_user_id
    FROM auth.users
    WHERE email = v_rec.email;

    IF v_user_id IS NULL THEN
      -- Create new auth user
      v_user_id := v_rec.id;

      INSERT INTO auth.users (
        id,
        instance_id,
        aud,
        role,
        email,
        encrypted_password,
        email_confirmed_at,
        raw_app_meta_data,
        raw_user_meta_data,
        created_at,
        updated_at
      ) VALUES (
        v_user_id,
        '00000000-0000-0000-0000-000000000000',
        'authenticated',
        'authenticated',
        v_rec.email,
        v_encrypted_pw,
        now(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        jsonb_build_object('full_name', v_rec.full_name, 'role', v_rec.role),
        now(),
        now()
      );
    ELSE
      -- Existing user: update password, confirmed timestamp, and metadata
      UPDATE auth.users
      SET
        encrypted_password = v_encrypted_pw,
        email_confirmed_at = COALESCE(email_confirmed_at, now()),
        raw_app_meta_data = '{"provider":"email","providers":["email"]}'::jsonb,
        raw_user_meta_data = jsonb_build_object('full_name', v_rec.full_name, 'role', v_rec.role),
        updated_at = now()
      WHERE id = v_user_id;
    END IF;

    -- 2. Ensure matching record exists in auth.identities (required by Supabase GoTrue)
    SELECT EXISTS (
      SELECT 1 FROM auth.identities
      WHERE user_id = v_user_id AND provider = 'email'
    ) INTO v_identity_exists;

    IF NOT v_identity_exists THEN
      INSERT INTO auth.identities (
        id,
        user_id,
        identity_data,
        provider,
        last_sign_in_at,
        created_at,
        updated_at
      ) VALUES (
        v_user_id::text,
        v_user_id,
        jsonb_build_object('sub', v_user_id::text, 'email', v_rec.email),
        'email',
        now(),
        now(),
        now()
      );
    ELSE
      UPDATE auth.identities
      SET
        identity_data = jsonb_build_object('sub', v_user_id::text, 'email', v_rec.email),
        updated_at = now()
      WHERE user_id = v_user_id AND provider = 'email';
    END IF;

    -- 3. Clean up any stale profile with same email under mismatched ID
    DELETE FROM public.profiles
    WHERE email = v_rec.email AND id <> v_user_id;

    -- 4. Upsert public.profiles record
    INSERT INTO public.profiles (
      id,
      full_name,
      email,
      role,
      phone,
      is_active,
      created_at,
      updated_at
    ) VALUES (
      v_user_id,
      v_rec.full_name,
      v_rec.email,
      v_rec.role,
      v_rec.phone,
      true,
      now(),
      now()
    )
    ON CONFLICT (id) DO UPDATE SET
      full_name = EXCLUDED.full_name,
      email = EXCLUDED.email,
      role = EXCLUDED.role,
      phone = EXCLUDED.phone,
      is_active = true,
      updated_at = now();

    RAISE NOTICE 'Provisioned account: % (%) with user ID: %', v_rec.email, v_rec.role, v_user_id;
  END LOOP;

  RAISE NOTICE 'All 5 staff accounts successfully provisioned and linked.';
END $$;
