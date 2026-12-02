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

interface JiraUser {
  accountId: string;
  displayName: string;
  emailAddress?: string;
  active: boolean;
  accountType: string;
}

const isActiveAtlassian = (u: JiraUser) => u.active && u.accountType === "atlassian";

/**
 * Valida o usuário pelo accountId (identidade devolvida pela Atlassian no OAuth, ou a do JWT na renovação).
 * Caminho preferencial: não depende do e-mail, que fica oculto no Jira para parte dos usuários.
 * `email` é só para exibição/registro, quando o Jira não devolve o e-mail.
 */
export async function validateUserByAccountId(accountId: string, email?: string): Promise<AuthUser | null> {
  let user: JiraUser;
  try {
    user = await getJiraClient().get<JiraUser>("/rest/api/3/user", { accountId });
  } catch {
    return null;
  }
  if (!user || !isActiveAtlassian(user)) return null;
  return buildAuthUser(user, email);
}

/**
 * Valida email contra o Jira e retorna o usuário se encontrado e ativo.
 * Usado só no login por e-mail (antes do OAuth). No callback do OAuth e na renovação da sessão,
 * a identidade vem do accountId (validateUserByAccountId).
 */
export async function validateUserByEmail(email: string): Promise<AuthUser | null> {
  const users = await getJiraClient().get<JiraUser[]>(
    "/rest/api/3/user/search",
    { query: email, maxResults: "10", includeInactive: "false" }
  );

  const active = users.filter(isActiveAtlassian);
  // 1º: e-mail exato. 2º: e-mail oculto no Jira (privacidade), só se a busca trouxer UM único candidato;
  // com mais de um, não dá para saber quem é, então não escolhe ninguém.
  const exact = active.find((u) => u.emailAddress?.toLowerCase() === email.toLowerCase());
  const hidden = active.filter((u) => !u.emailAddress);
  const user = exact ?? (hidden.length === 1 ? hidden[0] : undefined);

  if (!user) return null;
  return buildAuthUser(user, email);
}

async function buildAuthUser(user: JiraUser, email?: string): Promise<AuthUser> {
  // Admin (grupo jira-admins-montebravo) e projetos com role de acesso.
  // Consultado no Jira só aqui (login e renovação da sessão); depois vale o que está no JWT.
  const { isAdmin, allowedProjects, allowedSquads } = await getEffectivePermissions(user.accountId, { isAdmin: false, allowedProjects: [] });

  return {
    accountId: user.accountId,
    displayName: user.displayName,
    email: user.emailAddress || email || "",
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
