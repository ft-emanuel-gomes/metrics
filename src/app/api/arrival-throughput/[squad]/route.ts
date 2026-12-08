import { NextRequest, NextResponse } from "next/server";
import { getSquad } from "@/services/squad-registry";
import { getAuthSession } from "@/services/auth-session";
import { fetchArrivalThroughputInputs } from "@/services/arrival-throughput";
import { matchesFilter } from "@/services/metrics-from-raw";
import { DEFAULT_ISSUE_TYPES } from "@/services/dashboard-data";

// Computador de Bordo: vigente e próxima em tempo real (concluídas em cache de 1h no serviço).
export const dynamic = "force-dynamic";

/** GET /api/arrival-throughput/[squad]?issueType=... — Arrival e Throughput das 3 últimas sprints, vigente e próxima. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ squad: string }> }) {
  const { squad: slug } = await params;
  const squad = await getSquad(slug);
  if (!squad) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  // Mesmas regras de acesso da página do dashboard
  const session = await getAuthSession();
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  if (!session.isAdmin && !session.allowedSquads.includes(slug)) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  const param = request.nextUrl.searchParams.get("issueType")?.split(",").filter(Boolean);
  const types = param && param.length > 0 ? param : DEFAULT_ISSUE_TYPES;
  const noStore = { "Cache-Control": "no-store" };
  try {
    const sprints = await fetchArrivalThroughputInputs(squad, (t) => matchesFilter(t, types), [...types].sort().join(","));
    return NextResponse.json({ sprints }, { headers: noStore });
  } catch (e) {
    return NextResponse.json({ error: "ARRIVAL_FAILED", message: e instanceof Error ? e.message : "erro" }, { status: 502, headers: noStore });
  }
}
