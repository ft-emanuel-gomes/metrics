import { StatusTransition } from "@/services/jira-changelog";
import { CYCLE_TIME_START_STATUSES, CYCLE_TIME_END_STATUSES, PRE_FLOW_STATUSES } from "@/config/status-mapping";
import { calculateP85 } from "./percentile";
import { calendarDaysBetween } from "@/lib/utils";

/**
 * Resultado do Cycle Time para uma issue individual.
 */
export interface IssueCycleTime {
  key: string;
  days: number;
  startDate: string; // ISO 8601
  endDate: string; // ISO 8601
}

/**
 * Resultado do Cycle Time P85 para um período.
 */
export interface CycleTimePeriodResult {
  p85: number | null; // null se não houver amostra
  issueCount: number;
  issues: IssueCycleTime[];
}

/**
 * Calcula o Cycle Time de uma issue individual a partir do changelog.
 *
 * Regras:
 * - Ponto de partida: PRIMEIRA transição PARA "To Do" / "Pendente" / "A Fazer"; se o card volta para antes do
 *   fluxo (Backlog, Refinamento, Selected for Development...), recomeça na próxima entrada em To Do (igual ao WIP Aging)
 * - Ponto de chegada: ÚLTIMA transição PARA "Concluído" / "Done"
 * - Unidade: dias corridos (calendário)
 * - Mínimo de 1 dia: card concluído em horas (mesmo dia, 1, 2 ou 3 horas) conta como 1 dia, nunca 0
 * - Retorna null se não encontrar transições válidas
 */
export function calculateIssueCycleTime(
  issueKey: string,
  transitions: StatusTransition[]
): IssueCycleTime | null {
  if (transitions.length === 0) return null;

  // Encontrar ÚLTIMA transição para status de conclusão (Concluído, Done)
  let endIdx = -1;
  for (let i = transitions.length - 1; i >= 0; i--) {
    if (CYCLE_TIME_END_STATUSES.has(transitions[i].toStatus)) {
      endIdx = i;
      break; // Última ocorrência (iterando de trás para frente)
    }
  }
  const endDate = endIdx >= 0 ? transitions[endIdx].timestamp : null;

  // Início = entrada em To Do / Pendente / A Fazer, com a MESMA regra do WIP Aging (findFlowStart): se o card volta
  // para antes do fluxo (PRE_FLOW_STATUSES: Backlog, Refinamento, Selected for Development...), a contagem zera e
  // recomeça na próxima entrada em To Do. Sem volta, vale a PRIMEIRA entrada. Só conta o que veio antes da conclusão.
  let startDate: string | null = null;
  for (let i = 0; i < endIdx; i++) {
    const t = transitions[i];
    if (PRE_FLOW_STATUSES.has(t.toStatus)) startDate = null;
    else if (startDate === null && CYCLE_TIME_START_STATUSES.has(t.toStatus)) startDate = t.timestamp;
  }

  // Se não encontrou ambos os pontos, não é possível calcular
  if (!startDate || !endDate) return null;

  // Calcular dias corridos
  const start = new Date(startDate);
  const end = new Date(endDate);
  const days = calendarDaysBetween(start, end);

  return {
    key: issueKey,
    // Regra de negócio: mínimo de 1 dia (concluído em horas = 1 dia), o que também evita CT negativo
    days: Math.max(1, days),
    startDate,
    endDate,
  };
}

/**
 * Calcula o P85 do Cycle Time para um conjunto de issues com seus changelogs.
 *
 * Regras:
 * - Inclui no cálculo os cards concluídos em horas (contam como 1 dia)
 * - Exclui issues sem transições válidas (retorno null de calculateIssueCycleTime)
 * - P85 calculado com PERCENTILE.INC + CEILING
 */
export function calculateCycleTimeP85(
  issuesWithChangelogs: { key: string; transitions: StatusTransition[] }[]
): CycleTimePeriodResult {
  const validIssues: IssueCycleTime[] = [];

  for (const issue of issuesWithChangelogs) {
    const ct = calculateIssueCycleTime(issue.key, issue.transitions);
    if (ct !== null) {
      validIssues.push(ct);
    }
  }

  if (validIssues.length === 0) {
    return { p85: null, issueCount: 0, issues: [] };
  }

  const days = validIssues.map((i) => i.days);
  const p85 = calculateP85(days);

  return {
    p85,
    issueCount: validIssues.length,
    issues: validIssues,
  };
}

/**
 * Identifica outliers que impactam significativamente o P85.
 * Retorna texto explicativo para stakeholders.
 */
export function generateCycleTimeNote(
  issues: IssueCycleTime[],
  p85: number
): string | undefined {
  if (issues.length < 3) return undefined;

  // Encontrar issues com CT > 2× a mediana
  const sorted = [...issues].sort((a, b) => a.days - b.days);
  const medianIdx = Math.floor(sorted.length / 2);
  const median = sorted[medianIdx].days;

  const outliers = issues.filter((i) => i.days > median * 2 && i.days > 30);

  if (outliers.length === 0) return undefined;

  const topOutliers = outliers
    .sort((a, b) => b.days - a.days)
    .slice(0, 3);

  const outlierText = topOutliers
    .map((o) => `${o.key}: ${o.days}d`)
    .join(", ");

  // Calcular P85 hipotético sem outliers
  const withoutOutliers = issues
    .filter((i) => !topOutliers.find((o) => o.key === i.key))
    .map((i) => i.days);

  const hypotheticalP85 = calculateP85(withoutOutliers);

  if (hypotheticalP85 && hypotheticalP85 < p85 * 0.7) {
    return `Cards legados com aging elevado (${outlierText}) impactam significativamente o P85. Sem esses outliers, P85 cairia para ~${hypotheticalP85}d.`;
  }

  return undefined;
}
