import { NextRequest } from "next/server";
import { actorOf, requireAdmin } from "@/services/auth-session";
import { badRequest, errorResponse, json } from "@/services/admin-api";
import { checkSquadInput, createSquad, loadRegistry } from "@/services/squad-registry";
import { verifySquadInJira } from "@/services/squad-admin";

export const dynamic = "force-dynamic";

/** GET /api/admin/squads — cadastro completo (inclui desativadas) e value streams. */
export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  try {
    const data = await loadRegistry();
    return json({
      squads: data.squads,
      valueStreams: [...data.valueStreams].sort((a, b) => a.order - b.order),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

/** POST /api/admin/squads — cadastra squad (slug gerada do nome, imutável). Confere projeto, board e Teams no Jira. */
export async function POST(request: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return badRequest("Corpo da requisição inválido.");
  try {
    const input = await checkSquadInput(body);
    const { warnings } = await verifySquadInJira(input);
    const squad = await createSquad(input, actorOf(auth.session));
    return json({ squad, warnings }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
