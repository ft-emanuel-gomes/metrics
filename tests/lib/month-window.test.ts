import { describe, it, expect } from "vitest";
import { monthWindowBrt, previousMonthWindowBrt } from "../../src/lib/month-window";

const ms = (iso: string) => new Date(iso).getTime();

describe("janela mensal do Kanban (fuso de Brasília)", () => {
  it("dezembro: do dia 1 às 00:00 de Brasília até o último instante do mês", () => {
    const w = monthWindowBrt(ms("2026-12-18T15:00:00Z"));
    expect(w.label).toBe("Dezembro/26");
    expect(w.startIso).toBe("2026-12-01T03:00:00.000Z");
    expect(w.endIso).toBe("2027-01-01T02:59:59.999Z");
    expect(w.endMs - w.startMs).toBe(31 * 86_400_000 - 1);
  });

  it("a virada do mês respeita Brasília: 01/12 00:30 UTC ainda é 30/11 em Brasília", () => {
    expect(monthWindowBrt(ms("2026-12-01T00:30:00Z")).label).toBe("Novembro/26");
    expect(monthWindowBrt(ms("2026-12-01T03:00:00Z")).label).toBe("Dezembro/26");
  });

  it("mês anterior, inclusive na virada do ano", () => {
    expect(previousMonthWindowBrt(ms("2026-12-18T15:00:00Z")).label).toBe("Novembro/26");
    const jan = previousMonthWindowBrt(ms("2027-01-05T12:00:00Z"));
    expect(jan.label).toBe("Dezembro/26");
    expect(jan.endMs).toBe(monthWindowBrt(ms("2027-01-05T12:00:00Z")).startMs - 1);
  });

  it("fevereiro de ano não bissexto tem 28 dias", () => {
    const w = monthWindowBrt(ms("2027-02-10T12:00:00Z"));
    expect(Math.round((w.endMs - w.startMs + 1) / 86_400_000)).toBe(28);
  });
});
