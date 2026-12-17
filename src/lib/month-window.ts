/**
 * Janela mensal (fuso de Brasília) das métricas de fluxo em squads Kanban (regra de 18/12/2026). Funções puras.
 *
 * Cycle Time e Vazão não dependem de sprint: em squad Kanban, o Computador de Bordo usa o MÊS VIGENTE (do dia 1 até
 * agora), a mesma janela mensal que a Visão Geral do Kanban já usa, e compara com o mês anterior fechado.
 */

const BRT_OFFSET_MS = 3 * 3_600_000;
const MONTH_FULL = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

export interface MonthWindow {
  /** 00:00 do dia 1 (Brasília), em ms UTC */
  startMs: number;
  /** 23:59:59.999 do último dia (Brasília), em ms UTC */
  endMs: number;
  /** "Dezembro/26" (mesmo rótulo das janelas mensais da Visão Geral) */
  label: string;
  startIso: string;
  endIso: string;
}

/** Mês (Brasília) que contém o instante `ms` */
export function monthWindowBrt(ms: number): MonthWindow {
  const brt = new Date(ms - BRT_OFFSET_MS);
  const y = brt.getUTCFullYear();
  const m = brt.getUTCMonth();
  const startMs = Date.UTC(y, m, 1) + BRT_OFFSET_MS;
  const endMs = Date.UTC(y, m + 1, 1) + BRT_OFFSET_MS - 1;
  return {
    startMs,
    endMs,
    label: `${MONTH_FULL[m]}/${String(y).slice(2)}`,
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(endMs).toISOString(),
  };
}

/** Mês anterior ao que contém `ms` */
export function previousMonthWindowBrt(ms: number): MonthWindow {
  return monthWindowBrt(monthWindowBrt(ms).startMs - 1);
}
