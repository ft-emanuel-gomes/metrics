import { describe, it, expect, vi, beforeEach } from "vitest";

const store = new Map<string, { accountId: string; email: string; refreshToken: string; savedAt: string }>();
const atlassian = {
  validRefresh: new Map<string, string>(), // refreshToken → accountId
  rotate: false,
};

vi.mock("@/services/auth-tokens", () => ({
  loadDeviceSession: async (t: string | undefined) => (t ? store.get(t) ?? null : null),
  saveDeviceSession: async (t: string, d: { accountId: string; email: string; refreshToken: string; savedAt: string }) => {
    store.set(t, d);
  },
  deleteDeviceSession: async (t: string | undefined) => {
    if (t) store.delete(t);
  },
  refreshAtlassianToken: async (rt: string) => {
    const acc = atlassian.validRefresh.get(rt);
    if (!acc) return null;
    const next = atlassian.rotate ? `${rt}-2` : rt;
    if (atlassian.rotate) atlassian.validRefresh.set(next, acc);
    return { accessToken: `at:${acc}`, refreshToken: next };
  },
  fetchAtlassianAccountId: async (at: string) => at.replace("at:", ""),
}));

vi.mock("@/services/auth-service", () => ({
  validateUserByAccountId: async (accountId: string, email?: string) =>
    accountId === "inativo"
      ? null
      : { accountId, displayName: accountId, email: email ?? "", isAdmin: false, allowedProjects: ["RI"], allowedSquads: accountId === "sem-squad" ? [] : ["riscos"] },
}));

import { resumeDeviceSession } from "../../src/services/device-login";

const device = (accountId: string, refreshToken: string) => ({ accountId, email: `${accountId}@mb.com.br`, refreshToken, savedAt: "" });

describe("retomar sessão pelo aparelho", () => {
  beforeEach(() => {
    store.clear();
    atlassian.validRefresh.clear();
    atlassian.rotate = false;
  });

  it("sem cookie ou cookie desconhecido: precisa do login na Atlassian", async () => {
    expect(await resumeDeviceSession(undefined)).toEqual({ ok: false, reason: "NO_DEVICE" });
    expect(await resumeDeviceSession("forjado")).toEqual({ ok: false, reason: "NO_DEVICE" });
  });

  it("aparelho válido: retoma a sessão da pessoa do aparelho", async () => {
    store.set("d1", device("cesar", "rt1"));
    atlassian.validRefresh.set("rt1", "cesar");
    const r = await resumeDeviceSession("d1");
    expect(r).toMatchObject({ ok: true, user: { accountId: "cesar", allowedSquads: ["riscos"] } });
  });

  it("refresh token recusado pela Atlassian: apaga o aparelho", async () => {
    store.set("d1", device("cesar", "revogado"));
    expect(await resumeDeviceSession("d1")).toEqual({ ok: false, reason: "EXPIRED" });
    expect(store.has("d1")).toBe(false);
  });

  it("Atlassian devolve outra pessoa para o refresh token: não entra e apaga o aparelho", async () => {
    store.set("d1", device("cesar", "rt1"));
    atlassian.validRefresh.set("rt1", "emanuel");
    expect(await resumeDeviceSession("d1")).toEqual({ ok: false, reason: "EXPIRED" });
    expect(store.has("d1")).toBe(false);
  });

  it("refresh token rotacionado: guarda o novo", async () => {
    store.set("d1", device("cesar", "rt1"));
    atlassian.validRefresh.set("rt1", "cesar");
    atlassian.rotate = true;
    await resumeDeviceSession("d1");
    expect(store.get("d1")?.refreshToken).toBe("rt1-2");
  });

  it("usuário inativo no Jira ou sem squad: sem sessão", async () => {
    store.set("d1", device("inativo", "rt1"));
    atlassian.validRefresh.set("rt1", "inativo");
    expect(await resumeDeviceSession("d1")).toEqual({ ok: false, reason: "USER_NOT_FOUND" });
    store.set("d2", device("sem-squad", "rt2"));
    atlassian.validRefresh.set("rt2", "sem-squad");
    expect(await resumeDeviceSession("d2")).toEqual({ ok: false, reason: "NO_PERMISSIONS" });
  });
});
