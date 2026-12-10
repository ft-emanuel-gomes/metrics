import { NextRequest, NextResponse } from "next/server";
import { getSquad } from "@/services/squad-registry";
import { getAuthSession } from "@/services/auth-session";
import { bordoLive } from "@/services/bordo-data";

// Computador de Bordo: sempre tempo real, sem cache do Next nem do app.
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ squad: string }> }) {
  const { squad: slug } = await params;
  const squad = await getSquad(slug);
  if (!squad) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  // Mesmas regras de acesso da página do dashboard
  const session = await getAuthSession();
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  if (!session.isAdmin && !session.allowedSquads.includes(slug)) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  // Mesmo filtro de tipos da tela; sem filtro, os tipos padrão do dashboard
  const param = request.nextUrl.searchParams.get("issueType")?.split(",").filter(Boolean);
  try {
    // Cache de 10 min do Computador de Bordo (atualização automática ou "Update")
    const { data: live, updatedAt } = await bordoLive(squad, param);
    return NextResponse.json({ live, updatedAt }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json(
      { error: "LIVE_FAILED", message: e instanceof Error ? e.message : "erro" },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}