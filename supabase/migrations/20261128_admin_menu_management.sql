-- ============================================================================
-- SUNNY BURGER — ADDITIVE MIGRATION: Admin Menu Management & Storage Security
-- File: supabase/migrations/20261128_admin_menu_management.sql
-- ============================================================================
-- Purpose:
--   1. Grant authenticated INSERT, UPDATE, DELETE on menu_items & menu_categories
--      so RLS policies can authorize Admin CRUD operations.
--   2. Harden RLS policies on menu_items & menu_categories for Admin writes.
--   3. Create 'menu-images' Storage bucket with public read & Admin-only write RLS.
--   4. Ensure the provisioned Admin (heraniwudma64@gmail.com) has an active
--      'admin' profile row linked to her exact auth.users.id.
-- ============================================================================

-- 1. Table-level privileges for menu_categories & menu_items
GRANT SELECT ON public.menu_categories TO anon;
GRANT SELECT ON public.menu_items TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.menu_categories TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.menu_items TO authenticated;

-- 2. Harden RLS policies on menu_categories
ALTER TABLE public.menu_categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "categories_select_all" ON public.menu_categories;
CREATE POLICY "categories_select_all" ON public.menu_categories
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "categories_admin_all" ON public.menu_categories;
CREATE POLICY "categories_admin_all" ON public.menu_categories
  FOR ALL TO authenticated
  USING (public.current_user_role() = 'admin')
  WITH CHECK (public.current_user_role() = 'admin');

-- 3. Harden RLS policies on menu_items
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "menu_items_select_all" ON public.menu_items;
CREATE POLICY "menu_items_select_all" ON public.menu_items
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "menu_items_admin_all" ON public.menu_items;
CREATE POLICY "menu_items_admin_all" ON public.menu_items
  FOR ALL TO authenticated
  USING (public.current_user_role() = 'admin')
  WITH CHECK (public.current_user_role() = 'admin');

-- 4. Create 'menu-images' Supabase Storage bucket (public read, 5MB limit)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'menu-images',
  'menu-images',
  true,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/jpg']
)
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];

-- 5. Storage RLS policies for 'menu-images'
DROP POLICY IF EXISTS "menu_images_public_select" ON storage.objects;
CREATE POLICY "menu_images_public_select" ON storage.objects
  FOR SELECT TO public
  USING (bucket_id = 'menu-images');

DROP POLICY IF EXISTS "menu_images_admin_insert" ON storage.objects;
CREATE POLICY "menu_images_admin_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'menu-images'
    AND public.current_user_role() = 'admin'
  );

DROP POLICY IF EXISTS "menu_images_admin_update" ON storage.objects;
CREATE POLICY "menu_images_admin_update" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'menu-images'
    AND public.current_user_role() = 'admin'
  )
  WITH CHECK (
    bucket_id = 'menu-images'
    AND public.current_user_role() = 'admin'
  );

DROP POLICY IF EXISTS "menu_images_admin_delete" ON storage.objects;
CREATE POLICY "menu_images_admin_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'menu-images'
    AND public.current_user_role() = 'admin'
  );

-- 6. Ensure provisioned Admin profile exists for heraniwudma64@gmail.com
INSERT INTO public.profiles (id, full_name, email, role, is_active)
SELECT
  id,
  'Herani Wudma',
  email,
  'admin',
  true
FROM auth.users
WHERE email = 'heraniwudma64@gmail.com'
ORDER BY created_at ASC
LIMIT 1
ON CONFLICT (id) DO UPDATE SET
  role = 'admin',
  is_active = true,
  full_name = COALESCE(NULLIF(public.profiles.full_name, ''), 'Herani Wudma');
