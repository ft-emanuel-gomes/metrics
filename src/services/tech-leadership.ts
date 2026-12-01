/**
 * Quem pode filtrar o Burndown por colaborador (regra de negócio):
 * - administrador (grupo jira-admins-montebravo, já resolvido na sessão);
 * - quem tem a role "Tech Leadership" no projeto Jira DA SQUAD, direta ou por grupo.
 *
 * A role é achada pelo NOME no projeto (o id não fica fixo no código). Consultas ao Jira com a conta de serviço,
 * cache de 5 min por projeto e por grupo (mudança no Jira vale em até 5 min). Falha do Jira = sem filtro.
 */

import type { SquadConfig } from "@/config/squads";
import type { JwtPayload } from "./auth-service";
import { getJiraClient } from "./jira-client";

export const TECH_LEADERSHIP_ROLE = "Tech Leadership";
const TTL_MS = 5 * 60_000;

interface Entry<T> {
  value: Promise<T>;
  ts: number;
}
const g = globalThis as { __techLeadership?: { roles: Map<string, Entry<RoleMembers | null>>; groups: Map<string, Entry<Set<string>>> } };
const state = (g.__techLeadership ??= { roles: new Map(), groups: new Map() });

interface RoleMembers {
  users: Set<string>;
  groups: string[];
}

/** Cache com TTL; falha não fica em cache (tenta de novo no próximo acesso). */
function cached<T>(map: Map<string, Entry<T>>, key: string, load: () => Promise<T>): Promise<T> {
  const hit = map.get(key);
  if (hit && Date.now() - hit.ts < TTL_MS) return hit.value;
  const entry: Entry<T> = { ts: Date.now(), value: load() };
  entry.value.catch(() => map.delete(key));
  map.set(key, entry);
  return entry.value;
}

/** Atores da role "Tech Leadership" no projeto; null se o projeto não tem essa role. */
function roleMembers(projectKey: string): Promise<RoleMembers | null> {
  return cached(state.roles, projectKey, async () => {
    const client = getJiraClient();
    const roles = await client.get<Record<string, string>>(`/rest/api/3/project/${encodeURIComponent(projectKey)}/role`);
    const name = Object.keys(roles).find((n) => n.trim().toLowerCase() === TECH_LEADERSHIP_ROLE.toLowerCase());
    if (!name) return null;
    const roleId = roles[name].split("/").pop();
    const r = await client.get<{ actors: { type: string; actorUser?: { accountId: string }; actorGroup?: { name: string } }[] }>(
      `/rest/api/3/project/${encodeURIComponent(projectKey)}/role/${roleId}`
    );
    return {
      users: new Set(r.actors.map((a) => a.actorUser?.accountId).filter((id): id is string => !!id)),
      groups: r.actors.filter((a) => a.type === "atlassian-group-role-actor" && a.actorGroup?.name).map((a) => a.actorGroup!.name),
    };
  });
}

function groupMembers(group: string): Promise<Set<string>> {
  return cached(state.groups, group, async () => {
    const client = getJiraClient();
    const ids = new Set<string>();
    let startAt = 0;
    for (;;) {
      const page = await client.get<{ values: { accountId: string }[]; isLast?: boolean }>("/rest/api/3/group/member", {
        groupname: group,
        includeInactiveUsers: "false",
        startAt: String(startAt),
        maxResults: "50",
      });
      for (const m of page.values) ids.add(m.accountId);
      startAt += page.values.length;
      if (page.isLast !== false || page.values.length === 0) return ids;
    }
  });
}

/** O usuário pode filtrar o Burndown desta squad por colaborador? */
export async function canFilterBurndownByPerson(session: JwtPayload, squad: SquadConfig): Promise<boolean> {
  if (session.isAdmin) return true;
  try {
    const role = await roleMembers(squad.project);
    if (!role) return false;
    if (role.users.has(session.accountId)) return true;
    for (const group of role.groups) {
      if ((await groupMembers(group)).has(session.accountId)) return true;
    }
    return false;
  } catch (error) {
    console.error(`[tech-leadership] Falha ao consultar a role no projeto ${squad.project}:`, error);
    return false;
  }
}
