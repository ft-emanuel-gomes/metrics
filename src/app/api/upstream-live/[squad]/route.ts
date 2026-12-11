import { NextRequest, NextResponse } from "next/server";
import { getSquad } from "@/services/squad-registry";
import { getAuthSession } from "@/services/auth-session";
import { bordoLive, bordoUpstreamLive } from "@/services/bordo-data";

export const dynamic = "force-dynamic";

/** GET /api/upstream-live/[squad]?issueType=... — big numbers do Upstream (Cycle Time do PM, Vazão e Estoque pronto). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ squad: string }> }) {
  const { squad: slug } = await params;
  const squad = await getSquad(slug);
  if (!squad) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  // Mesmas regras de acesso da página do dashboard
  const session = await getAuthSession();
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  if (!session.isAdmin && !session.allowedSquads.includes(slug)) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  const param = request.nextUrl.searchParams.get("issueType")?.split(",").filter(Boolean);
  const noStore = { "Cache-Control": "no-store" };
  try {
    // Cache de 10 min do Computador de Bordo (atualização automática ou "Update")
    // Vazão da sprint vigente do Downstream (mesmo cache dos big numbers do Downstream): entra na média da cobertura
    // do Estoque pronto depois de 50% da sprint. Falha nela não derruba o Upstream.
    const [{ data, updatedAt }, live] = await Promise.all([bordoUpstreamLive(squad, param), bordoLive(squad, param).catch(() => null)]);
    const l = live?.data;
    const downstreamCurrent =
      l && l.state === "active" ? { throughput: l.throughput.total, startDate: l.sprint.startDate, endDate: l.sprint.endDate, name: l.sprint.name } : null;
    return NextResponse.json({ live: data, downstreamCurrent, updatedAt }, { headers: noStore });
  } catch (e) {
    return NextResponse.json({ error: "UPSTREAM_LIVE_FAILED", message: e instanceof Error ? e.message : "erro" }, { status: 502, headers: noStore });
  }
}
