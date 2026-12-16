import { StatusTransition } from "@/services/jira-changelog";
import { DEFAULT_RULES, efficiencyClassOf, type MetricRules } from "./metric-rules";

// Quais status são Ativos ou de Espera é configurável (regras das métricas, 16/12/2026), em dois perfis: Engenharia e
// Design. Padrão do Design: apenas In Progress é ativo; Design Review e Test são espera.

/**
 * Resultado de eficiência de fluxo para uma issue individual.
 */
export interface IssueFlowEfficiency {
  key: string;
  efficiency: number; // 0-100
  activeTimeMs: number;
  waitTimeMs: number;
}

/**
 * Resultado de eficiência de fluxo para um período.
 */
export interface FlowEfficiencyPeriodResult {
  efficiency: number; // Média do período (0-100)
  issues: IssueFlowEfficiency[];
}

/**
 * Resultado consolidado com identificação de gargalo.
 */
export interface FlowEfficiencyResult {
  periods: {
    periodLabel: string;
    efficiency: number;
  }[];
  bottleneck?: {
    title: string;
    description: string;
  };
}

/**
 * Calcula a eficiência de fluxo de uma issue individual.
 *
 * Eficiência = tempo_em_estados_ativos / (tempo_ativos + tempo_espera) × 100
 *
 * Estados ATIVOS (tempo produtivo): In Progress, Design Review, Test
 * Estados de ESPERA (tempo em fila): To Do, Code Review, Waiting for Test, Waiting for Delivery
 *
 * Percorre o changelog sequencialmente e soma o tempo gasto em cada categoria.
 */
export function calculateIssueFlowEfficiency(
  issueKey: string,
  transitions: StatusTransition[],
  isDesign: boolean = false,
  rules: MetricRules = DEFAULT_RULES
): IssueFlowEfficiency | null {
  if (transitions.length < 2) return null;

  const lists = isDesign ? rules.efficiency.design : rules.efficiency.engineering;

  let activeTimeMs = 0;
  let waitTimeMs = 0;

  // Percorrer transições sequencialmente
  for (let i = 0; i < transitions.length - 1; i++) {
    const current = transitions[i];
    const next = transitions[i + 1];

    const currentTime = new Date(current.timestamp).getTime();
    const nextTime = new Date(next.timestamp).getTime();
    const duration = nextTime - currentTime;

    if (duration <= 0) continue;

    const kind = efficiencyClassOf(current.toStatus, lists);
    if (kind === "active") activeTimeMs += duration;
    else if (kind === "wait") waitTimeMs += duration;
    // Estados fora das listas (Cancelado, Backlog, etc.) não somam em nenhum
  }

  // Última transição: a issue está concluída (a última seria → Concluído); não se soma tempo extra.

  const totalTime = activeTimeMs + waitTimeMs;
  if (totalTime === 0) return null;

  const efficiency = Math.round((activeTimeMs / totalTime) * 100);

  return {
    key: issueKey,
    efficiency,
    activeTimeMs,
    waitTimeMs,
  };
}

/**
 * Calcula a eficiência de fluxo média de um período.
 * Média das eficiências individuais de cada issue concluída.
 */
export function calculatePeriodFlowEfficiency(
  issuesWithChangelogs: { key: string; transitions: StatusTransition[]; issueType?: string }[],
  isDesignMode: boolean = false,
  rules: MetricRules = DEFAULT_RULES
): FlowEfficiencyPeriodResult {
  const results: IssueFlowEfficiency[] = [];

  for (const issue of issuesWithChangelogs) {
    const isDesign = isDesignMode || issue.issueType === "Design";
    const eff = calculateIssueFlowEfficiency(issue.key, issue.transitions, isDesign, rules);
    if (eff !== null) {
      results.push(eff);
    }
  }

  if (results.length === 0) {
    return { efficiency: 0, issues: [] };
  }

  // Média das eficiências individuais
  const avgEfficiency = Math.round(
    results.reduce((sum, r) => sum + r.efficiency, 0) / results.length
  );

  return {
    efficiency: avgEfficiency,
    issues: results,
  };
}

/**
 * Detecta gargalo de fluxo com base nas eficiências por período.
 * Retorna descrição se eficiência média < 50%.
 */
export function detectBottleneck(
  periodsEfficiency: number[]
): { title: string; description: string } | undefined {
  if (periodsEfficiency.length === 0) return undefined;

  const avg =
    periodsEfficiency.reduce((sum, e) => sum + e, 0) / periodsEfficiency.length;

  if (avg >= 50) return undefined;

  return {
    title: "GARGALO IDENTIFICADO",
    description: `Waiting for Test e Waiting for Delivery concentram a maior parte do tempo em fila. Eficiência média de ${Math.round(avg)}% indica que os cards passam mais tempo aguardando do que sendo trabalhados. Reduzir WIP e priorizar desbloqueio de filas.`,
  };
}
