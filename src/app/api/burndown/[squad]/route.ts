import { NextRequest, NextResponse } from "next/server";
import { getSquadBySlug } from "@/config/squads";
import { getAuthSession } from "@/services/auth-session";
import { fetchSprintBurndown } from "@/services/jira-burndown";
import { matchesFilter } from "@/services/metrics-from-raw";
import { canFilterBurndownByPerson } from "@/services/tech-leadership";
import { UNASSIGNED_ID } from "@/metrics/sprint-executive";

// Burndown é sempre tempo real: sem cache do Next nem do app.
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * GET /api/burndown/[squad]?issueType=...&mode=cards|hours&person=<accountId>|none
 * - hours = Sub-task e Sub-bug em horas.
 * - person = filtro por colaborador ("none" = sem responsável). Só para administradores e para quem tem a role
 *   "Tech Leadership" no projeto da squad; para os demais, 403. A resposta diz se o usuário pode filtrar
 *   (canFilterPeople) e, nesse caso, traz a lista de pessoas da sprint.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ squad: string }> }) {
  const { squad: slug } = await params;
  const squad = getSquadBySlug(slug);
  if (!squad) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  // Mesmas regras de acesso da página do dashboard
  const session = await getAuthSession();
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  if (!session.isAdmin && !session.allowedSquads.includes(slug)) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  const sp = request.nextUrl.searchParams;
  const issueTypes = sp.get("issueType")?.split(",").filter(Boolean);
  const mode = sp.get("mode") === "hours" ? "hours" : "cards";
  const personParam = sp.get("person")?.trim();
  const canFilterPeople = await canFilterBurndownByPerson(session, squad);
  if (personParam && !canFilterPeople) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "O filtro por colaborador é só para administradores e Tech Leadership da squad." },
      { status: 403, headers: NO_STORE }
    );
  }
  const person = personParam ? (personParam === "none" ? UNASSIGNED_ID : personParam) : undefined;
  try {
    const data = await fetchSprintBurndown(squad, issueTypes && issueTypes.length > 0 ? (t) => matchesFilter(t, issueTypes) : undefined, mode, {
      person,
      includePeople: canFilterPeople,
    });
    return NextResponse.json({ burndown: data, methodology: squad.methodology, canFilterPeople }, { headers: NO_STORE });
  } catch (e) {
    return NextResponse.json({ error: "BURNDOWN_FAILED", message: e instanceof Error ? e.message : "erro" }, { status: 502, headers: NO_STORE });
  }
}
