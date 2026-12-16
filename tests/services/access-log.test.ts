import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { setConfigBackend, clearConfigCache, type ConfigBackend } from "@/services/config-store";
import { recordAccess, listAccessEvents } from "@/services/access-log";
import { expiredMonths, levelOf, monthKey, pruneEvents, retentionMonths, summarizeUsers, toCsv, type AccessEvent } from "@/lib/access-log-rules";

// Armazenamento em memória no lugar do S3 (com ETag, como o config-store espera)
const files = new Map<string, { body: string; etag: string }>();
let n = 0;
const memory: ConfigBackend = {
  async get(key) {
    return files.get(key) ?? null;
  },
  async put(key, body) {
    const etag = String(++n);
    files.set(key, { body, etag });
    return { etag };
  },
  async delete(key) {
    files.delete(key);
  },
};

const NOW = new Date("2026-12-15T15:00:00Z");
const ev = (at: string, type: AccessEvent["type"], accountId = "a1", extra: Partial<AccessEvent> = {}): AccessEvent => ({
  at,
  type,
  accountId,
  name: "Ana",
  email: "ana@montebravo.com.br",
  ...extra,
});

describe("Logs de acesso: regras (15/12/2026)", () => {
  it("retenção de 90 dias", () => {
    const kept = pruneEvents([ev("2026-09-15T12:00:00Z", "login"), ev("2026-09-17T12:00:00Z", "login")], NOW);
    expect(kept.map((e) => e.at)).toEqual(["2026-09-17T12:00:00Z"]);
  });

  it("meses cobertos pela retenção e meses a apagar", () => {
    expect(retentionMonths(NOW)).toEqual(["2026-12", "2026-11", "2026-10", "2026-09"]);
    expect(expiredMonths(NOW)).toContain("2026-08");
    expect(expiredMonths(NOW)).not.toContain("2026-09");
    expect(monthKey("2026-12-01T02:00:00Z")).toBe("2026-11"); // 23h do dia 30/11 em Brasília
  });

  it("nível de acesso", () => {
    expect(levelOf({ isAdmin: true, allowedSquads: [] })).toBe("administrador");
    expect(levelOf({ isAdmin: false, allowedSquads: ["rf"] })).toBe("squad");
    expect(levelOf({ isAdmin: false, allowedSquads: [] })).toBe("apuracao");
  });

  it("usuários a partir dos acessos: primeiro e último login, logout, contagens e quem só foi negado", () => {
    const users = summarizeUsers(
      [
        ev("2026-10-01T12:00:00Z", "login", "a1", { level: "squad", squads: 2 }),
        ev("2026-12-10T12:00:00Z", "login", "a1", { level: "administrador", squads: 9, name: "Ana Souza" }),
        ev("2026-12-10T18:00:00Z", "logout", "a1", { name: "Ana Souza" }),
        ev("2026-12-12T12:00:00Z", "login_negado", "b2", { name: "", email: "bruno@x.com", reason: "no_squads" }),
      ],
      NOW
    );
    expect(users.map((u) => u.accountId)).toEqual(["b2", "a1"]);
    expect(users[1]).toMatchObject({
      name: "Ana Souza",
      firstAt: "2026-10-01T12:00:00Z",
      lastAt: "2026-12-10T12:00:00Z",
      lastLogoutAt: "2026-12-10T18:00:00Z",
      logins30d: 1,
      logins90d: 2,
      level: "administrador",
      squads: 9,
    });
    expect(users[0]).toMatchObject({ email: "bruno@x.com", lastAt: null, denied90d: 1 });
  });

  it("CSV com ; e aspas", () => {
    expect(toCsv(["a", "b"], [["x;y", 'diz "oi"']])).toBe('a;b\n"x;y";"diz ""oi"""');
  });
});

describe("Logs de acesso: gravação no armazenamento", () => {
  beforeEach(() => {
    files.clear();
    clearConfigCache();
    setConfigBackend(memory);
  });
  afterAll(() => setConfigBackend(null));

  it("grava no arquivo do mês, sem nada além de nome, e-mail e accountId da pessoa", async () => {
    const t = Date.now();
    await recordAccess({ at: new Date(t - 60_000).toISOString(), type: "login", method: "atlassian", accountId: "a1", name: "Ana", email: "ana@x.com", level: "squad", squads: 1 });
    await recordAccess({ at: new Date(t).toISOString(), type: "logout", accountId: "a1", name: "Ana", email: "ana@x.com" });
    const events = await listAccessEvents();
    expect(events.map((e) => e.type)).toEqual(["logout", "login"]);
    expect(Object.keys(events[1]).sort()).toEqual(["accountId", "at", "email", "level", "method", "name", "squads", "type"]);
  });

  it("apaga o arquivo de um mês que passou da retenção", async () => {
    const old = `logs/access/${expiredMonths()[0]}.json`;
    files.set(old, { body: JSON.stringify({ events: [] }), etag: "x" });
    await recordAccess({ type: "logout", accountId: "a1", name: "Ana", email: "ana@x.com" });
    expect(files.has(old)).toBe(false);
  });

  it("falha no armazenamento não lança erro (login não pode cair por causa do log)", async () => {
    setConfigBackend({ get: async () => { throw new Error("S3 fora"); }, put: async () => ({}) });
    clearConfigCache();
    await expect(recordAccess({ type: "logout", accountId: "a1", name: "Ana", email: "ana@x.com" })).resolves.toBeUndefined();
  });
});
