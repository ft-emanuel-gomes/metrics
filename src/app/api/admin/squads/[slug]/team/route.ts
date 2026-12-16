import { NextRequest } from "next/server";
import { actorOf, requireAdmin } from "@/services/auth-session";
import { activeMembers, getGlobalSettings, getSquadTeam, syncTeamProfiles } from "@/services/squad-team";
import { fetchJiraUsers } from "@/services/jira-users";
import { errorResponse, json, squadOr404 } from "@/services/admin-api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string }> };

/**
 * GET /api/admin/squads/{slug}/team — integrantes ativos (nome e foto conferidos no Jira) e as horas por dia globais.
 * As horas por dia são só o valor global (16/12/2026): não há mais valor da squad.
 * A conferência no Jira é best-effort: se falhar, devolve o que está gravado.
 */
export async function GET(_req: NextRequest, { params }: Ctx) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const r = await squadOr404((await params).slug);
  if ("response" in r) return r.response;
  try {
    let team = await getSquadTeam(r.squad.slug);
    const ids = activeMembers(team).map((m) => m.accountId);
    let jiraChecked = false;
    if (ids.length > 0) {
      try {
        const fromJira = await fetchJiraUsers(ids);
        team = await syncTeamProfiles(r.squad.slug, fromJira, actorOf(auth.session));
        jiraChecked = true;
      } catch {
        // Jira indisponível: segue com os dados gravados
      }
    }
    const settings = await getGlobalSettings();
    return json({
      members: activeMembers(team),
      hoursPerDayDefault: settings.hoursPerDayDefault,
      jiraChecked,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
