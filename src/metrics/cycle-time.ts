import { StatusTransition } from "@/services/jira-changelog";
import { CYCLE_TIME_START_STATUSES, CYCLE_TIME_END_STATUSES, isPreFlowStatus } from "@/config/status-mapping";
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

/** Status fora do fluxo de trabalho que não são "antes do fluxo": conclusão e cancelamento. */
const NOT_FLOW_STATUSES = new Set(["Cancelado", "CANCELADO", "Rejeitado"]);
/** Status do fluxo: tudo o que não é antes do fluxo, conclusão ou cancelamento (To Do, In Progress, Code Review, Test...). */
const isFlowStatus = (s: string) => !isPreFlowStatus(s) && !CYCLE_TIME_END_STATUSES.has(s) && !NOT_FLOW_STATUSES.has(s);

/**
 * Calcula o Cycle Time de uma issue individual a partir do changelog.
 *
 * Regras:
 * - Ponto de partida: PRIMEIRA entrada no fluxo (To Do / Pendente / A Fazer ou, se o card pulou o To Do, o primeiro
 *   status do fluxo em que entrou: In Progress, Code Review, Test...). Se o card volta para antes do fluxo
 *   (Backlog, Refinamento, Selected for Development...), recomeça na próxima entrada no fluxo (igual ao WIP Aging).
 * - Card que nasceu no fluxo (criado já em To Do) ou que nunca passou pelo fluxo (ex.: Backlog → Concluído):
 *   o início é a DATA DE CRIAÇÃO (regra de 07/12/2026: todos os itens concluídos entram no Cycle Time).
 * - Ponto de chegada: ÚLTIMA transição PARA "Concluído" / "Done"
 * - Unidade: dias corridos (calendário)
 * - Mínimo de 1 dia: card concluído em horas (mesmo dia, 1, 2 ou 3 horas) conta como 1 dia, nunca 0
 * - Retorna null só sem transição para Concluído
 */
export function calculateIssueCycleTime(
  issueKey: string,
  transitions: StatusTransition[],
  /** Data de criação da issue (início quando o card nasceu no fluxo ou nunca passou por ele) */
  created?: string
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
  if (endIdx < 0) return null;
  const endDate = transitions[endIdx].timestamp;

  // Início = entrada no fluxo, com a MESMA regra do WIP Aging (findFlowStart): voltar para antes do fluxo zera e a
  // contagem recomeça na próxima entrada. Card criado já no fluxo começa na criação. Só conta o que veio antes da conclusão.
  const bornInFlow = isFlowStatus(transitions[0].fromStatus);
  let startDate: string | null = bornInFlow ? created ?? null : null;
  for (let i = 0; i < endIdx; i++) {
    const t = transitions[i];
    if (isPreFlowStatus(t.toStatus)) startDate = null;
    else if (startDate === null && (CYCLE_TIME_START_STATUSES.has(t.toStatus) || isFlowStatus(t.toStatus))) {
      startDate = t.timestamp;
    }
  }
  // Nunca passou pelo fluxo (ex.: Backlog → Concluído) ou nasceu nele sem data de criação: usa a criação; sem ela,
  // a primeira transição (o card entra na conta, com o mínimo de 1 dia)
  if (!startDate) startDate = created ?? transitions[0].timestamp;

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
 * - TODOS os itens concluídos entram (inclusive os que não passaram por To Do; ver calculateIssueCycleTime)
 * - Cards concluídos em horas contam como 1 dia
 * - P85 calculado com PERCENTILE.INC + CEILING
 */
export function calculateCycleTimeP85(
  issuesWithChangelogs: { key: string; transitions: StatusTransition[]; created?: string }[]
): CycleTimePeriodResult {
  const validIssues: IssueCycleTime[] = [];

  for (const issue of issuesWithChangelogs) {
    const ct = calculateIssueCycleTime(issue.key, issue.transitions, issue.created);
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
