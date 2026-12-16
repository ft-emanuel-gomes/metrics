import { NextResponse } from "next/server";
import { clearAuthCookies } from "@/lib/auth-cookies";
import { getAuthSession } from "@/services/auth-session";
import { recordAccess } from "@/services/access-log";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/logout ("Sair")
 * Encerra a sessão apagando o cookie auth-token (httpOnly: o JavaScript da página não consegue apagá-lo).
 * Mantém o aparelho (device-token): o próximo "Entrar" com o mesmo e-mail volta sem passar pela Atlassian.
 * Registra o logout nos logs de acesso (Central Administrativa) quando há sessão.
 */
export async function POST() {
  const session = await getAuthSession().catch(() => null);
  if (session) {
    await recordAccess({ type: "logout", accountId: session.accountId, name: session.displayName, email: session.email });
  }
  const response = NextResponse.json({ success: true });
  clearAuthCookies(response, { device: false });
  return response;
}
