/** Palavras do período nos textos dos gráficos: squad de sprint fala em sprint, squad Kanban fala em mês. */
export function periodWords(kanban: boolean | undefined) {
  return kanban
    ? { per: "mês", previousAvg: "vs média dos meses anteriores" }
    : { per: "sprint", previousAvg: "vs média das sprints anteriores" };
}