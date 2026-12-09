/**
 * Atuação de uma pessoa somando TODAS as squads (funções puras).
 *
 * Regras de negócio (Capacidade por integrante, 08/12/2026):
 * - Uma pessoa tem 100% no total. Ao alocar na Squad 2, só fica disponível o que sobra das outras squads:
 *   Squad 1 = 50% → disponível na Squad 2 = 50%.
 * - Período: soma a atuação da pessoa nas sprints das OUTRAS squads cujas datas se sobrepõem às da sprint em
 *   ajuste (sobreposição de pelo menos 1 dia). Sprint sem datas no Jira (próxima em planejamento) compara com a
 *   sprint das outras squads no mesmo estado (vigente com vigente, próxima com próxima).
 * - Limite rígido: o % não passa do disponível (tela e servidor).
 * - Integrante novo na squad entra com o disponível (não mais 100%); herança para a próxima sprint é limitada ao
 *   disponível. Configuração já gravada NÃO muda sozinha: quem já passa de 100% só é sinalizado.
 * - 0% = ausência só naquela squad (férias não são globais).
 */

import { ALLOCATION_STEP } from "./capacity";

const DAY_MS = 86_400_000;

export interface AllocationSprintWindow {
  state: "active" | "future" | "closed";
  startDate?: string;
  endDate?: string;
}

/** Atuação de uma pessoa numa sprint de outra squad. */
export interface ElsewhereAllocation {
  squadSlug: string;
  squadName: string;
  sprintName: string;
  allocationPct: number;
}

/** As duas sprints acontecem ao mesmo tempo? (mínimo de 1 dia em comum; sem datas, mesmo estado) */
export function sprintsOverlap(a: AllocationSprintWindow, b: AllocationSprintWindow): boolean {
  if (a.startDate && a.endDate && b.startDate && b.endDate) {
    const start = Math.max(new Date(a.startDate).getTime(), new Date(b.startDate).getTime());
    const end = Math.min(new Date(a.endDate).getTime(), new Date(b.endDate).getTime());
    return end - start >= DAY_MS;
  }
  return a.state === b.state;
}

/** Disponível = 100% − soma nas outras squads, para baixo no passo de 5 e nunca negativo. */
export function availablePct(elsewhere: ElsewhereAllocation[]): number {
  const used = elsewhere.reduce((s, e) => s + Math.max(0, e.allocationPct), 0);
  return Math.max(0, Math.floor((100 - used) / ALLOCATION_STEP) * ALLOCATION_STEP);
}

/** Texto curto de onde a pessoa já está ("50% na Squad Banking, 25% na Squad Riscos"). */
export function describeElsewhere(elsewhere: ElsewhereAllocation[]): string {
  return elsewhere
    .filter((e) => e.allocationPct > 0)
    .map((e) => `${e.allocationPct}% na ${e.squadName}`)
    .join(", ");
}

/**
 * Limita o % de cada integrante ao disponível dele (herança e padrão). Quem não está no mapa não é limitado.
 * Devolve os integrantes e quem foi ajustado.
 */
export function capToAvailable<T extends { accountId: string; allocationPct: number }>(
  members: T[],
  available: Map<string, number>
): { members: T[]; cappedIds: string[] } {
  const cappedIds: string[] = [];
  const out = members.map((m) => {
    const max = available.get(m.accountId);
    if (max === undefined || m.allocationPct <= max) return m;
    cappedIds.push(m.accountId);
    return { ...m, allocationPct: max };
  });
  return { members: out, cappedIds };
}
