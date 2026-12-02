import { NextRequest, NextResponse } from "next/server";
import { deleteDeviceSession } from "@/services/auth-tokens";
import { DEVICE_COOKIE, clearAuthCookies } from "@/lib/auth-cookies";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/logout
 * Encerra a sessão apagando o cookie auth-token (httpOnly: o JavaScript da página não consegue apagá-lo).
 *
 * - Padrão ("Sair"): mantém o aparelho. O próximo "Entrar" com o mesmo e-mail volta sem passar pela Atlassian.
 * - Body { forget: true } ("Esquecer este aparelho"): apaga também o cookie device-token e o registro no S3;
 *   o próximo login passa pela Atlassian. Para computador compartilhado.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const forget = body?.forget === true;

  if (forget) {
    await deleteDeviceSession(request.cookies.get(DEVICE_COOKIE)?.value).catch((e) => {
      console.error("[Auth] Falha ao apagar o aparelho:", e);
    });
  }

  const response = NextResponse.json({ success: true });
  clearAuthCookies(response, { device: forget });
  return response;
}
