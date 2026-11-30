/**
 * Permissões efetivas do usuário, recalculadas a cada acesso (Central Administrativa, Entrega 2, Requisito 8.5).
 *
 * Regras de negócio (as mesmas do login de antes):
 * - Membro do grupo jira-admins-montebravo → administrador, vê todas as squads ativas.
 * - Role Administrators (10002) ou Developers (10113) no projeto da squad, direta ou por grupo → vê a squad.
 *
 * Cache de 5 minutos por projeto (atores das roles) e por grupo (membros), compartilhado entre usuários:
 * - squad nova: o projeto dela ainda não está no cache, então é consultado no primeiro acesso (aparece na hora);
 * - mudança de grupo ou role no Jira vale em até 5 minutos.
 * Falha do Jira: vale o que estava no login (JWT) para aquele dado, e a falha fica em cache por 30s.
 * Sem dependência do Next nem do Jira: as consultas são injetadas (testável).
 */

export const ADMIN_GROUP = "jira-admins-montebravo";
export const ACCESS_ROLE_IDS = [10002, 10113];
export const PERMISSION_TTL_MS = 5 * 60_000;
const FAILURE_TTL_MS = 30_000;
const MAX_PARALLEL = 5;

export interface RoleActors {
  userIds: string[];
  groups: string[];
}

export interface PermissionFetchers {
  /** accountIds do grupo (todas as páginas); lança erro se o Jira falhar */
  groupMembers(group: string): Promise<string[]>;
  /** atores de uma role do projeto; lança erro se o Jira falhar */
  roleActors(projectKey: string, roleId: number): Promise<RoleActors>;
}

export interface EffectivePermissions {
  isAdmin: boolean;
  allowedProjects: string[];
  allowedSquads: string[];
}

/** O que veio do login (JWT): usado só quando o Jira falha. */
export interface FallbackPermissions {
  isAdmin: boolean;
  allowedProjects: string[];
}

interface Entry<T> {
  value: Promise<T | null>;
  ts: number;
  failed?: boolean;
}

/** Executa no máximo `limit` tarefas ao mesmo tempo, mantendo a ordem dos resultados. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

export function createPermissionResolver(fetchers: PermissionFetchers, now: () => number = Date.now) {
  const groups = new Map<string, Entry<Set<string>>>();
  const projects = new Map<string, Entry<RoleActors>>();

  /** Lê do cache ou busca; requisições simultâneas compartilham a mesma busca; falha vira null. */
  function cached<T>(map: Map<string, Entry<T>>, key: string, load: () => Promise<T>): Promise<T | null> {
    const hit = map.get(key);
    if (hit && now() - hit.ts < (hit.failed ? FAILURE_TTL_MS : PERMISSION_TTL_MS)) return hit.value;
    const entry: Entry<T> = { ts: now(), value: Promise.resolve(null) };
    entry.value = load().catch(() => {
      entry.failed = true;
      return null;
    });
    map.set(key, entry);
    return entry.value;
  }

  const groupSet = (group: string) => cached(groups, group, async () => new Set(await fetchers.groupMembers(group)));

  /** Atores das roles de acesso do projeto (as duas roles juntas). */
  const projectActors = (projectKey: string) =>
    cached(projects, projectKey, async () => {
      const roles = await Promise.all(ACCESS_ROLE_IDS.map((id) => fetchers.roleActors(projectKey, id)));
      return { userIds: roles.flatMap((r) => r.userIds), groups: [...new Set(roles.flatMap((r) => r.groups))] };
    });

  /** O usuário tem role de acesso no projeto? null = não foi possível conferir. */
  async function hasProjectAccess(accountId: string, projectKey: string): Promise<boolean | null> {
    const actors = await projectActors(projectKey);
    if (!actors) return null;
    if (actors.userIds.includes(accountId)) return true;
    let unknown = false;
    for (const g of actors.groups) {
      const members = await groupSet(g);
      if (members === null) unknown = true;
      else if (members.has(accountId)) return true;
    }
    return unknown ? null : false;
  }

  /**
   * Permissões efetivas para as squads ATIVAS do cadastro (`squads`: slug e projeto).
   */
  async function resolve(
    accountId: string,
    squads: { slug: string; project: string }[],
    fallback: FallbackPermissions
  ): Promise<EffectivePermissions> {
    const projectKeys = [...new Set(squads.map((s) => s.project))];
    const admins = await groupSet(ADMIN_GROUP);
    const isAdmin = admins === null ? fallback.isAdmin : admins.has(accountId);
    if (isAdmin) return { isAdmin, allowedProjects: projectKeys, allowedSquads: squads.map((s) => s.slug) };

    const access = await mapLimit(projectKeys, MAX_PARALLEL, (p) => hasProjectAccess(accountId, p));
    const allowedProjects = projectKeys.filter((p, i) => access[i] ?? fallback.allowedProjects.includes(p));
    const allowed = new Set(allowedProjects);
    return { isAdmin, allowedProjects, allowedSquads: squads.filter((s) => allowed.has(s.project)).map((s) => s.slug) };
  }

  return { resolve, clear: () => { groups.clear(); projects.clear(); } };
}
