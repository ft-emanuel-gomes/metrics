import { NextRequest, NextResponse } from "next/server";
import { generateToken } from "@/services/auth-service";
import { resumeDeviceSession } from "@/services/device-login";
import { DEVICE_COOKIE, clearAuthCookies, setSessionCookie } from "@/lib/auth-cookies";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/refresh
 * Renovação silenciosa da sessão quando o JWT vence (a tela de login chama com ?expired=true).
 *
 * A identidade vem SÓ do aparelho (cookie device-token), conferida na Atlassian. O conteúdo do JWT
 * vencido não é usado: ele não tem a assinatura conferida e poderia ser forjado com o accountId de outra pessoa.
 * As permissões são consultadas de novo no Jira (podem ter mudado desde o login).
 */
export async function POST(request: NextRequest) {
  const result = await resumeDeviceSession(request.cookies.get(DEVICE_COOKIE)?.value);

  if (!result.ok) {
    const status = result.reason === "NO_PERMISSIONS" ? 403 : 401;
    const response = NextResponse.json({ error: result.reason }, { status });
    // Sessão antiga não vale mais; o aparelho só sai se a Atlassian recusou o refresh token
    clearAuthCookies(response, { device: result.reason === "EXPIRED" });
    return response;
  }

  const response = NextResponse.json({ success: true });
  setSessionCookie(response, generateToken(result.user));
  return response;
}
