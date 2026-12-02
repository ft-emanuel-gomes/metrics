import { NextRequest, NextResponse } from "next/server";
import { deleteDeviceSession } from "@/services/auth-tokens";
import { DEVICE_COOKIE, clearAuthCookies } from "@/lib/auth-cookies";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/logout
 * Encerra a sessão: apaga os cookies auth-token e device-token (httpOnly: o JavaScript da página
 * não consegue apagá-los) e o registro do aparelho no S3. O próximo login passa pela Atlassian.
 */
export async function POST(request: NextRequest) {
  await deleteDeviceSession(request.cookies.get(DEVICE_COOKIE)?.value).catch((e) => {
    console.error("[Auth] Falha ao apagar o aparelho no logout:", e);
  });
  const response = NextResponse.json({ success: true });
  clearAuthCookies(response);
  return response;
}
