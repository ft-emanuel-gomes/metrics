import { describe, it, expect } from "vitest";
import { buildArrivalThroughput, calendarDaysSpan, median, type ArrivalThroughputInput } from "../../src/metrics/arrival-throughput";
import { calculateWipAging, findUpstreamStart } from "../../src/metrics/wip-aging";
import { isUpstreamStatus } from "../../src/config/status-mapping";

const tr = (fromStatus: string, toStatus: string, timestamp: string) => ({ fromStatus, toStatus, timestamp });

describe("findUpstreamStart (WIP Upstream)", () => {
  it("o Backlog não conta (regra de 09/12/2026): conta da entrada em Refinamento; andar dentro do Upstream não zera", () => {
    const t = [tr("Backlog", "Refinamento Técnico", "2026-11-10T10:00:00Z"), tr("Refinamento Técnico", "Selected for Development", "2026-11-20T10:00:00Z")];
    expect(findUpstreamStart(t, "2026-11-01T10:00:00Z")).toBe("2026-11-10T10:00:00Z");
  });

  it("nasceu em Business Definition e só andou dentro do Upstream: conta da criação", () => {
    const t = [tr("Business Definition", "Refinamento de Negócio", "2026-11-05T10:00:00Z"), tr("Refinamento de Negócio", "Refinamento Técnico", "2026-11-10T10:00:00Z")];
    expect(findUpstreamStart(t, "2026-11-01T10:00:00Z")).toBe("2026-11-01T10:00:00Z");
  });

  it("Backlog → Business Definition: conta da entrada em Business Definition", () => {
    const t = [tr("Backlog", "Business Definition", "2026-11-08T10:00:00Z"), tr("Business Definition", "Refinamento Técnico", "2026-11-12T10:00:00Z")];
    expect(findUpstreamStart(t, "2026-11-01T10:00:00Z")).toBe("2026-11-08T10:00:00Z");
  });

  it("saiu do Upstream (fluxo ou Backlog) e voltou: conta da última volta", () => {
    const t = [
      tr("Backlog", "To Do", "2026-11-05T10:00:00Z"),
      tr("To Do", "Refinamento Técnico", "2026-11-12T10:00:00Z"),
      tr("Refinamento Técnico", "Backlog", "2026-11-15T10:00:00Z"),
      tr("Backlog", "Refinamento de Negócio", "2026-11-16T10:00:00Z"),
    ];
    expect(findUpstreamStart(t, "2026-11-01T10:00:00Z")).toBe("2026-11-16T10:00:00Z");
  });

  it("sem histórico: data de criação", () => {
    expect(findUpstreamStart([], "2026-11-01T10:00:00Z")).toBe("2026-11-01T10:00:00Z");
  });

  it("status em qualquer grafia; Lista de Pendências não é Upstream", () => {
    expect(isUpstreamStatus("REFINAMENTO TÉCNICO")).toBe(true);
    expect(isUpstreamStatus("Selecionado para Desenvolvimento")).toBe(true);
    expect(isUpstreamStatus("Lista de Pendências")).toBe(false);
    // Regra de 09/12/2026: o Upstream começa em Business Definition; o Backlog fica fora
    expect(isUpstreamStatus("Backlog")).toBe(false);
    expect(isUpstreamStatus("Business Definition")).toBe(true);
    expect(isUpstreamStatus("To Do")).toBe(false);
  });

  it("calculateWipAging com a regra do Upstream: idade pela última entrada", () => {
    const res = calculateWipAging(
      [{ key: "RF-1", summary: "x", status: "Refinamento Técnico", created: "2026-11-01T12:00:00Z", transitions: [tr("To Do", "Refinamento Técnico", "2026-11-20T12:00:00Z")] }],
      new Date("2026-11-30T12:00:00Z"),
      findUpstreamStart
    );
    expect(res.issues[0].agingDays).toBe(10);
  });
});

describe("Arrival & Throughput rate", () => {
  const closed = (id: number, start: string, end: string, arrival: number, throughput: number): ArrivalThroughputInput => ({
    id, name: `S${id}`, state: "closed", startDate: start, endDate: end, arrival, throughput,
  });

  it("dias corridos fracionários, mínimo 1; mediana", () => {
    expect(calendarDaysSpan("2026-11-01T00:00:00Z", "2026-11-15T00:00:00Z")).toBe(14);
    expect(calendarDaysSpan("2026-11-01T00:00:00Z", "2026-11-01T05:00:00Z")).toBe(1);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([])).toBeNull();
  });

  it("concluídas, vigente (Throughput até agora) e próxima projetada pela mediana", () => {
    const sprints: ArrivalThroughputInput[] = [
      { id: 5, name: "S5", state: "future", startDate: "2026-12-15T00:00:00Z", endDate: "2026-12-29T00:00:00Z", arrival: 28, throughput: null },
      closed(1, "2026-10-06T00:00:00Z", "2026-10-20T00:00:00Z", 28, 14), // 1,00
      closed(2, "2026-10-20T00:00:00Z", "2026-11-03T00:00:00Z", 14, 28), // 2,00
      closed(3, "2026-11-03T00:00:00Z", "2026-11-17T00:00:00Z", 21, 21), // 1,50
      { id: 4, name: "S4", state: "active", startDate: "2026-12-01T00:00:00Z", endDate: "2026-12-15T00:00:00Z", arrival: 28, throughput: 10 },
    ];
    const pts = buildArrivalThroughput(sprints, new Date("2026-12-06T00:00:00Z"));
    expect(pts.map((p) => p.id)).toEqual([1, 2, 3, 4, 5]);
    expect(pts[0]).toMatchObject({ arrivalRate: 2, throughputRate: 1, projected: false });
    // Vigente: Arrival pela duração planejada (14d), Throughput pelos dias até agora (5d)
    expect(pts[3]).toMatchObject({ arrivalRate: 2, throughputRate: 2, throughputDays: 5 });
    // Próxima: Arrival = planejados / 14d; Throughput = mediana(1; 2; 1,5) = 1,5
    expect(pts[4]).toMatchObject({ arrivalRate: 2, throughputRate: 1.5, projected: true, throughput: null });
  });

  it("próxima sem datas no Jira usa a duração mediana das concluídas", () => {
    const pts = buildArrivalThroughput([
      closed(1, "2026-10-06T00:00:00Z", "2026-10-20T00:00:00Z", 14, 14),
      { id: 2, name: "S2", state: "future", arrival: 7, throughput: null },
    ]);
    expect(pts[1]).toMatchObject({ arrivalDays: 14, arrivalRate: 0.5, estimatedDuration: true });
  });
});

describe("Arrival & Throughput no Kanban: meses no lugar de sprints (18/12/2026)", () => {
  const month = (id: number, start: string, end: string, arrival: number, throughput: number): ArrivalThroughputInput => ({
    id, name: String(id), state: "closed", startDate: start, endDate: end, arrival, throughput,
  });

  it("mês fechado: taxa pela duração do mês; mês vigente: as duas taxas pelos dias corridos até agora", () => {
    const now = new Date("2026-12-11T15:00:00.000Z"); // 10 dias e 12 h depois do início do mês (01/12 03:00Z)
    const points = buildArrivalThroughput(
      [
        month(202611, "2026-11-01T03:00:00.000Z", "2026-12-01T02:59:59.999Z", 60, 54),
        { id: 202612, name: "dez", state: "active", startDate: "2026-12-01T03:00:00.000Z", endDate: "2027-01-01T02:59:59.999Z", arrival: 21, throughput: 21, arrivalToDate: true },
      ],
      now
    );
    const [nov, dez] = points;
    expect(nov.arrivalDays).toBe(30);
    expect(nov.arrivalRate).toBe(2); // 60 / 30
    expect(dez.arrivalDays).toBe(dez.throughputDays); // até agora, não o mês inteiro
    expect(dez.arrivalDays).toBeCloseTo(10.5, 1);
    expect(dez.arrivalRate).toBe(2); // 21 / 10,5
    expect(dez.throughputRate).toBe(2);
  });

  it("sprint vigente continua com o Arrival pela duração planejada (o escopo da sprint inteira)", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    const [p] = buildArrivalThroughput([{ id: 1, name: "S", state: "active", startDate: "2026-12-01T12:00:00Z", endDate: "2026-12-15T12:00:00Z", arrival: 14, throughput: 7 }], now);
    expect(p.arrivalDays).toBe(14);
    expect(p.arrivalRate).toBe(1);
    expect(p.throughputDays).toBe(7);
    expect(p.throughputRate).toBe(1);
  });

  it("sem mês seguinte: não há projeção", () => {
    const points = buildArrivalThroughput([month(202610, "2026-10-01T03:00:00.000Z", "2026-11-01T02:59:59.999Z", 31, 31)]);
    expect(points.some((p) => p.projected)).toBe(false);
  });
});
