/**
 * Auth Service — Autenticação via Jira Cloud.
 *
 * Fluxo:
 * 1. Usuário informa email corporativo
 * 2. Sistema valida se o email existe como usuário ativo no Jira
 * 3. Busca permissões de projeto (roles) do usuário
 * 4. Gera JWT com payload de acesso
 *
 * Permissões derivadas:
 * - Membro de jira-admins-montebravo → acesso total
 * - Role "Administrators" ou "Developers" em um projeto → acesso àquele projeto
 * - Sem role mapeada → acesso negado
 */

import jwt from "jsonwebtoken";
import { getJiraClient } from "./jira-client";
import { getEffectivePermissions } from "./permissions-service";

// --- Credential Validation ---

/**
 * Valida credenciais do usuário diretamente na API do Jira.
 * Usa Basic Auth (email + API token) para chamar /rest/api/3/myself.
 * Se retornar 200, as credenciais são válidas.
 */
export async function validateCredentials(email: string, apiToken: string): Promise<boolean> {
  const baseUrl = process.env.JIRA_BASE_URL || "https://montebravo.atlassian.net";
  const auth = Buffer.from(`${email}:${apiToken}`).toString("base64");

  try {
    const response = await fetch(`${baseUrl}/rest/api/3/myself`, {
      headers: {
        Authorization: `Basic ${auth}`,
        Accept: "application/json",
      },
    });

    return response.status === 200;
  } catch {
    return false;
  }
}

// --- Types ---

export interface AuthUser {
  accountId: string;
  displayName: string;
  email: string;
  isAdmin: boolean;
  /** Project keys que o usuário tem acesso */
  allowedProjects: string[];
  /** Squad slugs que o usuário pode ver */
  allowedSquads: string[];
}

export interface JwtPayload {
  accountId: string;
  email: string;
  displayName: string;
  isAdmin: boolean;
  allowedProjects: string[];
  allowedSquads: string[];
  iat?: number;
  exp?: number;
}

// --- Core Functions ---

/**
 * Valida email contra o Jira e retorna o usuário se encontrado e ativo.
 */
export async function validateUserByEmail(email: string): Promise<AuthUser | null> {
  const client = getJiraClient();

  // Buscar usuário pelo email
  const users = await client.get<{ accountId: string; displayName: string; emailAddress?: string; active: boolean; accountType: string }[]>(
    "/rest/api/3/user/search",
    { query: email, maxResults: "10", includeInactive: "false" }
  );

  // Encontrar o usuário: match por email exato OU primeiro resultado ativo do tipo atlassian
  // (API do Jira pode não retornar emailAddress para alguns usuários por privacidade)
  const user = users.find(
    (u) => u.active && u.accountType === "atlassian" &&
      (u.emailAddress?.toLowerCase() === email.toLowerCase() || !u.emailAddress)
  );

  if (!user) return null;

  // Admin (grupo jira-admins-montebravo) e projetos com role de acesso, para as squads ativas do cadastro.
  // Mesma regra recalculada a cada acesso em getAuthSession; sem fallback do login aqui (login novo).
  const { isAdmin, allowedProjects, allowedSquads } = await getEffectivePermissions(user.accountId, { isAdmin: false, allowedProjects: [] });

  return {
    accountId: user.accountId,
    displayName: user.displayName,
    email: user.emailAddress || email,
    isAdmin,
    allowedProjects,
    allowedSquads,
  };
}

/**
 * Gera JWT para o usuário autenticado.
 */
export function generateToken(user: AuthUser): string {
  const secret = process.env.JWT_SECRET || "dev-secret";
  const expiresIn = process.env.JWT_EXPIRES_IN || "24h";

  const payload: Omit<JwtPayload, "iat" | "exp"> = {
    accountId: user.accountId,
    email: user.email,
    displayName: user.displayName,
    isAdmin: user.isAdmin,
    allowedProjects: user.allowedProjects,
    allowedSquads: user.allowedSquads,
  };

  return jwt.sign(payload, secret as jwt.Secret, { expiresIn });
}

/**
 * Verifica e decodifica um JWT.
 */
export function verifyToken(token: string): JwtPayload | null {
  const secret = process.env.JWT_SECRET || "dev-secret";

  try {
    return jwt.verify(token, secret as jwt.Secret) as JwtPayload;
  } catch {
    return null;
  }
}
