import { describe, it, expect, vi, beforeEach } from "vitest";

const get = vi.fn();
vi.mock("@/services/jira-client", () => ({ getJiraClient: () => ({ get }) }));
vi.mock("@/services/permissions-service", () => ({
  getEffectivePermissions: async (accountId: string) => ({
    isAdmin: accountId === "admin",
    allowedProjects: ["RI"],
    allowedSquads: ["riscos"],
  }),
}));

import { validateUserByAccountId, validateUserByEmail } from "../../src/services/auth-service";

const user = (accountId: string, emailAddress?: string, extra: Partial<{ active: boolean; accountType: string }> = {}) => ({
  accountId,
  displayName: accountId,
  emailAddress,
  active: true,
  accountType: "atlassian",
  ...extra,
});

describe("identidade do login", () => {
  beforeEach(() => get.mockReset());

  it("accountId do OAuth: usa a pessoa devolvida pela Atlassian, mesmo com e-mail oculto no Jira", async () => {
    get.mockResolvedValueOnce(user("cesar"));
    const u = await validateUserByAccountId("cesar", "cesar@montebravo.com.br");
    expect(get).toHaveBeenCalledWith("/rest/api/3/user", { accountId: "cesar" });
    expect(u).toMatchObject({ accountId: "cesar", email: "cesar@montebravo.com.br", isAdmin: false, allowedSquads: ["riscos"] });
  });

  it("accountId inativo, não-atlassian ou inexistente: sem acesso", async () => {
    get.mockResolvedValueOnce(user("x", undefined, { active: false }));
    expect(await validateUserByAccountId("x")).toBeNull();
    get.mockResolvedValueOnce(user("app", undefined, { accountType: "app" }));
    expect(await validateUserByAccountId("app")).toBeNull();
    get.mockRejectedValueOnce(new Error("404"));
    expect(await validateUserByAccountId("nao-existe")).toBeNull();
  });

  it("e-mail: prefere o e-mail exato a um usuário com e-mail oculto", async () => {
    get.mockResolvedValueOnce([user("oculto"), user("ana", "ana@montebravo.com.br")]);
    expect((await validateUserByEmail("ana@montebravo.com.br"))?.accountId).toBe("ana");
  });

  it("e-mail oculto: aceita só quando a busca traz UM candidato", async () => {
    get.mockResolvedValueOnce([user("cesar")]);
    expect((await validateUserByEmail("cesar@montebravo.com.br"))?.accountId).toBe("cesar");
    get.mockResolvedValueOnce([user("cesar"), user("outro")]);
    expect(await validateUserByEmail("cesar@montebravo.com.br")).toBeNull();
  });
});
