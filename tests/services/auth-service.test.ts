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

import { validateUserByAccountId } from "../../src/services/auth-service";

const user = (accountId: string, emailAddress?: string, extra: Partial<{ active: boolean; accountType: string }> = {}) => ({
  accountId,
  displayName: accountId,
  emailAddress,
  active: true,
  accountType: "atlassian",
  ...extra,
});

describe("identidade do login (accountId)", () => {
  beforeEach(() => get.mockReset());

  it("usa a pessoa devolvida pela Atlassian, mesmo com e-mail oculto no Jira", async () => {
    get.mockResolvedValueOnce(user("cesar"));
    const u = await validateUserByAccountId("cesar", "cesar@montebravo.com.br");
    expect(get).toHaveBeenCalledWith("/rest/api/3/user", { accountId: "cesar" });
    expect(u).toMatchObject({ accountId: "cesar", email: "cesar@montebravo.com.br", isAdmin: false, allowedSquads: ["riscos"] });
  });

  it("inativo, não-atlassian ou inexistente: sem acesso", async () => {
    get.mockResolvedValueOnce(user("x", undefined, { active: false }));
    expect(await validateUserByAccountId("x")).toBeNull();
    get.mockResolvedValueOnce(user("app", undefined, { accountType: "app" }));
    expect(await validateUserByAccountId("app")).toBeNull();
    get.mockRejectedValueOnce(new Error("404"));
    expect(await validateUserByAccountId("nao-existe")).toBeNull();
  });
});
