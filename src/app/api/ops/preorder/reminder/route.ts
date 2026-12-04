import { NextRequest, NextResponse } from "next/server";
import { isOpsAdmin, unauthorized } from "@/lib/ops-auth";
import { getReminderSettings, saveReminderSettings, sendReminderTest } from "@/lib/preorder-reminder";

export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  return NextResponse.json(await getReminderSettings());
}

export async function POST(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const body = await req.json().catch(() => null);
  try {
    if (body?.action === "test") {
      const result = await sendReminderTest();
      if (!result.ok) return NextResponse.json({ error: "WhatsApp gagal terkirim" }, { status: 502 });
      return NextResponse.json(result);
    }
    await saveReminderSettings(body?.enabled === true, String(body?.numbers || ""));
    return NextResponse.json(await getReminderSettings());
  } catch (e) {
    console.error("[OPS] pengingat preorder:", e);
    return NextResponse.json({ error: "Gagal menyimpan pengaturan" }, { status: 500 });
  }
}
