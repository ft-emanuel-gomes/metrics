import { NextRequest, NextResponse } from "next/server";
import { getSquad } from "@/services/squad-registry";
import { getAuthSession } from "@/services/auth-session";
import { fetchUpstreamWip } from "@/services/upstream-wip";
import { matchesFilter } from "@/services/metrics-from-raw";
import { DEFAULT_ISSUE_TYPES } from "@/services/dashboard-data";

export const dynamic = "force-dynamic";

/** GET /api/upstream-wip/[squad]?issueType=... — WIP Upstream (Backlog a Selecionado para Desenvolvimento). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ squad: string }> }) {
  const { squad: slug } = await params;
  const squad = await getSquad(slug);
  if (!squad) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  // Mesmas regras de acesso da página do dashboard
  const session = await getAuthSession();
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  if (!session.isAdmin && !session.allowedSquads.includes(slug)) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  // Mesmo filtro de Tipos da tela; Kaizen e Design nunca entram no Upstream (a busca já os exclui)
  const param = request.nextUrl.searchParams.get("issueType")?.split(",").filter(Boolean);
  const types = param && param.length > 0 ? param : DEFAULT_ISSUE_TYPES;
  const noStore = { "Cache-Control": "no-store" };
  try {
    return NextResponse.json(await fetchUpstreamWip(squad, (t) => matchesFilter(t, types)), { headers: noStore });
  } catch (e) {
    return NextResponse.json({ error: "UPSTREAM_FAILED", message: e instanceof Error ? e.message : "erro" }, { status: 502, headers: noStore });
  }
}
