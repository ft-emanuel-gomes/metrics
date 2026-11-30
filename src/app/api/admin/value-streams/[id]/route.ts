import { NextRequest } from "next/server";
import { actorOf, requireAdmin } from "@/services/auth-session";
import { badRequest, errorResponse, json } from "@/services/admin-api";
import { deleteValueStream, listValueStreams, renameValueStreamById } from "@/services/squad-registry";

export const dynamic = "force-dynamic";

/** PUT /api/admin/value-streams/{id} `{ name }` — renomeia (o id não muda). */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return badRequest("Corpo da requisição inválido.");
  try {
    await renameValueStreamById(id, body.name, actorOf(auth.session));
    return json({ valueStreams: await listValueStreams() });
  } catch (error) {
    return errorResponse(error);
  }
}

/** DELETE /api/admin/value-streams/{id} — recusado se houver squad ativa vinculada. */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const { id } = await params;
  try {
    await deleteValueStream(id, actorOf(auth.session));
    return json({ valueStreams: await listValueStreams() });
  } catch (error) {
    return errorResponse(error);
  }
}
