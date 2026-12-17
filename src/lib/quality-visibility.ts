/**
 * Visibilidade dos gráficos de Qualidade e de Cycle Time de correção (regra de 18/12/2026). Funções puras.
 *
 * Sem informação, o gráfico NÃO é apresentado (não ocupa espaço; o motor de layout reorganiza a tela):
 * - Qualidade: só aparece se houve pelo menos um defeito (bug ou sub-bug) concluído nos períodos da tela.
 * - Cycle Time de correção: só aparece se algum defeito tem Cycle Time medido (P85 calculável).
 */

/** Há pelo menos um defeito concluído nos períodos? */
export function hasQualityData(bugsQuality: { bugs: number; subBugs: number }[] | undefined | null): boolean {
  return !!bugsQuality?.some((b) => b.bugs + b.subBugs > 0);
}

/** Algum período tem Cycle Time de correção calculável? (mesma condição que o gráfico usa para se desenhar) */
export function hasBugCycleTimeData(bugCycleTimes: { all: { p85: number | null } }[] | undefined | null): boolean {
  return !!bugCycleTimes?.some((p) => p.all.p85 !== null);
}
