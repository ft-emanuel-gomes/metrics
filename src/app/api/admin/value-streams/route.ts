import { NextRequest } from "next/server";
import { actorOf, requireAdmin } from "@/services/auth-session";
import { badRequest, errorResponse, json } from "@/services/admin-api";
import { createValueStream, listValueStreams, reorderValueStreamsByIds } from "@/services/squad-registry";

export const dynamic = "force-dynamic";

/** GET /api/admin/value-streams — na ordem do menu. */
export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  try {
    return json({ valueStreams: await listValueStreams() });
  } catch (error) {
    return errorResponse(error);
  }
}

/** POST /api/admin/value-streams `{ name }` — cria no fim da lista. */
export async function POST(request: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return badRequest("Corpo da requisição inválido.");
  try {
    const valueStream = await createValueStream(body.name, actorOf(auth.session));
    return json({ valueStream, valueStreams: await listValueStreams() }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}

/** PUT /api/admin/value-streams `{ order: [ids] }` — nova ordem do menu (lista completa). */
export async function PUT(request: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return badRequest("Corpo da requisição inválido.");
  try {
    await reorderValueStreamsByIds(body.order, actorOf(auth.session));
    return json({ valueStreams: await listValueStreams() });
  } catch (error) {
    return errorResponse(error);
  }
}
