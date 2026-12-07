import { NextRequest } from "next/server";
import { actorOf, requireAdmin } from "@/services/auth-session";
import { addApuracaoMember, listApuracaoMembers, removeApuracaoMember } from "@/services/apuracao-access";
import { fetchJiraUser } from "@/services/jira-users";
import { badRequest, errorResponse, json } from "@/services/admin-api";

export const dynamic = "force-dynamic";

/** GET /api/admin/apuracao-access — pessoas que veem só a aba Apuração (de todas as squads). */
export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  try {
    return json({ members: await listApuracaoMembers() });
  } catch (error) {
    return errorResponse(error);
  }
}

/** POST /api/admin/apuracao-access { accountId } — inclui uma pessoa do Jira na lista. */
export async function POST(request: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null);
  const accountId = typeof body?.accountId === "string" ? body.accountId.trim() : "";
  if (!accountId) return badRequest("Informe o accountId da pessoa no Jira.");
  try {
    // Nome e foto sempre do Jira (nunca do navegador)
    const person = await fetchJiraUser(accountId);
    if (!person) return badRequest("Pessoa não encontrada no Jira.");
    if (!person.active) return badRequest("Esta pessoa está inativa no Jira.");
    return json({ members: await addApuracaoMember({ accountId: person.accountId, name: person.name, avatarUrl: person.avatarUrl }, actorOf(auth.session)) });
  } catch (error) {
    return errorResponse(error);
  }
}

/** DELETE /api/admin/apuracao-access?accountId=... — retira a pessoa da lista (vale já no próximo acesso dela). */
export async function DELETE(request: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const accountId = (request.nextUrl.searchParams.get("accountId") ?? "").trim();
  if (!accountId) return badRequest("Informe o accountId da pessoa.");
  try {
    return json({ members: await removeApuracaoMember(accountId, actorOf(auth.session)) });
  } catch (error) {
    return errorResponse(error);
  }
}
