import { NextRequest, NextResponse } from "next/server";
import { getSquad } from "@/services/squad-registry";
import { getAuthSession } from "@/services/auth-session";
import { canViewApuracao } from "@/lib/apuracao-access-rules";
import { getReleaseProgress, listReleaseOptions } from "@/services/release-progress";
import { bordoReleaseProgress } from "@/services/bordo-data";

// Release vigente é tempo real; as encerradas vêm do snapshot no S3. Sem cache do Next.
export const dynamic = "force-dynamic";

/** GET /api/release-progress/[squad]?release=<nome do fixVersion> (sem release = a vigente) */
export async function GET(request: NextRequest, { params }: { params: Promise<{ squad: string }> }) {
  const { squad: slug } = await params;
  const squad = await getSquad(slug);
  if (!squad) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  // Mesmas regras de acesso da página do dashboard
  const session = await getAuthSession();
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const fullAccess = session.isAdmin || session.allowedSquads.includes(slug);
  if (!fullAccess && !canViewApuracao(session, slug)) return NextResponse.json({ error: "SQUAD_NOT_FOUND" }, { status: 404 });

  const noStore = { "Cache-Control": "no-store" };
  try {
    const releases = await listReleaseOptions();
    const requested = request.nextUrl.searchParams.get("release");
    const target = requested ? releases.find((r) => r.name === requested) : (releases.find((r) => r.state === "active") ?? releases[0]);
    // Release fora do filtro (R1, futura ou inexistente): a API recusa
    if (!target) return NextResponse.json({ error: "RELEASE_NOT_FOUND", releases }, { status: 400, headers: noStore });
    // Vigente = Computador de Bordo (acesso completo à squad); encerradas = aba Apuração (admin ou lista "Acesso à Apuração")
    const allowed = target.state === "active" ? fullAccess : canViewApuracao(session, slug);
    if (!allowed) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore });

    // Vigente (Computador de Bordo): cache de 10 min; encerrada: snapshot do S3, lido na hora
    if (target.state === "active" && !requested) {
      const { data, updatedAt } = await bordoReleaseProgress(squad);
      return NextResponse.json({ ...data, updatedAt }, { headers: noStore });
    }
    const progress = await getReleaseProgress(squad, target.name);
    return NextResponse.json({ releases, progress }, { headers: noStore });
  } catch (e) {
    return NextResponse.json({ error: "RELEASE_PROGRESS_FAILED", message: e instanceof Error ? e.message : "erro" }, { status: 502, headers: noStore });
  }
}
