import { NextResponse } from "next/server";
import { clearAuthCookies } from "@/lib/auth-cookies";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/logout ("Sair")
 * Encerra a sessão apagando o cookie auth-token (httpOnly: o JavaScript da página não consegue apagá-lo).
 * Mantém o aparelho (device-token): o próximo "Entrar" com o mesmo e-mail volta sem passar pela Atlassian.
 */
export async function POST() {
  const response = NextResponse.json({ success: true });
  clearAuthCookies(response, { device: false });
  return response;
}
