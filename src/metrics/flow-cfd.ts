/**
 * CFD (Cumulative Flow Diagram) e Funil do Upstream (Computador de Bordo), funções puras. Regra de 10/12/2026.
 *
 * CFD:
 * - Faixas = status de Business Definition até Concluído, na ordem do quadro (todos os projetos têm o mesmo workflow).
 * - Um ponto por dia: status de cada card no FIM do dia (Brasília), reconstruído pelo changelog; hoje = agora.
 * - Cards: todos os do projeto (mesmo fora de sprint), sem Kaizen e Design, com o filtro de Tipos; cancelados fora.
 *   Backlog e Lista de Pendências não são faixa. Concluído acumula só o que foi concluído DENTRO do período.
 * - Resumo: taxa de chegada (entradas no fluxo/dia), vazão (concluídos/dia), WIP médio diário e tempo médio por
 *   status pela Lei de Little (WIP médio do status ÷ saída diária do próprio status). No sistema todo, o tempo médio
 *   usa a vazão (concluídos/dia).
 *
 * Funil (Business Definition → Refinamento de Negócio → Refinamento Técnico; saída = Selecionado para Desenvolvimento):
 * - Quantidade em cada etapa no fim do dia e a diferença em relação ao dia anterior.
 * - Movimento do dia (do fim do dia anterior ao fim do dia): quantos avançaram e quantos voltaram entre etapas,
 *   quantos entraram vindos do Backlog e quantos foram movidos para Selecionado para Desenvolvimento (por origem).
 */

const BRT_OFFSET_MS = 3 * 3_600_000;
const DAY_MS = 86_400_000;

export const CFD_COLUMNS = [
  "Business Definition",
  "Refinamento de Negócio",
  "Refinamento Técnico",
  "Selecionado para Desenvolvimento",
  "To Do",
  "In Progress",
  "Code Review",
  "Design Review",
  "Waiting for Test",
  "Test",
  "Waiting for Delivery",
  "Concluído",
] as const;
export type CfdColumn = (typeof CFD_COLUMNS)[number];

/** Etapas do funil e a saída (ponto em que o card fica pronto para o desenvolvimento) */
export const FUNNEL_STAGES: CfdColumn[] = ["Business Definition", "Refinamento de Negócio", "Refinamento Técnico"];
export const FUNNEL_EXIT: CfdColumn = "Selecionado para Desenvolvimento";

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const ALIASES: Record<string, CfdColumn> = {
  "business definition": "Business Definition",
  "refinamento de negocio": "Refinamento de Negócio",
  "refinamento de negocios": "Refinamento de Negócio",
  "refinamento tecnico": "Refinamento Técnico",
  "selected for development": "Selecionado para Desenvolvimento",
  "selecionado para desenvolvimento": "Selecionado para Desenvolvimento",
  "to do": "To Do",
  "a fazer": "To Do",
  pendente: "To Do",
  "in progress": "In Progress",
  "em progresso": "In Progress",
  "em desenvolvimento": "In Progress",
  "code review": "Code Review",
  "design review": "Design Review",
  "waiting for test": "Waiting for Test",
  test: "Test",
  "waiting for delivery": "Waiting for Delivery",
  concluido: "Concluído",
  done: "Concluído",
  closed: "Concluído",
};

/** Faixa do CFD de um status do Jira; null = fora (Backlog, Lista de Pendências, Cancelado...) */
export function cfdColumnOf(status: string | null | undefined): CfdColumn | null {
  if (!status) return null;
  return ALIASES[norm(status)] ?? null;
}

export interface FlowTransition {
  timestamp: string;
  fromStatus: string;
  toStatus: string;
}

export interface FlowCard {
  key: string;
  summary: string;
  issueType: string;
  created: string;
  currentStatus: string;
  /** Em ordem cronológica */
  transitions: FlowTransition[];
}

/** Status do card no instante `ms` (null = ainda não existia). */
export function statusAt(card: FlowCard, ms: number): string | null {
  if (new Date(card.created).getTime() > ms) return null;
  let status: string | null = null;
  for (const t of card.transitions) {
    if (new Date(t.timestamp).getTime() <= ms) status = t.toStatus;
    else break;
  }
  if (status !== null) return status;
  return card.transitions.length > 0 ? card.transitions[0].fromStatus : card.currentStatus;
}

/** Última conclusão do card até `ms` (null = não estava concluído). */
function doneAtBy(card: FlowCard, ms: number): number | null {
  let last: number | null = null;
  for (const t of card.transitions) {
    const ts = new Date(t.timestamp).getTime();
    if (ts > ms) break;
    if (cfdColumnOf(t.toStatus) === "Concluído") last = ts;
  }
  return last;
}

/** "AAAA-MM-DD" no fuso de Brasília */
export function brtYmd(ms: number): string {
  return new Date(ms - BRT_OFFSET_MS).toISOString().slice(0, 10);
}

/** Fim do dia (23:59:59.999 em Brasília) de "AAAA-MM-DD", em ms UTC */
export function endOfBrtDay(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  return Date.UTC(y, m - 1, d, 23, 59, 59, 999) + BRT_OFFSET_MS;
}

/** Dias "AAAA-MM-DD" de startYmd até o dia de `nowMs`, inclusive */
export function daysBetween(startYmd: string, nowMs: number): string[] {
  const out: string[] = [];
  const last = brtYmd(nowMs);
  let ms = endOfBrtDay(startYmd);
  for (let i = 0; i < 400; i++) {
    const ymd = brtYmd(ms);
    out.push(ymd);
    if (ymd >= last) break;
    ms += DAY_MS;
  }
  return out;
}

export interface CfdDay {
  date: string;
  counts: Record<CfdColumn, number>;
}

export interface CfdColumnStat {
  column: CfdColumn;
  /** Cards que entraram no status por dia (no período) */
  arrivalRate: number;
  /** Cards que saíram do status por dia (no período) */
  exitRate: number;
  /** WIP médio diário no status */
  avgWip: number;
  /** Tempo médio no status (dias), Lei de Little: WIP médio ÷ saída diária do status; null sem saída no período */
  avgDays: number | null;
  /** Quantidade no último dia */
  current: number;
}

export interface CfdResult {
  startDate: string;
  endDate: string;
  days: CfdDay[];
  summary: {
    days: number;
    /** Cards que entraram no fluxo (Business Definition em diante) no período */
    arrivals: number;
    arrivalRate: number;
    /** Concluídos no período */
    completed: number;
    throughputRate: number;
    /** WIP médio diário do sistema (sem Concluído) */
    avgWip: number;
    /** Tempo médio no sistema (dias), Lei de Little */
    avgDays: number | null;
    columns: CfdColumnStat[];
  };
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const zero = (): Record<CfdColumn, number> => Object.fromEntries(CFD_COLUMNS.map((c) => [c, 0])) as Record<CfdColumn, number>;

/** Primeira entrada do card no fluxo (Business Definition em diante); null = nunca entrou */
export function flowEntryMs(card: FlowCard): number | null {
  const createdMs = new Date(card.created).getTime();
  const initial = card.transitions.length > 0 ? card.transitions[0].fromStatus : card.currentStatus;
  if (cfdColumnOf(initial) !== null) return createdMs;
  for (const t of card.transitions) {
    if (cfdColumnOf(t.toStatus) !== null && cfdColumnOf(t.fromStatus) === null) return new Date(t.timestamp).getTime();
  }
  return null;
}

export function buildCfd(cards: FlowCard[], startYmd: string, nowMs: number = Date.now()): CfdResult {
  const startMs = endOfBrtDay(startYmd) - DAY_MS + 1; // 00:00 do primeiro dia (Brasília)
  const dates = daysBetween(startYmd, nowMs);
  const days: CfdDay[] = dates.map((date) => {
    const at = Math.min(endOfBrtDay(date), nowMs);
    const counts = zero();
    for (const card of cards) {
      const col = cfdColumnOf(statusAt(card, at));
      if (!col) continue;
      if (col === "Concluído") {
        // Concluído acumula só o que foi concluído DENTRO do período
        const done = doneAtBy(card, at);
        if (done === null || done < startMs) continue;
      }
      counts[col] += 1;
    }
    return { date, counts };
  });

  const n = Math.max(1, days.length);
  const arrivals = cards.filter((c) => {
    const e = flowEntryMs(c);
    return e !== null && e >= startMs && e <= nowMs;
  }).length;
  const completed = days.length > 0 ? days[days.length - 1].counts["Concluído"] : 0;
  const throughputRate = completed / n;
  // Entradas e saídas de cada status no período (transições entre faixas; criado direto num status = entrada)
  const ins = zero();
  const outs = zero();
  for (const card of cards) {
    const createdMs = new Date(card.created).getTime();
    const initial = cfdColumnOf(card.transitions.length > 0 ? card.transitions[0].fromStatus : card.currentStatus);
    if (initial && createdMs >= startMs && createdMs <= nowMs) ins[initial] += 1;
    for (const t of card.transitions) {
      const ts = new Date(t.timestamp).getTime();
      if (ts < startMs || ts > nowMs) continue;
      const from = cfdColumnOf(t.fromStatus);
      const to = cfdColumnOf(t.toStatus);
      if (from === to) continue;
      if (to) ins[to] += 1;
      if (from) outs[from] += 1;
    }
  }
  const wipColumns = CFD_COLUMNS.filter((c) => c !== "Concluído");
  const columns: CfdColumnStat[] = wipColumns.map((column) => {
    const avgWip = days.reduce((s, d) => s + d.counts[column], 0) / n;
    const exitRate = outs[column] / n;
    return {
      column,
      arrivalRate: round2(ins[column] / n),
      exitRate: round2(exitRate),
      avgWip: round2(avgWip),
      // Lei de Little por status: WIP médio do status ÷ saída diária do PRÓPRIO status (regra de 11/12/2026)
      avgDays: exitRate > 0 ? round2(avgWip / exitRate) : null,
      current: days.length > 0 ? days[days.length - 1].counts[column] : 0,
    };
  });
  const avgWip = columns.reduce((s, c) => s + c.avgWip, 0);
  return {
    startDate: dates[0] ?? startYmd,
    endDate: dates[dates.length - 1] ?? startYmd,
    days,
    summary: {
      days: days.length,
      arrivals,
      arrivalRate: round2(arrivals / n),
      completed,
      throughputRate: round2(throughputRate),
      avgWip: round2(avgWip),
      avgDays: throughputRate > 0 ? round2(avgWip / throughputRate) : null,
      columns,
    },
  };
}

// --- Funil ---

/** Posição no funil: 0..2 = etapas, 3 = Selecionado, 4 = depois (To Do em diante), null = fora (Backlog...) */
function funnelIndex(status: string | null): number | null {
  const col = cfdColumnOf(status);
  if (!col) return null;
  const i = FUNNEL_STAGES.indexOf(col);
  if (i >= 0) return i;
  return col === FUNNEL_EXIT ? 3 : 4;
}

export interface FunnelStageDay {
  stage: CfdColumn;
  count: number;
  /** Quantidade no fim do dia anterior */
  previous: number;
  /** Saldo do dia: count − previous (= entraram − saíram) */
  delta: number;
  /** Cards que entraram na etapa no dia (inclui os que entraram e saíram no mesmo dia) */
  entered: number;
  /** Cards que saíram da etapa no dia (para frente ou para trás) */
  left: number;
  cards: { key: string; summary: string }[];
}

export interface FunnelDay {
  date: string;
  stages: FunnelStageDay[];
  /** Entre etapa i e a seguinte (i = 0..2, a última é a passagem para Selecionado): avançaram / voltaram no dia */
  moves: { from: CfdColumn; to: CfdColumn; forward: number; back: number }[];
  /** Entraram no funil vindos do Backlog (ou de fora do fluxo) no dia */
  enteredFromBacklog: number;
  /** Movidos para Selecionado para Desenvolvimento no dia, por origem */
  toSelected: { total: number; byOrigin: Record<string, number> };
  /** Selecionado para Desenvolvimento no fim do dia */
  selected: { count: number; previous: number; delta: number; entered: number; left: number; cards: { key: string; summary: string }[] };
}

export function buildFunnelDay(cards: FlowCard[], date: string, nowMs: number = Date.now()): FunnelDay {
  const curEnd = Math.min(endOfBrtDay(date), nowMs);
  const prevEnd = endOfBrtDay(date) - DAY_MS;
  const at = (c: FlowCard, ms: number) => funnelIndex(statusAt(c, ms));

  const stageList = (idx: number, ms: number) => cards.filter((c) => at(c, ms) === idx);
  // Entradas e saídas de cada etapa (0..2) e de Selecionado (3) no dia
  const entered = [0, 0, 0, 0];
  const left = [0, 0, 0, 0];
  for (const c of cards) {
    // Criado no dia já numa etapa (sem transição no changelog): conta como entrada, para fechar ontem + entraram − saíram = hoje
    const createdMs = new Date(c.created).getTime();
    if (createdMs > prevEnd && createdMs <= curEnd) {
      const initial = funnelIndex(c.transitions.length > 0 ? c.transitions[0].fromStatus : c.currentStatus);
      if (initial !== null && initial <= 3) entered[initial] += 1;
    }
    for (const t of c.transitions) {
      const ts = new Date(t.timestamp).getTime();
      if (ts <= prevEnd || ts > curEnd) continue;
      const a = funnelIndex(t.fromStatus);
      const b = funnelIndex(t.toStatus);
      if (a === b) continue;
      if (b !== null && b <= 3) entered[b] += 1;
      if (a !== null && a <= 3) left[a] += 1;
    }
  }
  const stages: FunnelStageDay[] = FUNNEL_STAGES.map((stage, i) => {
    const cur = stageList(i, curEnd);
    const previous = stageList(i, prevEnd).length;
    return {
      stage,
      count: cur.length,
      previous,
      delta: cur.length - previous,
      entered: entered[i],
      left: left[i],
      cards: cur.map((c) => ({ key: c.key, summary: c.summary })),
    };
  });
  const selNow = stageList(3, curEnd);
  const selPrev = stageList(3, prevEnd);

  const moves = [0, 1, 2].map((i) => ({ from: FUNNEL_STAGES[i], to: i < 2 ? FUNNEL_STAGES[i + 1] : FUNNEL_EXIT, forward: 0, back: 0 }));
  let enteredFromBacklog = 0;
  const byOrigin: Record<string, number> = {};
  let toSelected = 0;
  for (const c of cards) {
    for (const t of c.transitions) {
      const ts = new Date(t.timestamp).getTime();
      if (ts <= prevEnd || ts > curEnd) continue;
      const a = funnelIndex(t.fromStatus);
      const b = funnelIndex(t.toStatus);
      if (b === null) continue;
      if (a === null && b <= 2) enteredFromBacklog += 1;
      if (b === 3 && a !== 3) {
        toSelected += 1;
        const origin = a === null ? "Backlog" : a <= 2 ? FUNNEL_STAGES[a] : "Fluxo (voltou)";
        byOrigin[origin] = (byOrigin[origin] ?? 0) + 1;
      }
      // Passagens pelas fronteiras entre etapas (i | i+1), para frente e para trás
      if (a === null) continue;
      for (let i = 0; i < 3; i++) {
        if (a <= i && b >= i + 1) moves[i].forward += 1;
        else if (a >= i + 1 && b <= i) moves[i].back += 1;
      }
    }
  }
  return {
    date,
    stages,
    moves,
    enteredFromBacklog,
    toSelected: { total: toSelected, byOrigin },
    selected: {
      count: selNow.length,
      previous: selPrev.length,
      delta: selNow.length - selPrev.length,
      entered: entered[3],
      left: left[3],
      cards: selNow.map((c) => ({ key: c.key, summary: c.summary })),
    },
  };
}
