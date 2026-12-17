import { NextRequest, NextResponse } from "next/server";
import { getSquad } from "@/services/squad-registry";
import { getAuthSession } from "@/services/auth-session";
import { bordoArrival } from "@/services/bordo-data";

// Computador de Bordo: cache de 10 min (atualização automática ou "Update"); concluídas em cache de 1h no serviço.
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
  const noStore = { "Cache-Control": "no-store" };
  try {
    const { data: sprints, updatedAt } = await bordoArrival(squad, param);
    // Squad Kanban: os pontos são meses (3 fechados + o vigente), não sprints
    return NextResponse.json({ sprints, kind: squad.methodology === "kanban" ? "window" : "sprint", updatedAt }, { headers: noStore });
  } catch (e) {
    return NextResponse.json({ error: "ARRIVAL_FAILED", message: e instanceof Error ? e.message : "erro" }, { status: 502, headers: noStore });
  }
}
