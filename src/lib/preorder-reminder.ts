/** Pengingat deadline pre-order ke WA tim produksi (satu rangkuman per hari). Server-only. */
import { getSupabaseAdmin } from "./supabase-admin";
import { getFonnteConfigs, normalizeWhatsappTarget, sendFonnteMessage } from "./fonnte";
import { daysToDeadline, deadlineText, isPreorderWaiting, isReminderDay } from "./preorder";

const TABLE = "preorder_reminder_settings";

export type ReminderSettings = { enabled: boolean; numbers: string; ready: boolean };
export type ReminderOrder = {
  order_number: string;
  customer_name: string | null;
  preorder_deadline: string;
  shipping_notes?: string | null;
  items: { product_name: string | null; series: string | null; kain: string | null; color: string | null; size: string | null; quantity: number | null }[];
};

export const parseNumbers = (raw: string) => [...new Set(String(raw || "").split(/[,\n;]+/).map(normalizeWhatsappTarget).filter(Boolean))];

export function buildReminderMessage(orders: ReminderOrder[], now = new Date()): string {
  const blocks = [...orders]
    .sort((a, b) => a.preorder_deadline.localeCompare(b.preorder_deadline))
    .map((order) => {
      const date = new Date(`${order.preorder_deadline}T00:00:00Z`).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
      return [
        `*${deadlineText(daysToDeadline(order.preorder_deadline, now))}* · ${date}`,
        `${order.order_number} · ${order.customer_name || "-"}`,
        ...order.items.map((i) => `• ${[i.product_name, i.series, i.kain, i.color, i.size].filter((v) => v && v.toLowerCase() !== "default").join(" · ")} x${i.quantity || 1}`),
        ...(order.shipping_notes ? [`Catatan: ${order.shipping_notes}`] : []),
      ].join("\n");
    });
  return ["*Pengingat deadline Pre-Order SAMAQU*", ...blocks].join("\n\n");
}

export async function getReminderSettings(): Promise<ReminderSettings> {
  const { data, error } = await getSupabaseAdmin().from(TABLE).select("enabled, numbers").eq("id", 1).maybeSingle();
  return { enabled: data?.enabled === true, numbers: String(data?.numbers || ""), ready: !error };
}

export async function saveReminderSettings(enabled: boolean, numbers: string): Promise<void> {
  const { error } = await getSupabaseAdmin().from(TABLE).upsert({ id: 1, enabled, numbers: parseNumbers(numbers).join(",") });
  if (error) throw new Error(error.message);
}

async function waitingOrders(): Promise<ReminderOrder[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("orders")
    .select("order_number, customer_name, status, is_preorder, preorder_ready_at, preorder_deadline, shipping_notes, order_items(product_name, series, kain, color, size, quantity, is_preorder_item)")
    .eq("is_preorder", true)
    .is("preorder_ready_at", null)
    .not("preorder_deadline", "is", null)
    // Hanya yang sudah dibayar: PO web yang belum dibayar (pending) belum perlu masuk jadwal produksi.
    .eq("status", "diproses");
  if (error) throw new Error(error.message);
  return ((data || []) as any[]).filter(isPreorderWaiting).map((o) => ({
    ...o,
    items: (o.order_items || []).filter((i: any) => i.is_preorder_item !== false),
  }));
}

async function send(numbers: string, message: string): Promise<boolean> {
  const { customer } = await getFonnteConfigs(); // device customer: token admin = nomor yang bisa jadi penerima
  const targets = parseNumbers(numbers).join(",");
  return Boolean(targets) && customer.enabled && sendFonnteMessage(customer.token, targets, message);
}

/** Tombol "Tes kirim": semua PO yang menunggu stok, tanpa melihat jadwal. */
export async function sendReminderTest(): Promise<{ ok: boolean; count: number }> {
  const { numbers } = await getReminderSettings();
  const orders = await waitingOrders();
  const body = orders.length ? buildReminderMessage(orders) : "Belum ada pre-order yang menunggu stok.";
  return { ok: await send(numbers, `[TES]\n${body}`), count: orders.length };
}

/** Dipanggil cron tiap jam; mengirim paling banyak sekali sehari, mulai pukul 08.00 WIB. */
export async function runPreorderReminder(now = new Date()): Promise<string> {
  const wib = new Date(now.getTime() + 7 * 3600_000);
  if (wib.getUTCHours() < 8 || wib.getUTCHours() >= 17) return "di luar jam";
  const settings = await getReminderSettings();
  if (!settings.enabled || !settings.numbers) return "mati";
  const due = (await waitingOrders()).filter((o) => isReminderDay(daysToDeadline(o.preorder_deadline, now)));
  if (!due.length) return "tidak ada yang jatuh tempo";

  // Klaim hari ini dulu supaya dua cron tidak mengirim dobel.
  const today = wib.toISOString().slice(0, 10);
  const admin = getSupabaseAdmin();
  const { data } = await admin.from(TABLE).update({ last_sent_date: today }).eq("id", 1).or(`last_sent_date.is.null,last_sent_date.lt.${today}`).select("id");
  if (!data?.length) return "sudah terkirim hari ini";

  if (await send(settings.numbers, buildReminderMessage(due, now))) return `terkirim (${due.length} PO)`;
  await admin.from(TABLE).update({ last_sent_date: null }).eq("id", 1); // gagal: dicoba lagi jam berikutnya
  return "gagal kirim";
}
