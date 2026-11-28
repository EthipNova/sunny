import { supabase } from "../lib/supabase";

export type ChefOrderStatus = "placed" | "accepted" | "preparing" | "ready";

export interface ChefOrderItem {
  id: number;
  item_name: string;
  quantity: number;
  special_instructions?: string | null;
}

export interface ChefOrder {
  id: number;
  order_number: string;
  table_id: number | null;
  order_type: "dine_in" | "takeaway";
  order_status: ChefOrderStatus;
  notes?: string | null;
  created_at: string;
  order_items: ChefOrderItem[] | null;
}

const transitions: Partial<Record<ChefOrderStatus, ChefOrderStatus>> = {
  placed: "accepted",
  accepted: "preparing",
  preparing: "ready",
};

export async function fetchChefQueue(): Promise<ChefOrder[]> {
  const { data, error } = await supabase
    .from("orders")
    .select(
      "id, order_number, table_id, order_type, order_status, notes, created_at, order_items(id, item_name, quantity, special_instructions)"
    )
    .in("order_status", ["placed", "accepted", "preparing", "ready"])
    .order("created_at", { ascending: true });

  console.log("[CHEF-DEBUG] fetch orders", {
    rowCount: data?.length ?? 0,
    error: error ? { message: error.message, code: error.code } : null,
  });

  if (error) {
    throw new Error(`Failed to fetch orders and order_items: ${error.message}`);
  }

  return (data ?? []) as ChefOrder[];
}

export function subscribeChefQueue(
  onUpdate: () => void,
  onError: (message: string) => void
): () => void {
  const channel = supabase
    .channel("chef-live-queue")
    .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, onUpdate)
    .on("postgres_changes", { event: "*", schema: "public", table: "order_items" }, onUpdate)
    .subscribe((status, error) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        onError(`Chef realtime subscription failed (${status}): ${error?.message ?? "No details returned."}`);
      }
    });

  return () => {
    supabase.removeChannel(channel);
  };
}

export async function updateChefOrderStatus(
  orderId: number,
  currentStatus: ChefOrderStatus,
  nextStatus: ChefOrderStatus
): Promise<void> {
  if (transitions[currentStatus] !== nextStatus) {
    throw new Error(`Invalid Chef order status transition: ${currentStatus} to ${nextStatus}.`);
  }

  const { data, error } = await supabase
    .from("orders")
    .update({ order_status: nextStatus, updated_at: new Date().toISOString() })
    .eq("id", orderId)
    .eq("order_status", currentStatus)
    .select("id, order_status");

  if (error) {
    throw new Error(
      `Failed to update orders.order_status from ${currentStatus} to ${nextStatus}: ${error.message}`
    );
  }

  if (!data?.length) {
    throw new Error(
      `Failed to update orders.order_status from ${currentStatus} to ${nextStatus}: update returned 0 rows.`
    );
  }
}
