import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/logout
 * Encerra a sessão apagando o cookie auth-token no servidor.
 * O cookie é httpOnly: o navegador não deixa o JavaScript da página apagá-lo (document.cookie não funciona).
 * Mesmas opções do login (path "/", httpOnly, sameSite lax) para o navegador substituir o cookie certo.
 */
export async function POST() {
  const response = NextResponse.json({ success: true });
  response.cookies.set("auth-token", "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 0,
    path: "/",
  });
  return response;
}
