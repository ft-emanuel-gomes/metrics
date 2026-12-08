import { NextRequest, NextResponse } from "next/server";
import { getAuthSession } from "@/services/auth-session";
import { getJiraAuthHeader, getJiraConfig } from "@/config/jira";

export const dynamic = "force-dynamic";

/**
 * GET /api/issuetype-icon/<avatarId> — ícone do tipo de issue do Jira (História, Sub-bug, Task...).
 * Os ícones personalizados (ex.: Task, Sub-task) exigem login no Jira; o servidor busca com a credencial do app e
 * repassa. Só aceita o número do ícone (nunca uma URL), então não serve para buscar outro endereço.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,10}$/.test(id)) return NextResponse.json({ error: "INVALID" }, { status: 400 });
  const session = await getAuthSession();
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  try {
    const config = getJiraConfig();
    const res = await fetch(`${config.baseUrl}/rest/api/2/universal_avatar/view/type/issuetype/avatar/${id}?size=medium`, {
      headers: { Authorization: getJiraAuthHeader(config) },
      signal: AbortSignal.timeout(15_000),
    });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !/^image\/(svg\+xml|png|gif|jpeg)/.test(type)) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    return new NextResponse(await res.arrayBuffer(), {
      headers: {
        "Content-Type": type,
        // Ícone muda raramente: 1 dia no navegador
        "Cache-Control": "private, max-age=86400",
        // SVG vindo de fora: sem script
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ error: "JIRA_UNAVAILABLE" }, { status: 502 });
  }
}
