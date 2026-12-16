import { fetchActiveSprint } from "./jira-sprints";
import { listSquads } from "./squad-registry";

/**
 * Início das sprints vigentes de todas as squads de sprint. Uma nova vigência (horas por dia, regras das métricas)
 * não pode ser anterior a elas: nenhuma sprint em andamento muda no meio.
 */
export async function activeSprintStarts(): Promise<string[]> {
  const squads = (await listSquads()).filter((s) => s.methodology === "sprint");
  const actives = await Promise.all(squads.map((s) => fetchActiveSprint(s.boardId).catch(() => null)));
  return actives.filter((a): a is NonNullable<typeof a> => !!a).map((a) => a.startDate);
}
