import { NextRequest } from "next/server";
import { actorOf, requireAdmin } from "@/services/auth-session";
import { badRequest, errorResponse, json } from "@/services/admin-api";
import { changeSquadActive, checkSquadInput, getSquad, updateSquad } from "@/services/squad-registry";
import { verifySquadInJira } from "@/services/squad-admin";

export const dynamic = "force-dynamic";

/**
 * PUT /api/admin/squads/{slug}
 * - `{ active: boolean }` → desativa (some da navegação, mantém os dados) ou reativa. Não há exclusão.
 * - demais campos → edita (a slug não muda). Confere projeto, board e Teams no Jira.
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const { slug } = await params;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return badRequest("Corpo da requisição inválido.");
  try {
    const current = await getSquad(slug, { includeInactive: true });
    if (!current) return json({ error: "SQUAD_NOT_FOUND", message: "Squad não encontrada." }, 404);
    const actor = actorOf(auth.session);
    const keys = Object.keys(body);
    if (keys.length === 1 && keys[0] === "active") {
      if (typeof body.active !== "boolean") return badRequest("Informe active como true ou false.");
      return json({ squad: await changeSquadActive(slug, body.active, actor), warnings: [] });
    }
    const input = await checkSquadInput(body, slug);
    const { warnings } = await verifySquadInJira(input);
    return json({ squad: await updateSquad(slug, input, actor), warnings });
  } catch (error) {
    return errorResponse(error);
  }
}
