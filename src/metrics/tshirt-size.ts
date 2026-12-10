/**
 * Tamanho de camiseta (T-Shirt Size) das histórias, a partir das horas estimadas (regra de negócio, 02/12/2026).
 *
 * Racional de 8h por dia, faixas FIXAS em horas (não mudam com as horas por dia da capacidade):
 * - P: até 32h (até 4 dias)
 * - M: até 56h (5 a 7 dias)
 * - G: até 80h (8 a 10 dias)
 * - GG: acima de 80h (11 a 15 dias, até 120h). Acima de 120h (mais de 15 dias) continua GG, com o selo
 *   "acima de 15 dias" (provável estimativa errada ou épico disfarçado). Ideal quebrar antes de entrar na sprint.
 * - Sem estimativa: card com 0h (nem o card nem as subtasks estimados), contado à parte.
 *
 * Horas do card = regra da Ocupação: o MAIOR entre a estimativa do card (descontadas as subtasks canceladas/
 * rejeitadas) e a soma das subtasks ativas. O tamanho é da HISTÓRIA inteira: na sprint vigente usa as horas totais
 * do card, não só o que sobrou para esta sprint. Só cards recebem tamanho; subtasks somam no card pai.
 */

import { calculateP85 } from "./percentile";

export type TShirtSize = "P" | "M" | "G" | "GG";
export const TSHIRT_SIZES: TShirtSize[] = ["P", "M", "G", "GG"];

/** Limite superior (inclusive) de cada faixa, em horas */
export const TSHIRT_MAX_HOURS = { P: 32, M: 56, G: 80 } as const;
/** Acima disso o GG ganha o selo "acima de 15 dias" */
export const TSHIRT_GG_MAX_HOURS = 120;
/** Mesmo teto da Ocupação: estimativa acima de 12 semanas é descartada (outlier) */
const MAX_ESTIMATE_HOURS = 12 * 5 * 8;
const CANCELED_PARENT_STATUSES = new Set(["Cancelado", "CANCELADO", "Rejeitado"]);

/** Tamanho pelas horas; null = sem estimativa (0h). */
export function sizeOfHours(hours: number): TShirtSize | null {
  if (!Number.isFinite(hours) || hours <= 0) return null;
  if (hours <= TSHIRT_MAX_HOURS.P) return "P";
  if (hours <= TSHIRT_MAX_HOURS.M) return "M";
  if (hours <= TSHIRT_MAX_HOURS.G) return "G";
  return "GG";
}

export interface SizedCard {
  key: string;
  issueType?: string;
  summary?: string;
  hours: number;
  /** null = sem estimativa */
  size: TShirtSize | null;
  /** GG acima de 120h (mais de 15 dias) */
  overMax?: boolean;
}

export interface TShirtCounts {
  P: number;
  M: number;
  G: number;
  GG: number;
  /** Cards sem estimativa */
  none: number;
  /** GG acima de 120h */
  overMax: number;
}

export interface SizeInputCard {
  key: string;
  /** Original Estimate do card, em segundos */
  originalEstimateSeconds: number;
  issueType?: string;
  summary?: string;
}

export interface SizeInputSub {
  parentKey?: string | null;
  originalEstimateSeconds: number;
  /** Status do card pai (subtask de card cancelado/rejeitado não conta) */
  parentStatus?: string;
}

const validHours = (seconds: number): number => {
  const h = (Number(seconds) || 0) / 3600;
  return h > 0 && h <= MAX_ESTIMATE_HOURS ? h : 0;
};

/**
 * Horas e tamanho de cada card (regra da Ocupação, por card).
 * `subs` = subtasks ativas (não canceladas) com o card pai; `canceledSubs` = canceladas/rejeitadas (descontadas).
 */
export function sizeCards(cards: SizeInputCard[], subs: SizeInputSub[], canceledSubs: SizeInputSub[] = []): SizedCard[] {
  const active = new Map<string, number>();
  for (const s of subs) {
    if (!s.parentKey || (s.parentStatus && CANCELED_PARENT_STATUSES.has(s.parentStatus))) continue;
    active.set(s.parentKey, (active.get(s.parentKey) ?? 0) + validHours(s.originalEstimateSeconds));
  }
  const canceled = new Map<string, number>();
  for (const s of canceledSubs) {
    if (!s.parentKey) continue;
    canceled.set(s.parentKey, (canceled.get(s.parentKey) ?? 0) + validHours(s.originalEstimateSeconds));
  }
  return cards.map((c) => {
    const own = Math.max(0, validHours(c.originalEstimateSeconds) - (canceled.get(c.key) ?? 0));
    const hours = Math.round(Math.max(own, active.get(c.key) ?? 0) * 10) / 10;
    const size = sizeOfHours(hours);
    return {
      key: c.key,
      ...(c.issueType ? { issueType: c.issueType } : {}),
      ...(c.summary ? { summary: c.summary } : {}),
      hours,
      size,
      ...(size === "GG" && hours > TSHIRT_GG_MAX_HOURS ? { overMax: true } : {}),
    };
  });
}

export function countSizes(cards: SizedCard[]): TShirtCounts {
  const out: TShirtCounts = { P: 0, M: 0, G: 0, GG: 0, none: 0, overMax: 0 };
  for (const c of cards) {
    if (c.size === null) out.none++;
    else out[c.size]++;
    if (c.overMax) out.overMax++;
  }
  return out;
}

export type SizeReading = "dentro" | "atencao" | "acima" | "quebrar";

export interface SizeComparisonRow {
  size: TShirtSize;
  /** Mediana das últimas sprints concluídas (o que a squad costuma entregar) */
  median: number;
  /** P85 das últimas sprints concluídas (o limite do que a squad já entregou) */
  p85: number;
  /** Cards desse tamanho no compromisso (backlog da próxima sprint) */
  next: number;
  reading: SizeReading;
}

/**
 * Histórico × compromisso (Backlog estimado), por tamanho, em 3 faixas (regra de 07/12/2026):
 * - GG no compromisso = "Quebrar antes", independente do histórico (ideal quebrar antes de entrar na sprint);
 * - P, M e G: até a MEDIANA = "Dentro do histórico"; entre a mediana e o P85 = "Atenção" (no limite do que a squad já
 *   entregou); acima do P85 = "Acima do histórico".
 * Sinaliza antes de o time se comprometer com algo muito fora do que costuma entregar.
 */
export function compareWithHistory(history: { median: Record<TShirtSize, number>; p85: Record<TShirtSize, number> }, next: TShirtCounts): SizeComparisonRow[] {
  return TSHIRT_SIZES.map((size) => {
    const n = next[size];
    const reading: SizeReading =
      size === "GG" ? (n > 0 ? "quebrar" : "dentro") : n <= history.median[size] ? "dentro" : n <= history.p85[size] ? "atencao" : "acima";
    return { size, median: history.median[size], p85: history.p85[size], next: n, reading };
  });
}

/**
 * Sprint vigente no histórico (regra de 10/12/2026): a vigente entra na mediana e no P85 junto com as 3 últimas
 * concluídas, com o que já foi concluído nela, mas SÓ depois de 50% dos dias corridos da sprint (antes disso, a
 * vazão ainda não reflete o ritmo da squad e puxaria a mediana para baixo).
 */
export const CURRENT_SPRINT_MIN_ELAPSED = 0.5;

/** Fração dos dias corridos da sprint já passados (0 a 1). Sem datas válidas: 0. */
export function sprintElapsed(startDate: string | undefined, endDate: string | undefined, now: Date = new Date()): number {
  if (!startDate || !endDate) return 0;
  const s = new Date(startDate).getTime();
  const e = new Date(endDate).getTime();
  if (!(e > s)) return 0;
  return Math.min(1, Math.max(0, (now.getTime() - s) / (e - s)));
}

/** P85 por sprint de cada tamanho (PERCENTILE.INC + CEILING, mesma regra do P85 do Cycle Time). */
export function p85Sizes(perSprint: TShirtCounts[]): Record<TShirtSize, number> {
  const p = (s: TShirtSize) => (perSprint.length === 0 ? 0 : calculateP85(perSprint.map((c) => c[s])) ?? 0);
  return { P: p("P"), M: p("M"), G: p("G"), GG: p("GG") };
}
/**
 * Mediana por sprint de cada tamanho (regra de negócio: mediana, não média, para uma sprint fora da curva não
 * puxar o histórico). Com 3 sprints = o valor do meio; com quantidade par = média dos dois do meio, arredondada.
 */
export function medianSizes(perSprint: TShirtCounts[]): Record<TShirtSize, number> {
  const med = (s: TShirtSize) => {
    const v = perSprint.map((c) => c[s]).sort((a, b) => a - b);
    if (v.length === 0) return 0;
    const mid = Math.floor(v.length / 2);
    return v.length % 2 ? v[mid] : Math.round((v[mid - 1] + v[mid]) / 2);
  };
  return { P: med("P"), M: med("M"), G: med("G"), GG: med("GG") };
}
