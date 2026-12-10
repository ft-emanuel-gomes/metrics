import { NextRequest, NextResponse } from "next/server";
import { getSquad } from "@/services/squad-registry";
import { getAuthSession } from "@/services/auth-session";
import { bordoExecutive } from "@/services/bordo-data";

// Computador de Bordo: cache de 10 min (atualização automática ou "Update"); sem cache do Next.
export const dynamic = "force-dynamic";

/** GET /api/sprint-executive/[squad]?issueType=... */
export async function GET(request: NextRequest, { params }: { params: Promise<{ squad: string }> }) {
  const { squad: slug } = await params;
  const squad = await getSquad(slug);
  if (!squad) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  // Mesmas regras de acesso da página do dashboard
  const session = await getAuthSession();
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  if (!session.isAdmin && !session.allowedSquads.includes(slug)) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  const issueTypes = request.nextUrl.searchParams.get("issueType")?.split(",").filter(Boolean);
  try {
    const { data: executive, updatedAt } = await bordoExecutive(squad, issueTypes);
    return NextResponse.json({ executive, updatedAt }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: "EXECUTIVE_FAILED", message: e instanceof Error ? e.message : "erro" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
