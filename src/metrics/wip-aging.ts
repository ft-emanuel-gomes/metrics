import { StatusTransition } from "@/services/jira-changelog";
import { calendarDaysBetween } from "@/lib/utils";
import { isTodoStatus } from "@/config/status-mapping";
import { DEFAULT_RULES, isBeforeStart, isCommitted, isDownstreamWaiting, isUpstreamCounted, type MetricRules } from "./metric-rules";
import type { KpiItem } from "@/adapters/types";

/**
 * Meta do WIP Aging: nenhum item em andamento pode passar de 10 dias corridos.
 * Regra de negócio: se o item mais antigo tiver MAIS de 10 dias, o indicador não fica verde.
 */
export const WIP_AGING_LIMIT_DAYS = 10;

/** Card em To Do há MAIS que isso (dias corridos) ganha o círculo amarelo de atenção (regra de 09/12/2026). */
export const TODO_ATTENTION_DAYS = 5;

/** Rótulo único do KPI de WIP Aging (usado como chave do tooltip no dashboard). */
export const WIP_AGING_KPI_LABEL = "WIP Aging";

export interface WipAgingSummary {
  /** Idade (dias corridos) do item em andamento mais antigo. 0 se não houver WIP. */
  oldestDays: number;
  /** Quantidade de itens em andamento com idade acima da meta. */
  overLimitCount: number;
  totalWip: number;
}

/**
 * Resume o WIP Aging em dias (sem percentuais): idade do item mais antigo e
 * quantos itens estão acima de WIP_AGING_LIMIT_DAYS.
 */
export function summarizeWipAging(
  wip: { totalWip: number; issues?: { agingDays: number }[] } | undefined
): WipAgingSummary {
  const ages = (wip?.issues ?? []).map((i) => i.agingDays);
  return {
    oldestDays: ages.length > 0 ? Math.max(...ages) : 0,
    overLimitCount: ages.filter((d) => d > WIP_AGING_LIMIT_DAYS).length,
    totalWip: wip?.totalWip ?? ages.length,
  };
}

/**
 * KPI de WIP Aging em dias. Valor = idade do item mais antigo; delta = itens acima da meta.
 * Status: "good" somente se o item mais antigo tiver até WIP_AGING_LIMIT_DAYS.
 */
export function buildWipAgingKpi(
  wip: { totalWip: number; issues?: { agingDays: number }[] } | undefined
): KpiItem {
  const s = summarizeWipAging(wip);
  const ok = s.oldestDays <= WIP_AGING_LIMIT_DAYS;
  return {
    label: WIP_AGING_KPI_LABEL,
    value: `${s.oldestDays}d`,
    numericValue: s.oldestDays,
    status: ok ? "good" : "danger",
    delta: `${s.overLimitCount}/${s.totalWip} itens > ${WIP_AGING_LIMIT_DAYS}d`,
    deltaDirection: ok ? "flat" : "up",
    previousValue: `Total WIP: ${s.totalWip}`,
  };
}

/**
 * Bucket de aging para WIP.
 */
export interface AgingBucket {
  label: string;
  minDays: number;
  maxDays: number | null; // null = sem limite superior
  count: number;
  percentage: number;
  color: string; // Tailwind color class
}

/**
 * Issue individual com seu aging.
 */
export interface WipIssueAging {
  key: string;
  summary: string;
  status: string;
  /** Idade no fluxo como um todo (dias corridos desde a entrada no fluxo). */
  agingDays: number;
  /** Quando o card entrou no fluxo (início da contagem do aging). */
  flowStartDate: string;
  /** Dias na coluna atual (informativo; NÃO é o aging). */
  daysInCurrentStatus: number;
  lastTransitionDate: string;
  /**
   * Bloqueado = impedimento marcado no Jira (Flagged), a mesma regra do Resumo executivo.
   * Links "bloqueia"/"é bloqueado por" não contam. No gráfico, a bolinha é circulada em vermelho.
   */
  blocked: boolean;
  /** Dias corridos com o impedimento ativo (desde a última vez que a bandeira foi colocada). Só quando bloqueado e com histórico. */
  blockedDays?: number;
  /** Status de espera (To Do / Backlog): agingDays = 0 (não conta tempo de fluxo); dias parado em daysInCurrentStatus */
  waiting?: boolean;
  /** Atenção: em To Do há mais de TODO_ATTENTION_DAYS dias (círculo amarelo no gráfico) */
  attention?: boolean;
}

/**
 * Resultado completo de WIP Aging (Kanban only).
 */
export interface WipAgingResult {
  /** Só cards do fluxo (sem os de espera) */
  totalWip: number;
  buckets: AgingBucket[];
  /** Cards do fluxo: idade = dias no fluxo (base do P85, KPI e insights) */
  issues: WipIssueAging[];
  /**
   * Cards em status de ESPERA (To Do no WIP Aging; Backlog no WIP Upstream), regra de 09/12/2026: aparecem no gráfico
   * como os demais, para dar visibilidade do gargalo, mas com 0 dias no fluxo (ficam na base do gráfico).
   */
  waiting?: WipIssueAging[];
}

/**
 * Definição dos buckets de aging.
 * maxDays é EXCLUSIVO e igual ao minDays do bucket seguinte, para que as faixas sejam
 * contíguas: 0–6 | 7–14 | 15–30 | 31+. (Antes, 14 e 30 dias não caíam em nenhuma faixa.)
 */
const AGING_BUCKETS_DEF = [
  { label: "< 7d", minDays: 0, maxDays: 7, color: "bg-emerald-500" },
  { label: "7-14d", minDays: 7, maxDays: 15, color: "bg-amber-400" },
  { label: "15-30d", minDays: 15, maxDays: 31, color: "bg-orange-500" },
  { label: "> 30d", minDays: 31, maxDays: null, color: "bg-red-500" },
];

/**
 * Data em que o card entrou no fluxo (início da contagem do aging).
 * Regra de negócio: o aging considera o card no fluxo COMO UM TODO, não só a coluna atual.
 * Ex.: 5 dias em To Do + 10 dias em Progresso = 15 dias de WIP.
 *
 * - Início = PONTO DE COMPROMISSO (regra de 09/12/2026): entrada em Em Progresso ou em qualquer status depois dele
 *   (Code Review, Test...). Tempo em To Do NÃO conta como dias no fluxo; cards em To Do não entram no WIP Aging.
 * - Volta para To Do ou para antes do fluxo (Selected for Development, Refinamento, Backlog... ver PRE_FLOW_STATUSES):
 *   a contagem ZERA e recomeça na próxima entrada em Em Progresso. Sem volta, vale a PRIMEIRA entrada (igual ao Cycle Time).
 * - Cards que nasceram já em Em Progresso (ou depois): o início é a data de criação.
 * - Sem transições e sem data de criação: retorna null (o chamador usa a última transição como fallback).
 */
export function findFlowStart(transitions: StatusTransition[], created?: string, rules: MetricRules = DEFAULT_RULES): string | null {
  // O status de início é configurável (regras das métricas, 16/12/2026); padrão: Em Progresso
  const startStatus = rules.wipAging.downstreamStartStatus;
  const bornCommitted = transitions.length > 0 && isCommitted(transitions[0].fromStatus, startStatus);
  let start: string | null = bornCommitted && created ? created : null;
  let enteredFlow = start !== null;
  for (const t of transitions) {
    if (isBeforeStart(t.toStatus, startStatus)) {
      start = null; // voltou para antes do status de início: a próxima entrada nele (ou depois) recomeça a contagem
    } else if (start === null && isCommitted(t.toStatus, startStatus)) {
      start = t.timestamp;
      enteredFlow = true;
    }
  }
  if (start) return start;
  // Nunca passou por um status de início (ou dado incompleto): usa a criação, como antes
  if (!enteredFlow && created) return created;
  return null;
}

/**
 * Início da contagem do WIP Upstream: a ÚLTIMA entrada no Upstream (Business Definition a Selecionado para
 * Desenvolvimento; regra de 09/12/2026, o Backlog não conta).
 * Regra de negócio: andar dentro do Upstream (Business Definition → Refinamento → Selecionado) NÃO zera;
 * entrar vindo do Backlog conta da entrada; sair para o fluxo (To Do, In Progress...) ou voltar ao Backlog e entrar
 * de novo recomeça a contagem. Card que nasceu no Upstream e nunca saiu dele conta da data de criação.
 */
export function findUpstreamStart(transitions: StatusTransition[], created?: string, rules: MetricRules = DEFAULT_RULES): string | null {
  // Contado = do status de início configurado (padrão: Business Definition) até Selecionado para Desenvolvimento
  const from = rules.wipAging.upstreamStartStatus;
  const counted = (status: string) => isUpstreamCounted(status, from);
  const bornInUpstream = transitions.length === 0 || counted(transitions[0].fromStatus);
  let start: string | null = bornInUpstream && created ? created : null;
  for (const t of transitions) {
    if (counted(t.toStatus) && !counted(t.fromStatus)) start = t.timestamp;
  }
  return start;
}

/**
 * Calcula o aging de uma issue em WIP: dias corridos desde a entrada no fluxo (ver findFlowStart).
 *
 * @param transitions - Changelog da issue (ordenado cronologicamente)
 * @param referenceDate - Data de referência (geralmente "agora")
 * @param created - Data de criação da issue (ISO 8601), quando disponível
 */
export function calculateIssueAging(
  transitions: StatusTransition[],
  referenceDate: Date,
  created?: string,
  rules: MetricRules = DEFAULT_RULES
): number {
  const start = findFlowStart(transitions, created, rules);
  if (start) return Math.max(0, calendarDaysBetween(new Date(start), referenceDate));
  // Fallback (dado antigo sem criação e sem transição de início): tempo no status atual
  if (transitions.length === 0) return 0;
  return Math.max(0, calendarDaysBetween(new Date(transitions[transitions.length - 1].timestamp), referenceDate));
}
/**
 * Calcula WIP Aging para squads Kanban.
 * Agrupa issues em buckets de aging e calcula percentuais.
 *
 * @param issues - Issues em WIP com seus changelogs
 * @param referenceDate - Data de referência (default: agora)
 */
export function calculateWipAging(
  issues: { key: string; summary: string; status: string; created?: string; flagged?: boolean; flaggedSince?: string; transitions: StatusTransition[] }[],
  referenceDate: Date = new Date(),
  /** Início da contagem: entrada no fluxo (WIP Aging, padrão) ou última entrada no Upstream (findUpstreamStart). */
  startOf: (transitions: StatusTransition[], created?: string, rules?: MetricRules) => string | null = findFlowStart,
  /**
   * isWaiting = status de espera, mostrado sem contar tempo de fluxo (padrão do WIP Aging: os status antes do status
   * de início, ex.: To Do). rules = regras vigentes (status de início do WIP Aging); sem elas, o padrão.
   */
  opts: { isWaiting?: (status: string) => boolean; rules?: MetricRules } = {}
): WipAgingResult {
  const rules = opts.rules ?? DEFAULT_RULES;
  // Status de ESPERA (WIP Aging: antes do status de início, ex.: To Do; WIP Upstream: antes do início, ex.: Backlog): o
  // card aparece no gráfico para mostrar o gargalo, mas o tempo nele NÃO é tempo de fluxo. Fica fora de totalWip,
  // buckets, P85 e KPI (lista à parte: waiting).
  const isWaiting = opts.isWaiting ?? (startOf === findFlowStart ? (s: string) => isDownstreamWaiting(s, rules.wipAging.downstreamStartStatus) : () => false);
  const waiting = issues.filter((i) => isWaiting(i.status)).map((i) => waitingAging(i, referenceDate));
  waiting.sort((a, b) => b.daysInCurrentStatus - a.daysInCurrentStatus);
  issues = issues.filter((i) => !isWaiting(i.status));
  if (issues.length === 0) {
    return {
      totalWip: 0,
      buckets: AGING_BUCKETS_DEF.map((b) => ({
        ...b,
        count: 0,
        percentage: 0,
      })),
      issues: [],
      waiting,
    };
  }

  // Calcular aging de cada issue
  const issuesWithAging: WipIssueAging[] = issues.map((issue) => {
    const flowStart = startOf(issue.transitions, issue.created, rules);
    const agingDays =
      startOf === findFlowStart
        ? calculateIssueAging(issue.transitions, referenceDate, issue.created, rules)
        : flowStart
          ? Math.max(0, calendarDaysBetween(new Date(flowStart), referenceDate))
          : 0;
    const lastTransition = issue.transitions[issue.transitions.length - 1];

    return {
      key: issue.key,
      summary: issue.summary,
      status: issue.status,
      agingDays,
      flowStartDate: flowStart || lastTransition?.timestamp || "",
      daysInCurrentStatus: lastTransition ? Math.max(0, calendarDaysBetween(new Date(lastTransition.timestamp), referenceDate)) : agingDays,
      lastTransitionDate: lastTransition?.timestamp || "",
      blocked: issue.flagged === true,
      ...(issue.flagged === true && issue.flaggedSince
        ? { blockedDays: Math.max(0, calendarDaysBetween(new Date(issue.flaggedSince), referenceDate)) }
        : {}),
    };
  });

  // Agrupar em buckets
  const totalWip = issuesWithAging.length;
  const buckets: AgingBucket[] = AGING_BUCKETS_DEF.map((def) => {
    const count = issuesWithAging.filter((issue) => {
      if (def.maxDays === null) {
        return issue.agingDays >= def.minDays;
      }
      return issue.agingDays >= def.minDays && issue.agingDays < def.maxDays;
    }).length;

    return {
      ...def,
      count,
      percentage: totalWip > 0 ? Math.round((count / totalWip) * 100) : 0,
    };
  });

  // Ordenar issues por aging (maior primeiro)
  issuesWithAging.sort((a, b) => b.agingDays - a.agingDays);

  return {
    totalWip,
    buckets,
    issues: issuesWithAging,
    waiting,
  };
}

/**
 * Card em status de ESPERA (To Do / Backlog): 0 dias no fluxo (fica na base do gráfico, com a mesma bolinha dos
 * demais status). Os dias parado no status (desde a última entrada nele; sem histórico, desde a criação) ficam em
 * daysInCurrentStatus, só para o tooltip.
 */
function waitingAging(
  issue: { key: string; summary: string; status: string; created?: string; flagged?: boolean; flaggedSince?: string; transitions: StatusTransition[] },
  referenceDate: Date
): WipIssueAging {
  let since = issue.created ?? "";
  for (let i = issue.transitions.length - 1; i >= 0; i--) {
    if (issue.transitions[i].toStatus === issue.status) {
      since = issue.transitions[i].timestamp;
      break;
    }
  }
  const lastTransition = issue.transitions[issue.transitions.length - 1];
  const days = since ? Math.max(0, calendarDaysBetween(new Date(since), referenceDate)) : 0;
  return {
    key: issue.key,
    summary: issue.summary,
    status: issue.status,
    // Espera não acumula dias no fluxo: a bolinha fica na base do gráfico; o tempo parado vai em daysInCurrentStatus
    agingDays: 0,
    flowStartDate: "",
    daysInCurrentStatus: days,
    lastTransitionDate: lastTransition?.timestamp || "",
    blocked: issue.flagged === true,
    waiting: true,
    // Parado em To Do há mais de 5 dias: atenção (círculo amarelo, como o vermelho do bloqueado)
    ...(isTodoStatus(issue.status) && days > TODO_ATTENTION_DAYS ? { attention: true } : {}),
    ...(issue.flagged === true && issue.flaggedSince
      ? { blockedDays: Math.max(0, calendarDaysBetween(new Date(issue.flaggedSince), referenceDate)) }
      : {}),
  };
}
