/**
 * Regras configuráveis das métricas (Central Administrativa → Regras das métricas), regra de 16/12/2026.
 * Funções puras (servidor e tela). O padrão (DEFAULT_RULES) reproduz exatamente o comportamento que era fixo no código.
 *
 * - Cycle Time: começa na PRIMEIRA entrada no status escolhido ou em qualquer status depois dele (ordem do fluxo).
 *   Voltar para antes dele zera e a contagem recomeça na próxima entrada. O fim continua sendo a última conclusão.
 * - Eficiência de Fluxo: cada status do fluxo é Ativo (tempo produtivo), Espera (tempo em fila) ou Fora do cálculo.
 *   Há dois perfis: Engenharia e Design.
 * - WIP Aging: Downstream conta a partir da entrada no status escolhido (ou depois); Upstream conta a partir da
 *   última entrada no intervalo "status escolhido até Selecionado para Desenvolvimento". Cards antes do status
 *   escolhido aparecem na base do gráfico (espera), sem contar tempo.
 * - A regra NUNCA altera o passado: cada mudança vale a partir de uma data (versões). Sprint usa a regra vigente na
 *   data de início dela; o WIP Aging (tempo real) usa a vigente hoje.
 */

import { BASE_EFFECTIVE_FROM, brtDate } from "./hours-schedule";

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

// --- Catálogo do fluxo (ordem do quadro) ---

export interface WorkflowStatus {
  name: string;
  /** Outras grafias do mesmo status (cada squad escreve de um jeito) */
  aliases: string[];
  phase: "backlog" | "upstream" | "downstream" | "done";
  /** Posição no fluxo (Backlog e Lista de Pendências = 0) */
  rank: number;
  /** false = não aparece nas listas de escolha */
  selectable: boolean;
}

export const WORKFLOW: WorkflowStatus[] = [
  { name: "Lista de Pendências", aliases: [], phase: "backlog", rank: 0, selectable: false },
  { name: "Backlog", aliases: [], phase: "backlog", rank: 0, selectable: true },
  { name: "Business Definition", aliases: [], phase: "upstream", rank: 1, selectable: true },
  { name: "Refinamento de Negócio", aliases: ["Refinamento de Negócios"], phase: "upstream", rank: 2, selectable: true },
  { name: "Refinamento Técnico", aliases: [], phase: "upstream", rank: 3, selectable: true },
  { name: "Selecionado para Desenvolvimento", aliases: ["Selected for Development"], phase: "upstream", rank: 4, selectable: true },
  { name: "To Do", aliases: ["A Fazer", "Pendente"], phase: "downstream", rank: 5, selectable: true },
  { name: "In Progress", aliases: ["Em Progresso", "Em Desenvolvimento"], phase: "downstream", rank: 6, selectable: true },
  { name: "Code Review", aliases: ["Revisão de Código"], phase: "downstream", rank: 7, selectable: true },
  { name: "Design Review", aliases: [], phase: "downstream", rank: 8, selectable: true },
  { name: "Waiting for Test", aliases: ["Aguardando Teste"], phase: "downstream", rank: 9, selectable: true },
  { name: "Test", aliases: ["Em Teste", "Testing"], phase: "downstream", rank: 10, selectable: true },
  { name: "Waiting for Delivery", aliases: ["Aguardando Implantação", "Aguardando Deploy"], phase: "downstream", rank: 11, selectable: true },
  { name: "Concluído", aliases: ["Done", "Closed", "Finalizado"], phase: "done", rank: 12, selectable: true },
];

const BY_ALIAS = new Map<string, WorkflowStatus>();
for (const s of WORKFLOW) for (const n of [s.name, ...s.aliases]) BY_ALIAS.set(norm(n), s);

/** Status do catálogo para um nome do Jira, em qualquer grafia; null = fora do catálogo. */
export function workflowStatusOf(status: string | null | undefined): WorkflowStatus | null {
  return status ? BY_ALIAS.get(norm(status)) ?? null : null;
}
/** Nome canônico ("Em Progresso" → "In Progress"); null = fora do catálogo. */
export function canonicalStatus(status: string | null | undefined): string | null {
  return workflowStatusOf(status)?.name ?? null;
}
const rankOf = (status: string): number | null => workflowStatusOf(status)?.rank ?? null;

const CANCELED = new Set(["cancelado", "rejeitado"]);
const SELECTED_RANK = 4;
const DONE_RANK = 12;
const TODO_RANK = 5;

// --- Regras ---

export interface EfficiencyLists {
  active: string[];
  wait: string[];
}

export interface MetricRules {
  cycleTime: { startStatus: string };
  efficiency: { engineering: EfficiencyLists; design: EfficiencyLists };
  wipAging: { downstreamStartStatus: string; upstreamStartStatus: string };
}

/** Comportamento que era fixo no código antes de 16/12/2026. */
export const DEFAULT_RULES: MetricRules = {
  cycleTime: { startStatus: "In Progress" },
  efficiency: {
    engineering: { active: ["In Progress", "Design Review", "Test"], wait: ["To Do", "Code Review", "Waiting for Test", "Waiting for Delivery"] },
    // Design: só In Progress é ativo; Design Review e Test são espera
    design: { active: ["In Progress"], wait: ["To Do", "Design Review", "Code Review", "Waiting for Test", "Waiting for Delivery", "Test"] },
  },
  wipAging: { downstreamStartStatus: "In Progress", upstreamStartStatus: "Business Definition" },
};

/** Status que cada regra aceita (nomes canônicos, em ordem do fluxo) */
export const RULE_OPTIONS = {
  /** Cycle Time e WIP Aging Downstream: de Business Definition até antes de Concluído */
  start: WORKFLOW.filter((s) => s.selectable && s.rank >= 1 && s.rank < DONE_RANK).map((s) => s.name),
  /** WIP Aging Upstream: de Backlog até Selecionado para Desenvolvimento */
  upstreamStart: WORKFLOW.filter((s) => s.selectable && s.rank <= SELECTED_RANK).map((s) => s.name),
  /** Eficiência: todos os status do fluxo, menos Concluído */
  efficiency: WORKFLOW.filter((s) => s.selectable && s.rank < DONE_RANK).map((s) => s.name),
};

export class MetricRulesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MetricRulesError";
  }
}

function pickStatus(value: unknown, allowed: string[], label: string): string {
  const c = typeof value === "string" ? canonicalStatus(value) : null;
  if (!c || !allowed.includes(c)) throw new MetricRulesError(`${label}: escolha um status da lista.`);
  return c;
}

function validateLists(value: unknown, label: string): EfficiencyLists {
  const v = value as Partial<EfficiencyLists> | null;
  if (!v || !Array.isArray(v.active) || !Array.isArray(v.wait)) throw new MetricRulesError(`${label}: informe os status ativos e de espera.`);
  const active = [...new Set(v.active.map((s) => pickStatus(s, RULE_OPTIONS.efficiency, label)))];
  const wait = [...new Set(v.wait.map((s) => pickStatus(s, RULE_OPTIONS.efficiency, label)))];
  const both = active.filter((s) => wait.includes(s));
  if (both.length > 0) throw new MetricRulesError(`${label}: "${both[0]}" não pode ser ativo e de espera ao mesmo tempo.`);
  if (active.length === 0) throw new MetricRulesError(`${label}: marque pelo menos um status como Ativo (sem tempo produtivo a eficiência fica sempre em 0%).`);
  const order = (s: string) => rankOf(s) ?? 0;
  return { active: active.sort((a, b) => order(a) - order(b)), wait: wait.sort((a, b) => order(a) - order(b)) };
}

/** Valida e normaliza as regras (nomes canônicos). Lança MetricRulesError com mensagem para a tela. */
export function validateRules(input: unknown): MetricRules {
  const r = input as Partial<MetricRules> | null;
  if (!r || !r.cycleTime || !r.efficiency || !r.wipAging) throw new MetricRulesError("Informe as regras de Cycle Time, Eficiência e WIP Aging.");
  return {
    cycleTime: { startStatus: pickStatus(r.cycleTime.startStatus, RULE_OPTIONS.start, "Cycle Time") },
    efficiency: {
      engineering: validateLists(r.efficiency.engineering, "Eficiência (Engenharia)"),
      design: validateLists(r.efficiency.design, "Eficiência (Design)"),
    },
    wipAging: {
      downstreamStartStatus: pickStatus(r.wipAging.downstreamStartStatus, RULE_OPTIONS.start, "WIP Aging Downstream"),
      upstreamStartStatus: pickStatus(r.wipAging.upstreamStartStatus, RULE_OPTIONS.upstreamStart, "WIP Aging Upstream"),
    },
  };
}

// --- Leitura das regras pelos cálculos ---

/** O status vem ANTES do status de início (fora do compromisso)? Status fora do catálogo nunca vem antes. */
export function isBeforeStart(status: string, startStatus: string): boolean {
  const r = rankOf(status);
  const s = rankOf(startStatus);
  return r !== null && s !== null && r < s;
}

/**
 * Está no compromisso: no status de início ou depois dele. Cancelado/Rejeitado nunca. Status fora do catálogo contam
 * como depois (igual ao comportamento anterior).
 */
export function isCommitted(status: string, startStatus: string): boolean {
  return !CANCELED.has(norm(status)) && !isBeforeStart(status, startStatus);
}

/** WIP Aging Downstream: card em fila ANTES do status de início (To Do em diante). Aparece na base, sem contar tempo. */
export function isDownstreamWaiting(status: string, startStatus: string): boolean {
  const r = rankOf(status);
  return r !== null && r >= TODO_RANK && r < DONE_RANK && isBeforeStart(status, startStatus);
}

/** WIP Upstream: status contado (do status de início até Selecionado para Desenvolvimento). */
export function isUpstreamCounted(status: string, startStatus: string): boolean {
  const r = rankOf(status);
  const s = rankOf(startStatus);
  return r !== null && s !== null && r >= s && r <= SELECTED_RANK;
}

/** WIP Upstream: card em fila ANTES do status de início (ex.: Backlog quando o início é Business Definition). */
export function isUpstreamWaiting(status: string, startStatus: string): boolean {
  const w = workflowStatusOf(status);
  // Lista de Pendências é excluída de todos os cálculos (não é espera, é fora)
  return w !== null && w.selectable && w.rank <= SELECTED_RANK && isBeforeStart(status, startStatus);
}

/** Eficiência: o status é Ativo, Espera ou fora do cálculo (null) neste perfil. */
export function efficiencyClassOf(status: string, lists: EfficiencyLists): "active" | "wait" | null {
  const c = canonicalStatus(status);
  if (!c) return null;
  if (lists.active.includes(c)) return "active";
  if (lists.wait.includes(c)) return "wait";
  return null;
}

// --- Versões (a regra nunca altera o passado) ---

export interface RulesVersion {
  /** AAAA-MM-DD (Brasília) */
  effectiveFrom: string;
  rules: MetricRules;
  createdAt?: string;
  createdBy?: string;
}

/** Versões em ordem; sem histórico salvo, a versão base com o padrão (vale para todo o passado). */
export function normalizeRuleVersions(file: { versions?: RulesVersion[] } | null | undefined): RulesVersion[] {
  const list = file?.versions?.length ? [...file.versions] : [{ effectiveFrom: BASE_EFFECTIVE_FROM, rules: DEFAULT_RULES }];
  return list.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
}

/** Regras vigentes numa data (a versão com a maior vigência ≤ data). Sprint = data de início; tempo real = hoje. */
export function rulesAt(versions: RulesVersion[], date: string | Date | null | undefined): MetricRules {
  const day = brtDate(date ?? new Date());
  let rules = DEFAULT_RULES;
  for (const v of [...versions].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))) {
    if (v.effectiveFrom <= day) rules = v.rules;
    else break;
  }
  return rules;
}

/** Agenda uma versão: as de mesma vigência ou posteriores são substituídas (a nova vale dali em diante). */
export function scheduleRulesVersion(versions: RulesVersion[], v: RulesVersion): RulesVersion[] {
  const kept = versions.filter((x) => x.effectiveFrom < v.effectiveFrom);
  if (kept.length === 0) kept.push({ effectiveFrom: BASE_EFFECTIVE_FROM, rules: DEFAULT_RULES });
  return [...kept, { ...v, rules: validateRules(v.rules) }].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
}

/** Cancela uma versão agendada (nunca a base). A validação da data fica com quem chama. */
export function removeRulesVersion(versions: RulesVersion[], effectiveFrom: string): RulesVersion[] {
  if (effectiveFrom === BASE_EFFECTIVE_FROM) throw new MetricRulesError("A versão inicial não pode ser removida.");
  if (!versions.some((v) => v.effectiveFrom === effectiveFrom)) throw new MetricRulesError("Agendamento não encontrado.");
  return versions.filter((v) => v.effectiveFrom !== effectiveFrom);
}
