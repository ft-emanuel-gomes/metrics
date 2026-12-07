import { describe, it, expect } from "vitest";
import {
  correctHistoricalCompleted,
  countsInSprint,
  lastDoneAtMs,
  latestSprintIdOf,
  normalizeCanceledThenDone,
  pickDesignOutsideSprint,
  usesSprintScopedRule,
  windowStartFromCloses,
} from "../../src/metrics/sprint-scope";

const t = (iso: string) => new Date(iso).getTime();
const card = (key: string, ...dones: string[]) => ({ key, transitions: dones.map((d) => ({ timestamp: d, toStatus: "Concluído" })) });

describe("janela da sprint", () => {
  it("começa no fechamento da sprint anterior, sem limite de horas", () => {
    // Fechou sexta 10h, abriu segunda 14h (76h depois): a janela começa no fechamento
    const prev = [
      { startDate: "2026-11-20T13:00:00Z", completeDate: "2026-12-04T13:00:00Z" },
      { startDate: "2026-11-06T13:00:00Z", completeDate: "2026-11-20T13:00:00Z" },
    ];
    expect(windowStartFromCloses(t("2026-12-07T17:00:00Z"), prev)).toBe(t("2026-12-04T13:00:00Z"));
  });
  it("anterior fechada segundos DEPOIS do início desta: a janela começa no fechamento dela (sem card nas duas)", () => {
    const prev = [{ startDate: "2026-11-09T18:19:00Z", completeDate: "2026-11-23T12:13:40Z" }];
    expect(windowStartFromCloses(t("2026-11-23T12:13:00Z"), prev)).toBe(t("2026-11-23T12:13:40Z"));
  });
  it("ignora sprints que começam depois e as sem fechamento; sem anterior = o início", () => {
    const others = [{ startDate: "2026-12-15T12:00:00Z", completeDate: "2026-12-29T12:00:00Z" }, { startDate: "2026-11-01T12:00:00Z" }];
    expect(windowStartFromCloses(t("2026-12-01T12:00:00Z"), others)).toBe(t("2026-12-01T12:00:00Z"));
  });
  it("regra full vale para sprints iniciadas a partir de 01/12/2026 (Brasília)", () => {
    expect(usesSprintScopedRule("2026-12-01T03:00:00Z")).toBe(true);
    expect(usesSprintScopedRule("2026-12-01T02:59:00Z")).toBe(false);
  });
});

describe("correção do histórico: cada card numa sprint só", () => {
  // Sprint 1: 05/05 14:34 → 19/05 14:20; Sprint 2: janela 19/05 14:20 → 02/06 14:24
  const s1 = { start: t("2026-05-05T14:34:00Z"), end: t("2026-05-19T14:20:00Z") };
  const s2 = { start: t("2026-05-19T14:20:00Z"), end: t("2026-06-02T14:24:00Z") };

  it("dia de virada: concluído antes do fechamento fica só na sprint que fechou", () => {
    const lc183 = card("LC-183", "2026-05-19T12:03:00Z");
    expect(correctHistoricalCompleted([lc183], [], s1.start, s1.end).map((c) => c.key)).toEqual(["LC-183"]);
    expect(correctHistoricalCompleted([lc183], [], s2.start, s2.end)).toEqual([]);
  });

  it("concluído entre o fechamento e a abertura da seguinte vai para a seguinte (se estiver nela)", () => {
    const c = card("CS-1", "2026-05-19T15:00:00Z");
    expect(correctHistoricalCompleted([c], [], s1.start, s1.end)).toEqual([]);
    expect(correctHistoricalCompleted([], [c], s2.start, s2.end).map((x) => x.key)).toEqual(["CS-1"]);
  });

  it("card reaberto conta só na sprint da ÚLTIMA conclusão", () => {
    const c = card("BK-393", "2026-05-10T10:00:00Z", "2026-05-25T10:00:00Z");
    expect(correctHistoricalCompleted([c], [], s1.start, s1.end)).toEqual([]);
    expect(correctHistoricalCompleted([c], [], s2.start, s2.end).map((x) => x.key)).toEqual(["BK-393"]);
  });

  it("card numa sprint só e concluído dentro dela não muda; sem repetir quando vem nas duas bases", () => {
    const c = card("RV-9", "2026-05-12T10:00:00Z");
    expect(correctHistoricalCompleted([c], [c], s1.start, s1.end).map((x) => x.key)).toEqual(["RV-9"]);
  });

  it("cancelado por engano na base da época não entra pela janela (só pela regra da última sprint)", () => {
    const c = { ...card("RF-1094", "2026-05-25T10:00:00Z"), reopenedFromCanceled: true };
    expect(correctHistoricalCompleted([c], [], s2.start, s2.end)).toEqual([]);
  });
});

describe("cancelado por engano e depois concluído", () => {
  const tr = (timestamp: string, fromStatus: string, toStatus: string) => ({ timestamp, fromStatus, toStatus });

  it("a conclusão vale no momento em que foi para Cancelado", () => {
    const { transitions, reopenedFromCanceled } = normalizeCanceledThenDone([
      tr("2026-11-01T10:00:00Z", "Pendente", "To Do"),
      tr("2026-11-05T10:00:00Z", "To Do", "In Progress"),
      tr("2026-11-17T14:05:00Z", "In Progress", "Cancelado"),
      tr("2026-12-01T19:19:00Z", "Cancelado", "Concluído"),
    ]);
    expect(reopenedFromCanceled).toBe(true);
    expect(transitions).toHaveLength(3);
    expect(transitions[2]).toEqual(tr("2026-11-17T14:05:00Z", "In Progress", "Concluído"));
    expect(lastDoneAtMs(transitions)).toBe(t("2026-11-17T14:05:00Z"));
  });

  it("card comum (ou cancelado que voltou ao fluxo antes de concluir) não muda", () => {
    const comum = [tr("2026-11-05T10:00:00Z", "To Do", "In Progress"), tr("2026-11-06T10:00:00Z", "In Progress", "Concluído")];
    expect(normalizeCanceledThenDone(comum)).toEqual({ transitions: comum, reopenedFromCanceled: false });
    const voltou = [tr("2026-11-05T10:00:00Z", "To Do", "Cancelado"), tr("2026-11-06T10:00:00Z", "Cancelado", "To Do"), tr("2026-11-07T10:00:00Z", "To Do", "Concluído")];
    expect(normalizeCanceledThenDone(voltou).reopenedFromCanceled).toBe(false);
  });

  it("última sprint do campo Sprint: a de início mais recente; sem data = futura (a mais recente)", () => {
    expect(latestSprintIdOf([{ id: 5, startDate: "2026-10-20T12:00:00Z" }, { id: 7, startDate: "2026-11-17T12:00:00Z" }, { id: 6, startDate: "2026-11-03T12:00:00Z" }])).toBe(7);
    expect(latestSprintIdOf([{ id: 7, startDate: "2026-11-17T12:00:00Z" }, { id: 8 }])).toBe(8);
    expect(latestSprintIdOf([])).toBeUndefined();
  });

  it("conta só na última sprint em que esteve, independente da janela", () => {
    const c = { transitions: [{ timestamp: "2026-11-17T14:05:00Z", toStatus: "Concluído" }], reopenedFromCanceled: true, latestSprintId: 7 };
    expect(countsInSprint(c, 7, t("2026-11-17T15:00:00Z"), t("2026-12-01T12:00:00Z"))).toBe(true);
    expect(countsInSprint(c, 6, t("2026-11-03T12:00:00Z"), t("2026-11-17T17:00:00Z"))).toBe(false);
    const comum = { transitions: [{ timestamp: "2026-11-10T10:00:00Z", toStatus: "Concluído" }] };
    expect(countsInSprint(comum, 6, t("2026-11-03T12:00:00Z"), t("2026-11-17T17:00:00Z"))).toBe(true);
  });
});

describe("Design fora de sprint conta pelo período (regra de 07/12/2026)", () => {
  const win = { start: t("2026-12-01T12:00:00Z"), end: t("2026-12-14T12:00:00Z") };
  const issue = (key: string, issueType: string, done: string) => ({ key, issueType, transitions: [{ timestamp: done, toStatus: "Concluído" }] });
  it("entra só Design, concluído na janela e que não está entre os cards da sprint", () => {
    const got = pickDesignOutsideSprint(
      [
        issue("RF-1058", "Design", "2026-12-03T10:00:00Z"), // entra
        issue("RF-9", "Design", "2026-12-03T10:00:00Z"), // já conta na sprint
        issue("RF-1", "História", "2026-12-03T10:00:00Z"), // não é Design
        issue("RF-2", "Design", "2026-11-20T10:00:00Z"), // antes da janela
        issue("RF-3", "Design", "2026-12-20T10:00:00Z"), // depois do encerramento
      ],
      new Set(["RF-9"]),
      win.start,
      win.end
    );
    expect(got.map((i) => i.key)).toEqual(["RF-1058"]);
  });
});