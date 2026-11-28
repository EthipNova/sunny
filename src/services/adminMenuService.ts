import { supabase } from "../lib/supabase.ts";

export interface MenuCategoryOption {
  id: number;
  name: string;
  description?: string | null;
  image_url?: string | null;
  display_order: number;
  is_active: boolean;
  created_at?: string;
}

export interface DishRecord {
  id: number;
  category_id: number | null;
  category_name?: string;
  name: string;
  description: string;
  image_url: string;
  price: number;
  is_available: boolean;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateDishInput {
  name: string;
  category_id: number;
  price: number;
  description?: string;
  image_url: string;
  is_available?: boolean;
  uploadedStoragePath?: string;
}

export interface UpdateDishInput {
  name?: string;
  category_id?: number;
  price?: number;
  description?: string;
  image_url?: string;
  is_available?: boolean;
  uploadedStoragePath?: string;
}

const STORAGE_BUCKET = "menu-images";

/**
 * Extract the storage object path inside `menu-images` from a Supabase public URL.
 * Returns null if the URL is an external URL not hosted in this bucket.
 */
function extractStoragePathFromUrl(imageUrl: string): string | null {
  if (!imageUrl) return null;
  const marker = `/storage/v1/object/public/${STORAGE_BUCKET}/`;
  const idx = imageUrl.indexOf(marker);
  if (idx !== -1) {
    return decodeURIComponent(imageUrl.slice(idx + marker.length).split("?")[0]);
  }
  if (imageUrl.startsWith("dishes/")) {
    return imageUrl;
  }
  return null;
}

export class AdminMenuService {
  /**
   * Upload image file to Supabase Storage bucket 'menu-images'.
   * Throws an error if validation or Storage upload fails.
   */
  static async uploadDishImage(file: File): Promise<{ url: string; path: string }> {
    const validTypes = ["image/jpeg", "image/png", "image/webp", "image/jpg"];
    if (!validTypes.includes(file.type)) {
      throw new Error(`Invalid image type (${file.type}). Supported formats are JPG, JPEG, PNG, and WebP.`);
    }

    const maxSize = 5 * 1024 * 1024;
    if (file.size > maxSize) {
      throw new Error(`Image file size (${(file.size / 1024 / 1024).toFixed(2)} MB) exceeds the 5MB limit.`);
    }

    const ext = file.name.split(".").pop()?.toLowerCase() || "webp";
    const uniqueId =
      typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `img_${Date.now()}`;
    const filePath = `dishes/${Date.now()}_${uniqueId}.${ext}`;

    const { data, error } = await supabase.storage.from(STORAGE_BUCKET).upload(filePath, file, {
      contentType: file.type,
      cacheControl: "3600",
      upsert: false,
    });

    if (error) {
      const hint = error.message.toLowerCase().includes("bucket not found")
        ? " Please run supabase/migrations/20261128_admin_menu_management.sql in the Supabase SQL Editor to create the 'menu-images' bucket and policies."
        : "";
      throw new Error(`Failed to upload image to Supabase Storage (${STORAGE_BUCKET}): ${error.message}.${hint}`);
    }

    const { data: publicUrlData } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(data.path);
    if (!publicUrlData?.publicUrl) {
      throw new Error("Image uploaded, but failed to generate public URL.");
    }

    return { url: publicUrlData.publicUrl, path: data.path };
  }

  /**
   * Safely remove a file from Supabase Storage only if no other dish references it.
   * Returns structured status so callers can report cleanup failures clearly.
   */
  static async removeStorageImageIfUnused(
    imageUrl: string,
    excludeDishId?: number
  ): Promise<{ removed: boolean; skipped?: boolean; error?: string }> {
    const storagePath = extractStoragePathFromUrl(imageUrl);
    if (!storagePath) {
      return { removed: false, skipped: true };
    }

    try {
      let query = supabase.from("menu_items").select("id").eq("image_url", imageUrl);
      if (excludeDishId !== undefined) {
        query = query.neq("id", excludeDishId);
      }
      const { data: otherDishes, error: checkError } = await query.limit(1);
      if (checkError) {
        return {
          removed: false,
          error: `Could not verify image references before cleanup: ${checkError.message}`,
        };
      }
      if (otherDishes && otherDishes.length > 0) {
        return { removed: false, skipped: true }; // Still referenced by another dish
      }

      const { error: removeError } = await supabase.storage.from(STORAGE_BUCKET).remove([storagePath]);
      if (removeError) {
        return {
          removed: false,
          error: `Storage image cleanup failed (${storagePath}): ${removeError.message}`,
        };
      }
      return { removed: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { removed: false, error: `Storage image cleanup failed: ${msg}` };
    }
  }

  /**
   * Fetch active menu categories from Supabase `menu_categories`
   */
  static async fetchCategories(): Promise<MenuCategoryOption[]> {
    const { data, error } = await supabase
      .from("menu_categories")
      .select("id, name, description, image_url, display_order, is_active, created_at")
      .eq("is_active", true)
      .order("display_order", { ascending: true })
      .order("id", { ascending: true });

    if (error) {
      throw new Error(`Failed to fetch menu categories: ${error.message}`);
    }

    return (data || []).map((c) => ({
      id: Number(c.id),
      name: c.name,
      description: c.description,
      image_url: c.image_url,
      display_order: Number(c.display_order ?? 0),
      is_active: Boolean(c.is_active),
      created_at: c.created_at,
    }));
  }

  /**
   * Fetch all dishes from Supabase `menu_items` with category details
   */
  static async fetchDishes(): Promise<DishRecord[]> {
    const { data, error } = await supabase
      .from("menu_items")
      .select("id, category_id, name, description, image_url, price, is_available, created_by, created_at, updated_at, category:menu_categories(id, name)")
      .order("id", { ascending: true });

    if (error) {
      throw new Error(`Failed to fetch menu items: ${error.message}`);
    }

    return (data || []).map((item: {
      id: number | string;
      category_id: number | string | null;
      category?: { name?: string } | null;
      name: string;
      description?: string | null;
      image_url?: string | null;
      price: number | string;
      is_available: boolean;
      created_by?: string | null;
      created_at?: string | null;
      updated_at?: string | null;
    }) => ({
      id: Number(item.id),
      category_id: item.category_id !== null && item.category_id !== undefined ? Number(item.category_id) : null,
      category_name: item.category?.name || undefined,
      name: item.name,
      description: item.description || "",
      image_url: item.image_url || "",
      price: Number(item.price),
      is_available: Boolean(item.is_available),
      created_by: item.created_by,
      created_at: item.created_at || "",
      updated_at: item.updated_at || "",
    }));
  }

  /**
   * Create a new dish in Supabase `menu_items`
   */
  static async createDish(input: CreateDishInput, adminUserId: string): Promise<DishRecord> {
    if (!input.name.trim()) throw new Error("Dish name is required.");
    if (!input.category_id) throw new Error("Category is required.");
    if (isNaN(input.price) || input.price <= 0) throw new Error("Price must be a valid number greater than 0 ETB.");
    if (!input.image_url || !input.image_url.trim()) {
      throw new Error("Dish image is mandatory. Please upload an image or provide an image URL.");
    }

    const { data, error } = await supabase
      .from("menu_items")
      .insert({
        name: input.name.trim(),
        category_id: input.category_id,
        price: input.price,
        description: input.description?.trim() || "",
        image_url: input.image_url.trim(),
        is_available: input.is_available !== undefined ? input.is_available : true,
        created_by: adminUserId,
      })
      .select("id, category_id, name, description, image_url, price, is_available, created_by, created_at, updated_at")
      .single();

    if (error || !data) {
      // Clean up newly uploaded image if database insert failed
      if (input.uploadedStoragePath) {
        await supabase.storage.from(STORAGE_BUCKET).remove([input.uploadedStoragePath]).catch(() => {});
      }
      throw new Error(`Failed to save dish to database: ${error?.message || "Unknown database error"}`);
    }

    const createdRecord: DishRecord = {
      id: Number(data.id),
      category_id: data.category_id !== null ? Number(data.category_id) : input.category_id,
      name: data.name,
      description: data.description || "",
      image_url: data.image_url || "",
      price: Number(data.price),
      is_available: Boolean(data.is_available),
      created_by: data.created_by,
      created_at: data.created_at,
      updated_at: data.updated_at,
    };

    await this.recordAuditLog({
      adminUserId,
      action: "CREATE_DISH",
      tableName: "menu_items",
      recordId: String(createdRecord.id),
      newValues: {
        name: createdRecord.name,
        price: createdRecord.price,
        category_id: createdRecord.category_id,
        image_url: createdRecord.image_url,
        is_available: createdRecord.is_available,
      },
    });

    return createdRecord;
  }

  /**
   * Update an existing dish in Supabase `menu_items`
   */
  static async updateDish(dishId: number, input: UpdateDishInput, adminUserId: string): Promise<DishRecord> {
    if (input.name !== undefined && !input.name.trim()) throw new Error("Dish name cannot be empty.");
    if (input.price !== undefined && (isNaN(input.price) || input.price <= 0)) {
      throw new Error("Price must be a valid number greater than 0 ETB.");
    }
    if (input.image_url !== undefined && !input.image_url.trim()) {
      throw new Error("Dish image cannot be empty.");
    }

    // Load current state from Supabase for audit diff and old image cleanup
    const { data: oldDish, error: fetchError } = await supabase
      .from("menu_items")
      .select("id, category_id, name, description, image_url, price, is_available")
      .eq("id", dishId)
      .maybeSingle();

    if (fetchError) {
      if (input.uploadedStoragePath) {
        await supabase.storage.from(STORAGE_BUCKET).remove([input.uploadedStoragePath]).catch(() => {});
      }
      throw new Error(`Failed to load existing dish: ${fetchError.message}`);
    }
    if (!oldDish) {
      if (input.uploadedStoragePath) {
        await supabase.storage.from(STORAGE_BUCKET).remove([input.uploadedStoragePath]).catch(() => {});
      }
      throw new Error(`Dish with ID ${dishId} not found in database.`);
    }

    const updatePayload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (input.name !== undefined) updatePayload.name = input.name.trim();
    if (input.category_id !== undefined) updatePayload.category_id = input.category_id;
    if (input.price !== undefined) updatePayload.price = input.price;
    if (input.description !== undefined) updatePayload.description = input.description.trim();
    if (input.image_url !== undefined) updatePayload.image_url = input.image_url.trim();
    if (input.is_available !== undefined) updatePayload.is_available = input.is_available;

    const { data, error } = await supabase
      .from("menu_items")
      .update(updatePayload)
      .eq("id", dishId)
      .select("id, category_id, name, description, image_url, price, is_available, created_by, created_at, updated_at")
      .single();

    if (error || !data) {
      if (input.uploadedStoragePath) {
        await supabase.storage.from(STORAGE_BUCKET).remove([input.uploadedStoragePath]).catch(() => {});
      }
      throw new Error(`Failed to update dish: ${error?.message || "Unknown database error"}`);
    }

    // If image was replaced, clean up old Storage image only after DB update succeeded
    if (input.image_url && oldDish.image_url && input.image_url.trim() !== oldDish.image_url) {
      await this.removeStorageImageIfUnused(oldDish.image_url, dishId);
    }

    const updatedRecord: DishRecord = {
      id: Number(data.id),
      category_id: data.category_id !== null ? Number(data.category_id) : null,
      name: data.name,
      description: data.description || "",
      image_url: data.image_url || "",
      price: Number(data.price),
      is_available: Boolean(data.is_available),
      created_by: data.created_by,
      created_at: data.created_at,
      updated_at: data.updated_at,
    };

    await this.recordAuditLog({
      adminUserId,
      action: "UPDATE_DISH",
      tableName: "menu_items",
      recordId: String(dishId),
      oldValues: {
        name: oldDish.name,
        price: oldDish.price,
        category_id: oldDish.category_id,
        image_url: oldDish.image_url,
        is_available: oldDish.is_available,
      },
      newValues: updatePayload,
    });

    return updatedRecord;
  }

  /**
   * Toggle dish availability in Supabase
   */
  static async toggleAvailability(dishId: number, currentStatus: boolean, adminUserId: string): Promise<boolean> {
    const newStatus = !currentStatus;
    await this.updateDish(dishId, { is_available: newStatus }, adminUserId);
    return newStatus;
  }

  /**
   * Permanently delete a dish from `public.menu_items` and clean up its Storage image if unused.
   * Historical order_items / bill_items keep their item_name & unit_price snapshots (menu_item_id ON DELETE SET NULL).
   * Database deletion never fails solely because image cleanup fails; any cleanup error is returned clearly.
   */
  static async deleteDish(
    dishId: number,
    adminUserId: string
  ): Promise<{ deleted: boolean; imageCleanupError?: string; message: string }> {
    // 1. Verify authenticated session & active admin role
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData?.user) {
      throw new Error("Authentication required. Please sign in as an active administrator.");
    }

    const { data: adminProfile, error: profError } = await supabase
      .from("profiles")
      .select("id, role, is_active")
      .eq("id", authData.user.id)
      .maybeSingle();

    if (profError) {
      throw new Error(`Failed to verify administrator permissions: ${profError.message}`);
    }
    if (!adminProfile || adminProfile.role !== "admin" || !adminProfile.is_active) {
      throw new Error("Unauthorized: Only active administrators can delete dishes.");
    }

    // 2. Fetch dish info (including image_url) before deleting
    const { data: existingDish, error: fetchError } = await supabase
      .from("menu_items")
      .select("id, name, image_url")
      .eq("id", dishId)
      .maybeSingle();

    if (fetchError) {
      throw new Error(`Failed to look up dish before deletion: ${fetchError.message}`);
    }
    if (!existingDish) {
      throw new Error(`Dish with ID ${dishId} was not found or has already been deleted.`);
    }

    // 3. Permanently delete from public.menu_items and verify deletion via .select()
    const { data: deletedRows, error: deleteError } = await supabase
      .from("menu_items")
      .delete()
      .eq("id", dishId)
      .select("id");

    if (deleteError) {
      throw new Error(`Failed to delete dish from database: ${deleteError.message}`);
    }
    if (!deletedRows || deletedRows.length === 0) {
      throw new Error("Dish could not be deleted. Please verify your Admin RLS permissions.");
    }

    // 4. Record audit log
    await this.recordAuditLog({
      adminUserId: adminProfile.id || adminUserId,
      action: "DELETE_DISH",
      tableName: "menu_items",
      recordId: String(dishId),
      oldValues: {
        id: existingDish.id,
        name: existingDish.name,
        image_url: existingDish.image_url,
      },
    });

    // 5. Clean up associated Storage image if no other dish references it
    let imageCleanupError: string | undefined;
    if (existingDish.image_url) {
      const cleanupRes = await this.removeStorageImageIfUnused(existingDish.image_url, dishId);
      if (cleanupRes.error) {
        imageCleanupError = cleanupRes.error;
      }
    }

    return {
      deleted: true,
      imageCleanupError,
      message: `Dish "${existingDish.name}" permanently deleted.`,
    };
  }

  /**
   * Record action in Supabase `audit_logs`
   */
  static async recordAuditLog(params: {
    adminUserId: string;
    action: string;
    tableName: string;
    recordId: string;
    oldValues?: unknown;
    newValues?: unknown;
  }) {
    const entry = {
      user_id: params.adminUserId,
      action: params.action,
      table_name: params.tableName,
      record_id: params.recordId,
      old_values: params.oldValues || null,
      new_values: params.newValues || null,
    };

    const { error } = await supabase.from("audit_logs").insert([entry]);
    if (error) {
      console.warn("[AdminMenuService] Audit log insertion warning:", error.message);
    }
  }
}
