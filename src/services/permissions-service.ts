/**
 * Permissões efetivas com as consultas reais ao Jira (conta de serviço).
 * Regra em src/lib/permissions.ts.
 *
 * Versão provisória: as squads vêm de SQUADS_CONFIG. Na branch feat/cadastro-squads este arquivo lê o
 * cadastro (listSquads); no merge, vale a versão de lá (mesma assinatura de getEffectivePermissions).
 */
import { getJiraClient } from "./jira-client";
import { SQUADS_CONFIG } from "@/config/squads";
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

/**
 * Permissões do usuário consultadas no Jira AGORA, para as squads configuradas.
 * Chamado só no login e na renovação da sessão (JWT de 24h); o resultado fica no JWT.
 * Sem cache entre chamadas: cada login vê o estado atual do Jira (resolver novo a cada chamada).
 */
export async function getEffectivePermissions(accountId: string, fallback: FallbackPermissions): Promise<EffectivePermissions> {
  const squads = Object.values(SQUADS_CONFIG).map((s) => ({ slug: s.slug, project: s.project }));
  return createPermissionResolver({ groupMembers, roleActors }).resolve(accountId, squads, fallback);
}
