import { NextRequest, NextResponse } from "next/server";
import { generateToken } from "@/services/auth-service";
import { resumeDeviceSession } from "@/services/device-login";
import { loadDeviceSession } from "@/services/auth-tokens";
import { DEVICE_COOKIE, clearAuthCookies, setSessionCookie } from "@/lib/auth-cookies";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/login (botão Entrar)
 *
 * A identidade é SEMPRE provada na Atlassian. O e-mail digitado NÃO identifica ninguém:
 * - Aparelho que já fez login na Atlassian (cookie device-token válido) e e-mail igual ao do aparelho
 *   → retoma a sessão sem novo login ("lembrar de mim"), conferindo o refresh token e o account_id na Atlassian.
 * - Qualquer outro caso (sem cookie, cookie inválido/expirado, e-mail de outra pessoa)
 *   → needsOAuth=true: o frontend redireciona para o login da Atlassian.
 *
 * Body: { email: string }
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";

    if (!email) {
      return NextResponse.json(
        { error: "EMAIL_REQUIRED", message: "Informe o email corporativo." },
        { status: 400 }
      );
    }

    const deviceToken = request.cookies.get(DEVICE_COOKIE)?.value;
    const device = await loadDeviceSession(deviceToken).catch(() => null);

    // Sem aparelho conhecido, ou e-mail de outra pessoa: login na Atlassian
    if (!device || (device.email && device.email.toLowerCase() !== email)) {
      return NextResponse.json({
        success: false,
        needsOAuth: true,
        message: "Você será redirecionado para a Atlassian.",
      });
    }

    const result = await resumeDeviceSession(deviceToken);

    if (!result.ok) {
      if (result.reason === "USER_NOT_FOUND") {
        return NextResponse.json(
          { error: "USER_NOT_FOUND", message: "Usuário não encontrado ou sem acesso ao sistema." },
          { status: 401 }
        );
      }
      if (result.reason === "NO_PERMISSIONS") {
        return NextResponse.json(
          { error: "NO_PERMISSIONS", message: "Usuário sem permissão em nenhum projeto." },
          { status: 403 }
        );
      }
      const response = NextResponse.json({
        success: false,
        needsOAuth: true,
        message: "Sessão expirada. Você será redirecionado para a Atlassian.",
      });
      clearAuthCookies(response);
      return response;
    }

    const response = NextResponse.json({ success: true });
    setSessionCookie(response, generateToken(result.user));
    return response;
  } catch (error) {
    console.error("[Auth] Erro no login:", error);
    return NextResponse.json({ error: "INTERNAL_ERROR", message: "Erro interno" }, { status: 500 });
  }
}
