/**
 * Permissões efetivas com as consultas reais ao Jira (conta de serviço) e o cadastro de squads atual.
 * Regra e cache em src/lib/permissions.ts. Uma instância por processo (globalThis), compartilhada entre rotas.
 */

import { getJiraClient } from "./jira-client";
import { listSquads } from "./squad-registry";
import { createPermissionResolver, type EffectivePermissions, type FallbackPermissions, type RoleActors } from "@/lib/permissions";

interface GroupMembersPage {
  values: { accountId: string }[];
  isLast?: boolean;
  total?: number;
}

async function groupMembers(group: string): Promise<string[]> {
  const client = getJiraClient();
  const ids: string[] = [];
  let startAt = 0;
  for (;;) {
    const page = await client.get<GroupMembersPage>("/rest/api/3/group/member", {
      groupname: group,
      includeInactiveUsers: "false",
      startAt: String(startAt),
      maxResults: "50",
    });
    ids.push(...page.values.map((m) => m.accountId));
    startAt += page.values.length;
    if (page.isLast !== false || page.values.length === 0) return ids;
  }
}

async function roleActors(projectKey: string, roleId: number): Promise<RoleActors> {
  const r = await getJiraClient().get<{ actors: { type: string; actorUser?: { accountId: string }; actorGroup?: { name: string } }[] }>(
    `/rest/api/3/project/${encodeURIComponent(projectKey)}/role/${roleId}`
  );
  return {
    userIds: r.actors.map((a) => a.actorUser?.accountId).filter((id): id is string => !!id),
    groups: r.actors.filter((a) => a.type === "atlassian-group-role-actor" && a.actorGroup?.name).map((a) => a.actorGroup!.name),
  };
}

const g = globalThis as { __permissionResolver?: ReturnType<typeof createPermissionResolver> };
const resolver = () => (g.__permissionResolver ??= createPermissionResolver({ groupMembers, roleActors }));

/** Permissões do usuário agora, para as squads ATIVAS do cadastro. */
export async function getEffectivePermissions(accountId: string, fallback: FallbackPermissions): Promise<EffectivePermissions> {
  const squads = await listSquads();
  return resolver().resolve(accountId, squads.map((s) => ({ slug: s.slug, project: s.project })), fallback);
}
