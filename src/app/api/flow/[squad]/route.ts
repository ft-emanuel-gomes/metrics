import { NextRequest, NextResponse } from "next/server";
import { getSquad } from "@/services/squad-registry";
import { getAuthSession } from "@/services/auth-session";
import { FLOW_PERIODS, type FlowPeriod } from "@/services/flow-cfd";
import { bordoFlow } from "@/services/bordo-data";

export const dynamic = "force-dynamic";

/** GET /api/flow/[squad]?issueType=...&period=sprints|30|60|90 — CFD e Funil do Upstream do Computador de Bordo. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ squad: string }> }) {
  const { squad: slug } = await params;
  const squad = await getSquad(slug);
  if (!squad) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  // Mesmas regras de acesso da página do dashboard
  const session = await getAuthSession();
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  if (!session.isAdmin && !session.allowedSquads.includes(slug)) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  const sp = request.nextUrl.searchParams;
  const param = sp.get("issueType")?.split(",").filter(Boolean);
  const periodParam = sp.get("period") ?? "sprints";
  if (!(FLOW_PERIODS as readonly string[]).includes(periodParam)) return NextResponse.json({ error: "INVALID", message: "Período inválido." }, { status: 400 });
  const noStore = { "Cache-Control": "no-store" };
  try {
    // Cache de 10 min do Computador de Bordo (atualização automática ou "Update")
    const { data, updatedAt } = await bordoFlow(squad, param, periodParam as FlowPeriod);
    return NextResponse.json({ ...data, updatedAt }, { headers: noStore });
  } catch (e) {
    return NextResponse.json({ error: "FLOW_FAILED", message: e instanceof Error ? e.message : "erro" }, { status: 502, headers: noStore });
  }
}
