import { describe, it, expect, vi, afterEach } from "vitest";
import { bordoCached, invalidateBordo, typesKey, getBordoStatus, setBordoSquadStatus } from "@/services/bordo-cache";

// Cada teste usa uma squad própria: o estado do cache vive no globalThis e é compartilhado entre os testes.
describe("bordoCached", () => {
  afterEach(() => vi.useRealTimers());

  it("calcula na primeira leitura e devolve o cache nas seguintes", async () => {
    const compute = vi.fn(async () => 42);
    const a = await bordoCached("sq-hit", "live", ["*"], compute);
    const b = await bordoCached("sq-hit", "live", ["*"], compute);
    expect(a.data).toBe(42);
    expect(b).toEqual(a);
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it("parâmetros diferentes geram chaves diferentes", async () => {
    const compute = vi.fn(async () => 1);
    await bordoCached("sq-keys", "live", ["*"], compute);
    await bordoCached("sq-keys", "live", ["Bug"], compute);
    await bordoCached("sq-keys", "flow", ["*"], compute);
    expect(compute).toHaveBeenCalledTimes(3);
  });

  it("refresh ignora o cache e grava o valor novo", async () => {
    let n = 0;
    const compute = async () => ++n;
    await bordoCached("sq-refresh", "live", [], compute);
    const r = await bordoCached("sq-refresh", "live", [], compute, { refresh: true });
    const after = await bordoCached("sq-refresh", "live", [], compute);
    expect(r.data).toBe(2);
    expect(after.data).toBe(2);
  });

  it("buscas simultâneas da mesma chave compartilham uma única ida ao Jira", async () => {
    let resolve!: (v: string) => void;
    const compute = vi.fn(() => new Promise<string>((r) => (resolve = r)));
    const p1 = bordoCached("sq-inflight", "exec", [], compute);
    const p2 = bordoCached("sq-inflight", "exec", [], compute);
    resolve("ok");
    const [a, b] = await Promise.all([p1, p2]);
    expect(compute).toHaveBeenCalledTimes(1);
    expect(a.data).toBe("ok");
    expect(b.data).toBe("ok");
  });

  it("vence depois de 15 minutos", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T12:00:00Z"));
    const compute = vi.fn(async () => "x");
    await bordoCached("sq-ttl", "live", [], compute);
    vi.setSystemTime(new Date("2026-12-10T12:14:00Z"));
    await bordoCached("sq-ttl", "live", [], compute);
    expect(compute).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date("2026-12-10T12:16:00Z"));
    await bordoCached("sq-ttl", "live", [], compute);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("erro no cálculo não apaga o valor anterior", async () => {
    await bordoCached("sq-err", "live", [], async () => "old");
    await expect(bordoCached("sq-err", "live", [], async () => { throw new Error("jira fora"); }, { refresh: true })).rejects.toThrow("jira fora");
    const r = await bordoCached("sq-err", "live", [], async () => "new");
    expect(r.data).toBe("old");
  });

  it("invalidateBordo descarta só a squad informada", async () => {
    const compute = vi.fn(async () => 1);
    await bordoCached("sq-inv-a", "live", [], compute);
    await bordoCached("sq-inv-b", "live", [], compute);
    invalidateBordo("sq-inv-a");
    await bordoCached("sq-inv-a", "live", [], compute);
    await bordoCached("sq-inv-b", "live", [], compute);
    expect(compute).toHaveBeenCalledTimes(3);
  });

  it("squad cujo slug é prefixo de outra não invalida a outra", async () => {
    const compute = vi.fn(async () => 1);
    await bordoCached("sq-pre", "live", [], compute);
    await bordoCached("sq-pre-longa", "live", [], compute);
    invalidateBordo("sq-pre");
    await bordoCached("sq-pre-longa", "live", [], compute);
    expect(compute).toHaveBeenCalledTimes(2);
  });
});

describe("typesKey", () => {
  it("normaliza a ordem e usa * sem filtro", () => {
    expect(typesKey(["Story", "Bug"])).toBe("Bug,Story");
    expect(typesKey([])).toBe("*");
    expect(typesKey(undefined)).toBe("*");
  });
});

describe("status da squad", () => {
  it("acumula os campos gravados", () => {
    setBordoSquadStatus("sq-status", { running: true });
    setBordoSquadStatus("sq-status", { updatedAt: "2026-12-10T12:00:00.000Z", running: false });
    expect(getBordoStatus("sq-status").squad).toEqual({ running: false, updatedAt: "2026-12-10T12:00:00.000Z" });
  });
});
