/**
 * Server-side auth session helper.
 * Lê o cookie auth-token e decodifica o JWT para obter permissões do usuário.
 */

import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { verifyToken, type JwtPayload } from "./auth-service";
import { isApuracaoMember } from "./apuracao-access";
import { listSquads } from "./squad-registry";
import { isApuracaoOnly } from "@/lib/apuracao-access-rules";

/** Sessão do usuário: JWT do login + acesso à Apuração, recalculado a cada acesso (não vai no JWT). */
export interface AuthSession extends JwtPayload {
  /** Squads em que a pessoa vê só a Apuração (todas as ativas, se ela está na lista de acesso à Apuração) */
  apuracaoSquads: string[];
  /** Pessoa da lista, sem ser admin e sem squad pelas roles: só a Apuração, em qualquer squad */
  apuracaoOnly: boolean;
}

/**
 * Obtém a sessão do usuário autenticado a partir dos cookies.
 * Retorna null se não autenticado ou token inválido.
 *
 * As permissões (isAdmin, allowedSquads, allowedProjects) são as do login, gravadas no JWT.
 * Não consulta o Jira a cada acesso: mudança de grupo ou role no Jira vale no próximo login
 * (ou na renovação da sessão).
 */
export async function getAuthSession(): Promise<AuthSession | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get("auth-token")?.value;
  if (!token) return null;
  const payload = verifyToken(token);
  if (!payload) return null;
  // Lista "Acesso à Apuração": consultada a cada acesso; admin já vê tudo, então não precisa dela
  let apuracaoSquads: string[] = [];
  if (!payload.isAdmin && (await isApuracaoMember(payload.accountId))) {
    apuracaoSquads = (await listSquads().catch(() => [])).map((s) => s.slug);
  }
  const scope = { isAdmin: payload.isAdmin, allowedSquads: payload.allowedSquads, apuracaoSquads };
  return { ...payload, apuracaoSquads, apuracaoOnly: isApuracaoOnly(scope) };
}
/**
 * Exige administrador nas rotas da Central Administrativa.
 * Sem sessão → 401; sessão sem isAdmin → 403. Uso:
 *   const auth = await requireAdmin(); if (!auth.ok) return auth.response;
 */
export async function requireAdmin(): Promise<
  { ok: true; session: JwtPayload } | { ok: false; response: NextResponse }
> {
  const session = await getAuthSession();
  if (!session) {
    return { ok: false, response: NextResponse.json({ error: "UNAUTHORIZED", message: "Faça login para continuar." }, { status: 401 }) };
  }
  if (!session.isAdmin) {
    return { ok: false, response: NextResponse.json({ error: "FORBIDDEN", message: "Apenas administradores." }, { status: 403 }) };
  }
  return { ok: true, session };
}

/** Quem gravou (auditoria): e-mail do administrador. */
export function actorOf(session: JwtPayload): string {
  return session.email || session.accountId;
}
