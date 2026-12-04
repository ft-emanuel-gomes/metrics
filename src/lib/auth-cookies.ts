/**
 * Cookies de autenticação. Opções num lugar só: login, callback, renovação e logout precisam
 * gravar e apagar com o MESMO path/flags, senão o navegador trata como cookies diferentes.
 */
import type { NextResponse } from "next/server";

/** Sessão (JWT com identidade e permissões do login). */
export const SESSION_COOKIE = "auth-token";
/** Aparelho que fez o login na Atlassian ("lembrar de mim"); ver src/services/auth-tokens.ts. */
export const DEVICE_COOKIE = "device-token";

const SESSION_MAX_AGE = 30 * 24 * 60 * 60; // 30 dias (o JWT vence antes; a renovação usa o aparelho)
const DEVICE_MAX_AGE = 90 * 24 * 60 * 60; // 90 dias (refresh token da Atlassian expira após 90 dias sem uso)

function base(maxAge: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    maxAge,
    path: "/",
  };
}

export function setSessionCookie(response: NextResponse, jwt: string): void {
  response.cookies.set(SESSION_COOKIE, jwt, base(SESSION_MAX_AGE));
}

export function setDeviceCookie(response: NextResponse, deviceToken: string): void {
  response.cookies.set(DEVICE_COOKIE, deviceToken, base(DEVICE_MAX_AGE));
}

export function clearAuthCookies(response: NextResponse, opts: { device: boolean } = { device: true }): void {
  response.cookies.set(SESSION_COOKIE, "", base(0));
  if (opts.device) response.cookies.set(DEVICE_COOKIE, "", base(0));
}
