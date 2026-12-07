import { describe, it, expect } from "vitest";
import {
  canSeeInNav,
  canViewApuracao,
  firstNavSquad,
  hasMember,
  isApuracaoOnly,
  squadAccessLevel,
  withMember,
  withoutMember,
  type SquadAccessScope,
} from "../../src/lib/apuracao-access-rules";

const ALL = ["assessoria", "custodia", "renda-fixa"];
const scope = (s: Partial<SquadAccessScope>): SquadAccessScope => ({ isAdmin: false, allowedSquads: [], apuracaoSquads: [], ...s });

describe("squadAccessLevel", () => {
  it("administrador vê tudo", () => {
    expect(squadAccessLevel(scope({ isAdmin: true }), "custodia")).toBe("full");
  });

  it("squad liberada pelas roles do Jira = acesso completo, mesmo estando na lista", () => {
    const s = scope({ allowedSquads: ["custodia"], apuracaoSquads: ALL });
    expect(squadAccessLevel(s, "custodia")).toBe("full");
    // nas outras squads, só Apuração (lista aditiva)
    expect(squadAccessLevel(s, "renda-fixa")).toBe("apuracao");
  });

  it("pessoa só da lista vê Apuração em todas as squads ativas", () => {
    const s = scope({ apuracaoSquads: ALL });
    for (const slug of ALL) expect(squadAccessLevel(s, slug)).toBe("apuracao");
  });

  it("sem lista e sem role: nada", () => {
    expect(squadAccessLevel(scope({}), "custodia")).toBe("none");
  });

  it("squad fora das ativas não é liberada pela lista", () => {
    expect(squadAccessLevel(scope({ apuracaoSquads: ALL }), "desativada")).toBe("none");
  });
});

describe("isApuracaoOnly", () => {
  it("só quem está na lista, sem admin e sem squad pelas roles", () => {
    expect(isApuracaoOnly(scope({ apuracaoSquads: ALL }))).toBe(true);
    expect(isApuracaoOnly(scope({ apuracaoSquads: ALL, allowedSquads: ["custodia"] }))).toBe(false);
    expect(isApuracaoOnly(scope({ apuracaoSquads: ALL, isAdmin: true }))).toBe(false);
    expect(isApuracaoOnly(scope({}))).toBe(false);
  });
});

describe("canSeeInNav / firstNavSquad", () => {
  it("menu mostra squads de acesso completo e de só Apuração", () => {
    const s = scope({ apuracaoSquads: ["assessoria"] });
    expect(canSeeInNav(s, "assessoria")).toBe(true);
    expect(canSeeInNav(s, "custodia")).toBe(false);
  });

  it("destino do login = primeira squad do primeiro value stream", () => {
    expect(firstNavSquad([{ squads: [{ slug: "assessoria" }, { slug: "custodia" }] }, { squads: [{ slug: "renda-fixa" }] }])).toBe("assessoria");
    expect(firstNavSquad([])).toBeNull();
  });
});

describe("lista de pessoas", () => {
  const now = new Date("2026-12-08T12:00:00Z");
  const ana = { accountId: "ana", name: "Ana", avatarUrl: "u" };

  it("inclui, ignora duplicado e remove", () => {
    const one = withMember(null, ana, "admin@mb", now)!;
    expect(one.members).toEqual([{ ...ana, addedAt: now.toISOString(), addedBy: "admin@mb" }]);
    expect(hasMember(one, "ana")).toBe(true);
    expect(withMember(one, ana, "admin@mb", now)).toBeUndefined();

    const none = withoutMember(one, "ana")!;
    expect(none.members).toEqual([]);
    expect(withoutMember(none, "ana")).toBeUndefined();
  });

  it("lista vazia ou inexistente não libera ninguém", () => {
    expect(hasMember(null, "ana")).toBe(false);
    expect(hasMember({ members: [] }, "ana")).toBe(false);
  });
});

describe("canViewApuracao", () => {
  it("administrador e pessoa da lista veem; quem só tem a squad pelo Jira não vê", () => {
    expect(canViewApuracao(scope({ isAdmin: true }), "custodia")).toBe(true);
    expect(canViewApuracao(scope({ apuracaoSquads: ALL }), "custodia")).toBe(true);
    expect(canViewApuracao(scope({ allowedSquads: ["custodia"] }), "custodia")).toBe(false);
    // na lista e com squad pelo Jira: vê a Apuração
    expect(canViewApuracao(scope({ allowedSquads: ["custodia"], apuracaoSquads: ALL }), "custodia")).toBe(true);
    expect(canViewApuracao(scope({}), "custodia")).toBe(false);
  });
});