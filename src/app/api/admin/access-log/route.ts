import { NextResponse } from "next/server";
import { requireAdmin } from "@/services/auth-session";
import { listAccessEvents } from "@/services/access-log";
import { summarizeUsers } from "@/lib/access-log-rules";

export const dynamic = "force-dynamic";

/** GET /api/admin/access-log — acessos dos últimos 90 dias e a lista de usuários (somente administradores). */
export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const noStore = { "Cache-Control": "no-store" };
  try {
    const now = new Date();
    const events = await listAccessEvents(now);
    return NextResponse.json({ events, users: summarizeUsers(events, now), asOf: now.toISOString() }, { headers: noStore });
  } catch (e) {
    return NextResponse.json({ error: "ACCESS_LOG_FAILED", message: e instanceof Error ? e.message : "erro" }, { status: 502, headers: noStore });
  }
}
