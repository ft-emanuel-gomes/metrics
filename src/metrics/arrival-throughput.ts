/**
 * Arrival & Throughput rate por sprint (Computador de Bordo): 3 últimas concluídas, vigente e próxima.
 *
 * Regras de negócio:
 * - Arrival = cards que ENTRARAM na sprint: comprometidos no início + adicionados durante (mesma base do Burndown
 *   em cards, com o filtro de Tipos). Próxima sprint: os cards que já estão nela.
 * - Throughput = cards concluídos na sprint, MESMA regra da Vazão (concluídas: Vazão da Visão Geral; vigente:
 *   Vazão do Computador de Bordo até agora).
 * - Taxa = itens por DIA CORRIDO (como o Burndown: do início ao fim da sprint, fracionário).
 *   Concluída: duração da sprint (início → encerramento). Vigente: Arrival pela duração planejada (o escopo da
 *   sprint inteira) e Throughput pelos dias corridos até agora (ritmo real). Mínimo de 1 dia.
 * - Próxima sprint: Throughput PROJETADO = mediana das taxas de Throughput das 3 últimas concluídas (a mediana é o
 *   ritmo típico; o P85 com 3 sprints é quase o máximo e, no Throughput, seria o cenário otimista).
 */

const DAY_MS = 86_400_000;

export interface ArrivalThroughputInput {
  id: number;
  name: string;
  state: "closed" | "active" | "future";
  startDate?: string;
  /** Fim (concluída: encerramento; vigente/próxima: fim planejado) */
  endDate?: string;
  /** Cards que entraram na sprint (comprometidos + adicionados; próxima: já planejados) */
  arrival: number;
  /** Cards concluídos (regra da Vazão); null na próxima */
  throughput: number | null;
  /**
   * Janela mensal do Kanban ainda aberta (mês vigente): o Arrival é o que entrou até agora, então a taxa usa os dias
   * corridos até agora (e não a duração inteira do mês, como o escopo planejado de uma sprint).
   */
  arrivalToDate?: boolean;
}

export interface ArrivalThroughputPoint {
  id: number;
  name: string;
  state: "closed" | "active" | "future";
  arrival: number;
  throughput: number | null;
  /** Dias corridos usados no Arrival */
  arrivalDays: number;
  /** Dias corridos usados no Throughput (vigente: até agora) */
  throughputDays: number;
  arrivalRate: number;
  throughputRate: number | null;
  /** Throughput da próxima sprint é projeção (mediana das 3 últimas concluídas) */
  projected: boolean;
  /** Próxima sprint sem datas no Jira: a duração veio da mediana das concluídas */
  estimatedDuration?: boolean;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Dias corridos entre duas datas (fracionário), mínimo de 1. */
export function calendarDaysSpan(startIso: string, endIso: string | number): number {
  const end = typeof endIso === "number" ? endIso : new Date(endIso).getTime();
  return Math.max((end - new Date(startIso).getTime()) / DAY_MS, 1);
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Monta as taxas na ordem: concluídas (mais antiga primeiro), vigente, próxima. */
export function buildArrivalThroughput(sprints: ArrivalThroughputInput[], now: Date = new Date()): ArrivalThroughputPoint[] {
  const order = { closed: 0, active: 1, future: 2 } as const;
  const sorted = [...sprints].sort((a, b) => order[a.state] - order[b.state] || (a.startDate ?? "").localeCompare(b.startDate ?? ""));

  const closedPoints: ArrivalThroughputPoint[] = [];
  const out: ArrivalThroughputPoint[] = [];
  for (const s of sorted) {
    if (s.state === "future") continue;
    if (!s.startDate || !s.endDate) continue;
    const plannedDays = calendarDaysSpan(s.startDate, s.endDate);
    const throughputDays = s.state === "active" ? calendarDaysSpan(s.startDate, Math.min(now.getTime(), new Date(s.endDate).getTime())) : plannedDays;
    const arrivalDays = s.state === "active" && s.arrivalToDate ? throughputDays : plannedDays;
    const p: ArrivalThroughputPoint = {
      id: s.id,
      name: s.name,
      state: s.state,
      arrival: s.arrival,
      throughput: s.throughput,
      arrivalDays: round2(arrivalDays),
      throughputDays: round2(throughputDays),
      arrivalRate: round2(s.arrival / arrivalDays),
      throughputRate: s.throughput === null ? null : round2(s.throughput / throughputDays),
      projected: false,
    };
    if (s.state === "closed") closedPoints.push(p);
    out.push(p);
  }

  const next = sorted.find((s) => s.state === "future");
  if (next) {
    const durations = closedPoints.map((p) => p.arrivalDays);
    const hasDates = !!next.startDate && !!next.endDate;
    const days = hasDates ? calendarDaysSpan(next.startDate!, next.endDate!) : median(durations) ?? 14;
    const projection = median(closedPoints.map((p) => p.throughputRate).filter((v): v is number => v !== null));
    out.push({
      id: next.id,
      name: next.name,
      state: "future",
      arrival: next.arrival,
      throughput: null,
      arrivalDays: round2(days),
      throughputDays: round2(days),
      arrivalRate: round2(next.arrival / days),
      throughputRate: projection === null ? null : round2(projection),
      projected: projection !== null,
      ...(hasDates ? {} : { estimatedDuration: true }),
    });
  }
  return out;
}
