import { NextResponse } from "next/server";
import { getSquad } from "@/services/squad-registry";
import { getAuthSession } from "@/services/auth-session";
import { getBordoStatus } from "@/services/bordo-cache";
import { refreshBordoSquad } from "@/services/bordo-scheduler";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

async function context(params: Promise<{ squad: string }>) {
  const { squad: slug } = await params;
  const squad = await getSquad(slug);
  if (!squad) return { response: NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 }) };
  // Mesmas regras de acesso da página do dashboard
  const session = await getAuthSession();
  if (!session) return { response: NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 }) };
  if (!session.isAdmin && !session.allowedSquads.includes(slug)) return { response: NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 }) };
  return { squad };
}

/** GET /api/bordo-refresh/[squad] — quando a squad foi atualizada e quando será o próximo ciclo automático. */
export async function GET(_req: Request, { params }: { params: Promise<{ squad: string }> }) {
  const c = await context(params);
  if ("response" in c) return c.response;
  return NextResponse.json(getBordoStatus(c.squad.slug), { headers: NO_STORE });
}

/** POST /api/bordo-refresh/[squad] — "Update" do Computador de Bordo: busca agora no Jira só a squad aberta. */
export async function POST(_req: Request, { params }: { params: Promise<{ squad: string }> }) {
  const c = await context(params);
  if ("response" in c) return c.response;
  try {
    await refreshBordoSquad(c.squad);
    return NextResponse.json(getBordoStatus(c.squad.slug), { headers: NO_STORE });
  } catch (e) {
    return NextResponse.json({ error: "REFRESH_FAILED", message: e instanceof Error ? e.message : "erro" }, { status: 502, headers: NO_STORE });
  }
}
