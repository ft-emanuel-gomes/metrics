import { NextRequest, NextResponse } from "next/server";
import { getSquad } from "@/services/squad-registry";
import { getAuthSession } from "@/services/auth-session";
import { BurndownSprintNotAllowedError, fetchSprintBurndown, type SprintBurndownResponse } from "@/services/jira-burndown";
import { getCacheManager } from "@/cache/cache-manager";
import { matchesFilter } from "@/services/metrics-from-raw";
import { canFilterBurndownByPerson } from "@/services/tech-leadership";
import { bordoBurndown } from "@/services/bordo-data";
import { UNASSIGNED_ID } from "@/metrics/sprint-executive";

// Burndown é sempre tempo real: sem cache do Next nem do app.
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
/** Burndown de sprint encerrada em cache por 1h (segundos) */
const CLOSED_TTL_S = 3600;

/**
 * GET /api/burndown/[squad]?issueType=...&mode=cards|hours&person=<accountId>|none&sprint=<id>
 * - hours = Sub-task e Sub-bug em horas.
 * - sprint = a vigente (padrão) ou uma das 2 últimas encerradas; fora delas, 400. Opções em burndown.availableSprints.
 * - person = filtro por colaborador ("none" = sem responsável). Só para administradores e para quem tem a role
 *   "Tech Leadership" no projeto da squad; para os demais, 403. A resposta diz se o usuário pode filtrar
 *   (canFilterPeople) e, nesse caso, traz a lista de pessoas da sprint.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ squad: string }> }) {
  const { squad: slug } = await params;
  const squad = await getSquad(slug);
  if (!squad) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  // Mesmas regras de acesso da página do dashboard
  const session = await getAuthSession();
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  if (!session.isAdmin && !session.allowedSquads.includes(slug)) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  const sp = request.nextUrl.searchParams;
  const issueTypes = sp.get("issueType")?.split(",").filter(Boolean);
  const personParam = sp.get("person")?.trim();
  // Com colaborador selecionado o Burndown é sempre em horas (regra de negócio); cards só no time todo
  const mode = personParam || sp.get("mode") === "hours" ? "hours" : "cards";
  const canFilterPeople = await canFilterBurndownByPerson(session, squad);
  if (personParam && !canFilterPeople) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "O filtro por colaborador é só para administradores e Tech Leadership da squad." },
      { status: 403, headers: NO_STORE }
    );
  }
  const person = personParam ? (personParam === "none" ? UNASSIGNED_ID : personParam) : undefined;
  const sprintParam = sp.get("sprint");
  const sprintId = sprintParam && /^\d+$/.test(sprintParam) ? Number(sprintParam) : undefined;
  if (sprintParam && sprintId === undefined) return NextResponse.json({ error: "INVALID", message: "Sprint inválida." }, { status: 400, headers: NO_STORE });

  // Sprint encerrada não muda mais: cache de 1h (a vigente é sempre em tempo real)
  const cache = getCacheManager();
  const cacheKey = sprintId
    ? `burndown:${slug}:${sprintId}:${mode}:${person ?? "*"}:${canFilterPeople ? 1 : 0}:${(issueTypes ?? []).join(",")}`
    : undefined;
  const hit = cacheKey ? cache.get<SprintBurndownResponse>(cacheKey) : undefined;
  if (hit) return NextResponse.json({ burndown: hit, methodology: squad.methodology, canFilterPeople }, { headers: NO_STORE });
  try {
    // Sprint vigente: cache de 10 min do Computador de Bordo (atualização automática ou "Update")
    if (sprintId === undefined) {
      const { data, updatedAt } = await bordoBurndown(squad, issueTypes, mode, { person, includePeople: canFilterPeople });
      return NextResponse.json({ burndown: data, methodology: squad.methodology, canFilterPeople, updatedAt }, { headers: NO_STORE });
    }
    const data = await fetchSprintBurndown(squad, issueTypes && issueTypes.length > 0 ? (t) => matchesFilter(t, issueTypes) : undefined, mode, {
      person,
      includePeople: canFilterPeople,
      sprintId,
    });
    if (cacheKey && data?.sprintState === "closed") cache.set(cacheKey, data, CLOSED_TTL_S);
    return NextResponse.json({ burndown: data, methodology: squad.methodology, canFilterPeople }, { headers: NO_STORE });
  } catch (e) {
    if (e instanceof BurndownSprintNotAllowedError) {
      return NextResponse.json({ error: "SPRINT_NOT_ALLOWED", message: e.message }, { status: 400, headers: NO_STORE });
    }
    return NextResponse.json({ error: "BURNDOWN_FAILED", message: e instanceof Error ? e.message : "erro" }, { status: 502, headers: NO_STORE });
  }
}
