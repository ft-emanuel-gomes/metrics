import { NextRequest, NextResponse } from "next/server";
import { getSquad } from "@/services/squad-registry";
import { getAuthSession } from "@/services/auth-session";
import { squadAccessLevel } from "@/lib/apuracao-access-rules";
import { DEFAULT_ISSUE_TYPES } from "@/services/dashboard-data";
import { fetchReleaseAssessment } from "@/services/release-assessment";

export const dynamic = "force-dynamic";

/** GET /api/release-assessment/[squad]?release=<fixVersion>&issueType=... (sem release = a última encerrada) */
export async function GET(request: NextRequest, { params }: { params: Promise<{ squad: string }> }) {
  const { squad: slug } = await params;
  const squad = await getSquad(slug);
  if (!squad) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  // Mesmas regras de acesso da página do dashboard
  const session = await getAuthSession();
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  // Acesso completo à squad ou só Apuração (lista "Acesso à Apuração")
  if (squadAccessLevel(session, slug) === "none") return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  const noStore = { "Cache-Control": "no-store" };
  try {
    const sp = request.nextUrl.searchParams;
    const types = sp.get("issueType")?.split(",").filter(Boolean);
    const result = await fetchReleaseAssessment(squad, sp.get("release") ?? undefined, types && types.length > 0 ? types : DEFAULT_ISSUE_TYPES);
    if (sp.get("release") && !result.release) return NextResponse.json({ error: "RELEASE_NOT_FOUND", releases: result.releases }, { status: 400, headers: noStore });
    return NextResponse.json(result, { headers: noStore });
  } catch (e) {
    return NextResponse.json({ error: "RELEASE_ASSESSMENT_FAILED", message: e instanceof Error ? e.message : "erro" }, { status: 502, headers: noStore });
  }
}
