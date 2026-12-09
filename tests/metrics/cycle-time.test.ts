import { describe, it, expect } from "vitest";
import { calculateIssueCycleTime, calculateCycleTimeP85 } from "../../src/metrics/cycle-time";
import type { StatusTransition } from "../../src/services/jira-changelog";

// Regra de 09/12/2026: o Cycle Time conta do PONTO DE COMPROMISSO (Em Progresso ou depois) até a última conclusão.
// Tempo em To Do não conta.

describe("calculateIssueCycleTime", () => {
  it("retorna null quando não há transições", () => {
    expect(calculateIssueCycleTime("CT-1", [])).toBeNull();
  });

  it("retorna null quando não há transição para Concluído (cancelado)", () => {
    const transitions: StatusTransition[] = [{ timestamp: "2026-06-01T10:00:00Z", fromStatus: "Backlog", toStatus: "Cancelado" }];
    expect(calculateIssueCycleTime("CT-1", transitions)).toBeNull();
  });

  it("retorna null quando não há transição para Concluído", () => {
    const transitions: StatusTransition[] = [
      { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Backlog", toStatus: "In Progress" },
      { timestamp: "2026-06-05T10:00:00Z", fromStatus: "In Progress", toStatus: "Code Review" },
    ];
    expect(calculateIssueCycleTime("CT-1", transitions)).toBeNull();
  });

  it("conta de Em Progresso até Concluído: o tempo em To Do fica de fora", () => {
    const transitions: StatusTransition[] = [
      { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Backlog", toStatus: "To Do" },
      { timestamp: "2026-06-03T10:00:00Z", fromStatus: "To Do", toStatus: "In Progress" },
      { timestamp: "2026-06-10T10:00:00Z", fromStatus: "In Progress", toStatus: "Concluído" },
    ];
    const result = calculateIssueCycleTime("CT-1", transitions);
    expect(result!.startDate).toBe("2026-06-03T10:00:00Z");
    expect(result!.days).toBe(7); // 3 Jun → 10 Jun (antes: 9, contando o To Do)
    expect(result!.key).toBe("CT-1");
  });

  it("Backlog → In Progress (sem To Do) começa em In Progress", () => {
    const transitions: StatusTransition[] = [
      { timestamp: "2026-04-09T09:53:12Z", fromStatus: "Backlog", toStatus: "In Progress" },
      { timestamp: "2026-04-28T09:33:25Z", fromStatus: "In Progress", toStatus: "Code Review" },
      { timestamp: "2026-06-24T08:57:40Z", fromStatus: "Waiting for Delivery", toStatus: "Concluído" },
    ];
    expect(calculateIssueCycleTime("CT-170", transitions)!.days).toBe(75);
  });

  it("mínimo de 1 dia quando concluído em horas", () => {
    const transitions: StatusTransition[] = [
      { timestamp: "2026-06-10T08:00:00Z", fromStatus: "Backlog", toStatus: "To Do" },
      { timestamp: "2026-06-10T16:00:00Z", fromStatus: "To Do", toStatus: "In Progress" },
      { timestamp: "2026-06-10T18:00:00Z", fromStatus: "In Progress", toStatus: "Concluído" },
    ];
    expect(calculateIssueCycleTime("CT-99", transitions)!.days).toBe(1);
  });

  it("usa a ÚLTIMA conclusão; reabrir para Em Progresso não zera o início", () => {
    const transitions: StatusTransition[] = [
      { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Backlog", toStatus: "To Do" },
      { timestamp: "2026-06-05T10:00:00Z", fromStatus: "To Do", toStatus: "In Progress" },
      { timestamp: "2026-06-08T10:00:00Z", fromStatus: "In Progress", toStatus: "Concluído" },
      { timestamp: "2026-06-09T10:00:00Z", fromStatus: "Concluído", toStatus: "In Progress" },
      { timestamp: "2026-06-15T10:00:00Z", fromStatus: "In Progress", toStatus: "Concluído" },
    ];
    expect(calculateIssueCycleTime("CT-50", transitions)!.days).toBe(10); // 5 Jun → 15 Jun
  });

  it("voltar para To Do ZERA: conta da próxima entrada em Em Progresso", () => {
    const transitions: StatusTransition[] = [
      { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Selected for Development", toStatus: "To Do" },
      { timestamp: "2026-06-02T10:00:00Z", fromStatus: "To Do", toStatus: "In Progress" },
      { timestamp: "2026-06-03T10:00:00Z", fromStatus: "In Progress", toStatus: "To Do" },
      { timestamp: "2026-06-04T10:00:00Z", fromStatus: "To Do", toStatus: "In Progress" },
      { timestamp: "2026-06-10T10:00:00Z", fromStatus: "In Progress", toStatus: "Concluído" },
    ];
    expect(calculateIssueCycleTime("CT-61", transitions)!.days).toBe(6); // 4 Jun → 10 Jun
  });

  it("voltar para antes do fluxo ZERA (RF-1401): conta da próxima entrada em Em Progresso", () => {
    const transitions: StatusTransition[] = [
      { timestamp: "2026-10-28T13:00:00Z", fromStatus: "Selected for Development", toStatus: "To Do" },
      { timestamp: "2026-10-29T13:00:00Z", fromStatus: "To Do", toStatus: "In Progress" },
      { timestamp: "2026-11-10T13:00:00Z", fromStatus: "In Progress", toStatus: "Selected for Development" },
      { timestamp: "2026-11-11T13:00:00Z", fromStatus: "Selected for Development", toStatus: "To Do" },
      { timestamp: "2026-11-12T13:00:00Z", fromStatus: "To Do", toStatus: "In Progress" },
      { timestamp: "2026-11-24T13:00:00Z", fromStatus: "In Progress", toStatus: "Concluído" },
    ];
    expect(calculateIssueCycleTime("RF-1401", transitions)!.startDate).toBe("2026-11-12T13:00:00Z");
  });

  it("nunca passou por Em Progresso (To Do → Concluído): conta da conclusão, com o mínimo de 1 dia", () => {
    const transitions: StatusTransition[] = [
      { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Backlog", toStatus: "To Do" },
      { timestamp: "2026-06-10T10:00:00Z", fromStatus: "To Do", toStatus: "Concluído" },
    ];
    const r = calculateIssueCycleTime("CT-62", transitions);
    expect(r!.startDate).toBe("2026-06-10T10:00:00Z");
    expect(r!.days).toBe(1);
  });
});

describe("calculateCycleTimeP85", () => {
  const issue = (key: string, start: string, end: string) => ({
    key,
    transitions: [
      { timestamp: start, fromStatus: "To Do", toStatus: "In Progress" },
      { timestamp: end, fromStatus: "In Progress", toStatus: "Concluído" },
    ] as StatusTransition[],
  });

  it("retorna null para lista vazia", () => {
    const result = calculateCycleTimeP85([]);
    expect(result.p85).toBeNull();
    expect(result.issueCount).toBe(0);
  });

  it("calcula P85 com múltiplas issues (PERCENTILE.INC + CEILING)", () => {
    const result = calculateCycleTimeP85([
      issue("CT-1", "2026-06-01T10:00:00Z", "2026-06-06T10:00:00Z"),
      issue("CT-2", "2026-06-01T10:00:00Z", "2026-06-11T10:00:00Z"),
      issue("CT-3", "2026-06-01T10:00:00Z", "2026-06-04T10:00:00Z"),
    ]);
    expect(result.issueCount).toBe(3);
    // CTs [3, 5, 10]: rank 2,7 → 5 + 0,7 × 5 = 8,5 → CEILING = 9
    expect(result.p85).toBe(9);
  });

  it("exclui issues sem transições válidas", () => {
    const result = calculateCycleTimeP85([issue("CT-1", "2026-06-01T10:00:00Z", "2026-06-06T10:00:00Z"), { key: "CT-INVALID", transitions: [] }]);
    expect(result.issueCount).toBe(1);
    expect(result.p85).toBe(5);
  });
});

describe("Cycle Time: todos os concluídos entram, a partir do compromisso (regra de 09/12/2026)", () => {
  it("nunca passou pelo fluxo (Backlog → Concluído): 1 dia (o compromisso é a conclusão)", () => {
    const t: StatusTransition[] = [{ timestamp: "2026-11-19T17:39:00Z", fromStatus: "Backlog", toStatus: "Concluído" }];
    const r = calculateIssueCycleTime("BK-1422", t, "2026-11-10T12:00:00Z");
    expect(r!.startDate).toBe("2026-11-19T17:39:00Z");
    expect(r!.days).toBe(1);
  });
  it("pulou Em Progresso (Selected for Development → Code Review): começa no primeiro status depois de Em Progresso", () => {
    const t: StatusTransition[] = [
      { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Backlog", toStatus: "Selected for Development" },
      { timestamp: "2026-06-03T10:00:00Z", fromStatus: "Selected for Development", toStatus: "Code Review" },
      { timestamp: "2026-06-08T10:00:00Z", fromStatus: "Code Review", toStatus: "Concluído" },
    ];
    expect(calculateIssueCycleTime("CT-70", t, "2026-05-20T10:00:00Z")!.days).toBe(5);
  });
  it("criado em To Do: conta da entrada em Em Progresso, não da criação", () => {
    const t: StatusTransition[] = [
      { timestamp: "2026-06-05T10:00:00Z", fromStatus: "To Do", toStatus: "In Progress" },
      { timestamp: "2026-06-10T10:00:00Z", fromStatus: "In Progress", toStatus: "Concluído" },
    ];
    expect(calculateIssueCycleTime("CT-71", t, "2026-06-01T10:00:00Z")!.days).toBe(5);
  });
  it("criado já em Em Progresso: começa na criação", () => {
    const t: StatusTransition[] = [{ timestamp: "2026-06-10T10:00:00Z", fromStatus: "In Progress", toStatus: "Concluído" }];
    expect(calculateIssueCycleTime("CT-73", t, "2026-06-01T10:00:00Z")!.days).toBe(9);
  });
  it("status em qualquer grafia ('A FAZER', 'EM PROGRESSO')", () => {
    const t: StatusTransition[] = [
      { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Backlog", toStatus: "A FAZER" },
      { timestamp: "2026-06-04T10:00:00Z", fromStatus: "A FAZER", toStatus: "EM PROGRESSO" },
      { timestamp: "2026-06-10T10:00:00Z", fromStatus: "EM PROGRESSO", toStatus: "Concluído" },
    ];
    expect(calculateIssueCycleTime("CT-74", t)!.days).toBe(6);
  });
  it("sem conclusão continua fora", () => {
    const t: StatusTransition[] = [{ timestamp: "2026-06-05T10:00:00Z", fromStatus: "Backlog", toStatus: "Cancelado" }];
    expect(calculateIssueCycleTime("CT-72", t, "2026-06-01T10:00:00Z")).toBeNull();
  });
});
