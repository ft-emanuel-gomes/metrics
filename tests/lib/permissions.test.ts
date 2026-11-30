import { describe, it, expect, beforeEach } from "vitest";
import { ADMIN_GROUP, PERMISSION_TTL_MS, createPermissionResolver, type PermissionFetchers, type RoleActors } from "../../src/lib/permissions";

/** Jira simulado: grupos e atores das roles por projeto, com contagem de chamadas. */
function fakeJira() {
  const groups: Record<string, string[]> = { [ADMIN_GROUP]: ["admin-1"], "devs-rv": ["ana"] };
  // roles[projeto][roleId]
  const roles: Record<string, Record<number, RoleActors>> = {
    RV: { 10002: { userIds: [], groups: [] }, 10113: { userIds: [], groups: ["devs-rv"] } },
    RI: { 10002: { userIds: ["bruno"], groups: [] }, 10113: { userIds: [], groups: [] } },
  };
  const calls = { groups: 0, roles: 0 };
  let down = false;
  const fetchers: PermissionFetchers = {
    async groupMembers(g) {
      calls.groups++;
      if (down) throw new Error("Jira fora");
      return groups[g] ?? [];
    },
    async roleActors(p, id) {
      calls.roles++;
      if (down) throw new Error("Jira fora");
      return roles[p]?.[id] ?? { userIds: [], groups: [] };
    },
  };
  return { fetchers, groups, roles, calls, setDown: (v: boolean) => { down = v; } };
}

const SQUADS = [
  { slug: "renda-variavel", project: "RV" },
  { slug: "riscos", project: "RI" },
];
const NO_FALLBACK = { isAdmin: false, allowedProjects: [] };

describe("permissões efetivas", () => {
  let jira: ReturnType<typeof fakeJira>;
  let clock: number;
  let resolver: ReturnType<typeof createPermissionResolver>;
  beforeEach(() => {
    jira = fakeJira();
    clock = 1_000_000;
    resolver = createPermissionResolver(jira.fetchers, () => clock);
  });

  it("admin (grupo jira-admins-montebravo) vê todas as squads ativas", async () => {
    const p = await resolver.resolve("admin-1", SQUADS, NO_FALLBACK);
    expect(p).toEqual({ isAdmin: true, allowedProjects: ["RV", "RI"], allowedSquads: ["renda-variavel", "riscos"] });
  });

  it("acesso pela role direta e pela role via grupo", async () => {
    expect((await resolver.resolve("bruno", SQUADS, NO_FALLBACK)).allowedSquads).toEqual(["riscos"]);
    expect((await resolver.resolve("ana", SQUADS, NO_FALLBACK)).allowedSquads).toEqual(["renda-variavel"]);
    expect((await resolver.resolve("carla", SQUADS, NO_FALLBACK)).allowedSquads).toEqual([]);
  });

  it("squad nova liberada na hora para quem tem role no projeto, sem novo login", async () => {
    await resolver.resolve("bruno", SQUADS, NO_FALLBACK);
    jira.roles.FD = { 10002: { userIds: ["bruno"], groups: [] }, 10113: { userIds: [], groups: [] } };
    const withNew = [...SQUADS, { slug: "fundos", project: "FD" }];
    // Mesmo instante: o cache de RV/RI vale, e FD (projeto novo) é consultado agora
    expect((await resolver.resolve("bruno", withNew, NO_FALLBACK)).allowedSquads).toEqual(["riscos", "fundos"]);
  });

  it("cache de 5 minutos: não consulta o Jira de novo antes; depois de 5 min, mudança vale", async () => {
    await resolver.resolve("ana", SQUADS, NO_FALLBACK);
    const before = { ...jira.calls };
    jira.groups["devs-rv"] = []; // Ana sai do grupo no Jira
    clock += PERMISSION_TTL_MS - 1;
    expect((await resolver.resolve("ana", SQUADS, NO_FALLBACK)).allowedSquads).toEqual(["renda-variavel"]);
    expect(jira.calls).toEqual(before);
    clock += 2;
    expect((await resolver.resolve("ana", SQUADS, NO_FALLBACK)).allowedSquads).toEqual([]);
  });

  it("cache compartilhado entre usuários e chamadas simultâneas", async () => {
    await Promise.all([resolver.resolve("ana", SQUADS, NO_FALLBACK), resolver.resolve("bruno", SQUADS, NO_FALLBACK)]);
    // 1 grupo admin + 1 grupo devs-rv; 2 projetos × 2 roles
    expect(jira.calls).toEqual({ groups: 2, roles: 4 });
  });

  it("Jira fora: valem as permissões do login (JWT)", async () => {
    jira.setDown(true);
    const p = await resolver.resolve("ana", SQUADS, { isAdmin: false, allowedProjects: ["RV"] });
    expect(p).toEqual({ isAdmin: false, allowedProjects: ["RV"], allowedSquads: ["renda-variavel"] });
    const admin = await resolver.resolve("admin-1", SQUADS, { isAdmin: true, allowedProjects: [] });
    expect(admin.isAdmin).toBe(true);
    expect(admin.allowedSquads).toEqual(["renda-variavel", "riscos"]);
  });

  it("falha do Jira fica em cache só 30s e depois tenta de novo", async () => {
    jira.setDown(true);
    await resolver.resolve("ana", SQUADS, NO_FALLBACK);
    jira.setDown(false);
    clock += 31_000;
    expect((await resolver.resolve("ana", SQUADS, NO_FALLBACK)).allowedSquads).toEqual(["renda-variavel"]);
  });
});
