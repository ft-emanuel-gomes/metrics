import { NextRequest } from "next/server";
import { requireAdmin } from "@/services/auth-session";
import { badRequest, errorResponse, json } from "@/services/admin-api";
import { lookupJira } from "@/services/squad-admin";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/jira-lookup?project=FD&methodology=sprint&teamField=Squad%20Fundos
 * Formulário de squad: projeto e boards do Jira (com o sugerido) e se o "Monte Bravo Teams" retorna itens.
 */
export async function GET(request: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const p = request.nextUrl.searchParams;
  const project = (p.get("project") ?? "").trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{0,19}$/.test(project)) return badRequest("Informe a chave do projeto Jira (ex.: FD).");
  const methodology = p.get("methodology") === "kanban" ? "kanban" : "sprint";
  try {
    return json(await lookupJira(project, methodology, p.get("teamField") ?? undefined));
  } catch (error) {
    return errorResponse(error);
  }
}
