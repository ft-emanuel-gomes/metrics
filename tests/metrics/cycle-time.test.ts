import { describe, it, expect } from "vitest";
import { calculateIssueCycleTime, calculateCycleTimeP85 } from "../../src/metrics/cycle-time";
import type { StatusTransition } from "../../src/services/jira-changelog";

describe("calculateIssueCycleTime", () => {
  it("retorna null quando não há transições", () => {
    expect(calculateIssueCycleTime("CT-1", [])).toBeNull();
  });

  it("retorna null quando não há transição para status de início", () => {
    const transitions: StatusTransition[] = [
      { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Backlog", toStatus: "Cancelado" },
    ];
    expect(calculateIssueCycleTime("CT-1", transitions)).toBeNull();
  });

  it("retorna null quando não há transição para Concluído", () => {
    const transitions: StatusTransition[] = [
      { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Backlog", toStatus: "In Progress" },
      { timestamp: "2026-06-05T10:00:00Z", fromStatus: "In Progress", toStatus: "Code Review" },
    ];
    expect(calculateIssueCycleTime("CT-1", transitions)).toBeNull();
  });

  it("calcula CT correto para fluxo simples (To Do → Concluído)", () => {
    const transitions: StatusTransition[] = [
      { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Backlog", toStatus: "To Do" },
      { timestamp: "2026-06-03T10:00:00Z", fromStatus: "To Do", toStatus: "In Progress" },
      { timestamp: "2026-06-10T10:00:00Z", fromStatus: "In Progress", toStatus: "Concluído" },
    ];
    const result = calculateIssueCycleTime("CT-1", transitions);
    expect(result).not.toBeNull();
    expect(result!.days).toBe(9); // 1 Jun → 10 Jun = 9 dias corridos
    expect(result!.key).toBe("CT-1");
  });

  it("usa In Progress como ponto de partida quando não há To Do", () => {
    // Caso real: Backlog → In Progress (sem passar por To Do)
    const transitions: StatusTransition[] = [
      { timestamp: "2026-04-09T09:53:12Z", fromStatus: "Backlog", toStatus: "In Progress" },
      { timestamp: "2026-04-28T09:33:25Z", fromStatus: "In Progress", toStatus: "Code Review" },
      { timestamp: "2026-06-24T08:57:40Z", fromStatus: "Waiting for Delivery", toStatus: "Concluído" },
    ];
    const result = calculateIssueCycleTime("CT-170", transitions);
    expect(result).not.toBeNull();
    expect(result!.days).toBe(75); // 9 Abr → 24 Jun = 75 dias (calendarDaysBetween)
  });

  it("CT mínimo de 1 dia quando concluído em horas, no mesmo dia que entrou em To Do", () => {
    const transitions: StatusTransition[] = [
      { timestamp: "2026-06-10T08:00:00Z", fromStatus: "Backlog", toStatus: "To Do" },
      { timestamp: "2026-06-10T16:00:00Z", fromStatus: "To Do", toStatus: "In Progress" },
      { timestamp: "2026-06-10T18:00:00Z", fromStatus: "In Progress", toStatus: "Concluído" },
    ];
    const result = calculateIssueCycleTime("CT-99", transitions);
    expect(result).not.toBeNull();
    expect(result!.days).toBe(1);
  });

  it("usa ÚLTIMA transição para Concluído (caso de retrabalho)", () => {
    const transitions: StatusTransition[] = [
      { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Backlog", toStatus: "To Do" },
      { timestamp: "2026-06-05T10:00:00Z", fromStatus: "To Do", toStatus: "In Progress" },
      { timestamp: "2026-06-08T10:00:00Z", fromStatus: "In Progress", toStatus: "Concluído" },
      // Reaberto
      { timestamp: "2026-06-09T10:00:00Z", fromStatus: "Concluído", toStatus: "In Progress" },
      // Concluído novamente
      { timestamp: "2026-06-15T10:00:00Z", fromStatus: "In Progress", toStatus: "Concluído" },
    ];
    const result = calculateIssueCycleTime("CT-50", transitions);
    expect(result).not.toBeNull();
    expect(result!.days).toBe(14); // 1 Jun → 15 Jun = 14 dias (usa última conclusão)
  });

  it("volta para antes do fluxo ZERA: conta da próxima entrada em To Do (mesma regra do WIP Aging)", () => {
    const transitions: StatusTransition[] = [
      { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Backlog", toStatus: "To Do" },
      // Volta pro backlog e depois To Do de novo
      { timestamp: "2026-06-02T10:00:00Z", fromStatus: "To Do", toStatus: "Backlog" },
      { timestamp: "2026-06-05T10:00:00Z", fromStatus: "Backlog", toStatus: "To Do" },
      { timestamp: "2026-06-10T10:00:00Z", fromStatus: "To Do", toStatus: "Concluído" },
    ];
    const result = calculateIssueCycleTime("CT-60", transitions);
    expect(result).not.toBeNull();
    expect(result!.days).toBe(5); // 5 Jun → 10 Jun (a primeira entrada saiu do fluxo)
  });

  it("RF-1401: To Do 28/10 → Selected for Development 10/11 → To Do 11/11 conta de 11/11", () => {
    const transitions: StatusTransition[] = [
      { timestamp: "2026-10-28T13:00:00Z", fromStatus: "Selected for Development", toStatus: "To Do" },
      { timestamp: "2026-11-10T13:00:00Z", fromStatus: "To Do", toStatus: "Selected for Development" },
      { timestamp: "2026-11-11T13:00:00Z", fromStatus: "Selected for Development", toStatus: "To Do" },
      { timestamp: "2026-11-12T13:00:00Z", fromStatus: "To Do", toStatus: "In Progress" },
      { timestamp: "2026-11-24T13:00:00Z", fromStatus: "In Progress", toStatus: "Concluído" },
    ];
    expect(calculateIssueCycleTime("RF-1401", transitions)!.startDate).toBe("2026-11-11T13:00:00Z");
  });

  it("sem volta para antes do fluxo, vale a PRIMEIRA entrada em To Do (idas e vindas dentro do fluxo não zeram)", () => {
    const transitions: StatusTransition[] = [
      { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Selected for Development", toStatus: "To Do" },
      { timestamp: "2026-06-02T10:00:00Z", fromStatus: "To Do", toStatus: "In Progress" },
      { timestamp: "2026-06-03T10:00:00Z", fromStatus: "In Progress", toStatus: "To Do" },
      { timestamp: "2026-06-04T10:00:00Z", fromStatus: "To Do", toStatus: "In Progress" },
      { timestamp: "2026-06-10T10:00:00Z", fromStatus: "In Progress", toStatus: "Concluído" },
    ];
    expect(calculateIssueCycleTime("CT-61", transitions)!.days).toBe(9);
  });

  it("volta para antes do fluxo DEPOIS da conclusão não mexe no início daquela conclusão", () => {
    const transitions: StatusTransition[] = [
      { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Backlog", toStatus: "To Do" },
      { timestamp: "2026-06-10T10:00:00Z", fromStatus: "To Do", toStatus: "Concluído" },
    ];
    expect(calculateIssueCycleTime("CT-62", transitions)!.days).toBe(9);
  });
});

describe("calculateCycleTimeP85", () => {
  it("retorna null para lista vazia", () => {
    const result = calculateCycleTimeP85([]);
    expect(result.p85).toBeNull();
    expect(result.issueCount).toBe(0);
  });

  it("calcula P85 com múltiplas issues", () => {
    const issues = [
      {
        key: "CT-1",
        transitions: [
          { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Backlog", toStatus: "To Do" },
          { timestamp: "2026-06-06T10:00:00Z", fromStatus: "To Do", toStatus: "Concluído" },
        ] as StatusTransition[],
      },
      {
        key: "CT-2",
        transitions: [
          { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Backlog", toStatus: "To Do" },
          { timestamp: "2026-06-11T10:00:00Z", fromStatus: "To Do", toStatus: "Concluído" },
        ] as StatusTransition[],
      },
      {
        key: "CT-3",
        transitions: [
          { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Backlog", toStatus: "To Do" },
          { timestamp: "2026-06-04T10:00:00Z", fromStatus: "To Do", toStatus: "Concluído" },
        ] as StatusTransition[],
      },
    ];

    const result = calculateCycleTimeP85(issues);
    expect(result.issueCount).toBe(3);
    expect(result.p85).not.toBeNull();
    // CTs: [3, 5, 10] (ordenado)
    // rank = 1 + 0.85*2 = 2.7 → intPart=2, fração=0.7
    // valor[2]=5, valor[3]=10 → 5 + 0.7*5 = 8.5 → CEILING = 9
    expect(result.p85).toBe(9);
  });

  it("exclui issues sem transições válidas", () => {
    const issues = [
      {
        key: "CT-1",
        transitions: [
          { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Backlog", toStatus: "To Do" },
          { timestamp: "2026-06-06T10:00:00Z", fromStatus: "To Do", toStatus: "Concluído" },
        ] as StatusTransition[],
      },
      {
        key: "CT-INVALID",
        transitions: [] as StatusTransition[], // Sem transições
      },
    ];

    const result = calculateCycleTimeP85(issues);
    expect(result.issueCount).toBe(1);
    expect(result.p85).toBe(5); // Apenas 1 issue com CT=5
  });
});

describe("Cycle Time: todos os itens concluídos entram (regra de 07/12/2026)", () => {
  it("nunca passou pelo fluxo (Backlog → Concluído): conta da data de criação", () => {
    const t: StatusTransition[] = [{ timestamp: "2026-11-19T17:39:00Z", fromStatus: "Backlog", toStatus: "Concluído" }];
    const r = calculateIssueCycleTime("BK-1422", t, "2026-11-10T12:00:00Z");
    expect(r!.startDate).toBe("2026-11-10T12:00:00Z");
    expect(r!.days).toBe(9);
  });
  it("sem data de criação: usa a primeira transição e entra com o mínimo de 1 dia", () => {
    const t: StatusTransition[] = [{ timestamp: "2026-12-03T12:47:00Z", fromStatus: "Backlog", toStatus: "Concluído" }];
    expect(calculateIssueCycleTime("BK-1478", t)!.days).toBe(1);
  });
  it("pulou o To Do (Selected for Development → Code Review): começa no primeiro status do fluxo", () => {
    const t: StatusTransition[] = [
      { timestamp: "2026-06-01T10:00:00Z", fromStatus: "Backlog", toStatus: "Selected for Development" },
      { timestamp: "2026-06-03T10:00:00Z", fromStatus: "Selected for Development", toStatus: "Code Review" },
      { timestamp: "2026-06-08T10:00:00Z", fromStatus: "Code Review", toStatus: "Concluído" },
    ];
    expect(calculateIssueCycleTime("CT-70", t, "2026-05-20T10:00:00Z")!.days).toBe(5);
  });
  it("nasceu no fluxo (criado já em To Do): começa na criação", () => {
    const t: StatusTransition[] = [
      { timestamp: "2026-06-05T10:00:00Z", fromStatus: "To Do", toStatus: "In Progress" },
      { timestamp: "2026-06-10T10:00:00Z", fromStatus: "In Progress", toStatus: "Concluído" },
    ];
    expect(calculateIssueCycleTime("CT-71", t, "2026-06-01T10:00:00Z")!.days).toBe(9);
  });
  it("sem conclusão continua fora", () => {
    const t: StatusTransition[] = [{ timestamp: "2026-06-05T10:00:00Z", fromStatus: "Backlog", toStatus: "Cancelado" }];
    expect(calculateIssueCycleTime("CT-72", t, "2026-06-01T10:00:00Z")).toBeNull();
  });
});