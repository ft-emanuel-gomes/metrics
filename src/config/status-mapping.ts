/**
 * Mapeamento de status do Jira para categorias internas.
 * Usado nos cálculos de Eficiência de Fluxo e Cycle Time.
 *
 * Categorias:
 * - "active": tempo produtivo (conta para eficiência)
 * - "wait": tempo em fila (conta contra eficiência)
 * - "start": marca início do Cycle Time (To Do)
 * - "done": marca fim do Cycle Time (Concluído)
 * - "ignore": não entra em nenhum cálculo
 */
export type StatusCategory = "active" | "wait" | "start" | "done" | "ignore";

export const STATUS_MAPPING: Record<string, StatusCategory> = {
  // --- Estados ATIVOS (tempo produtivo) ---
  "In Progress": "active",
  "Em Progresso": "active",
  "Em Desenvolvimento": "active",
  "Design Review": "active",
  "Test": "active",
  "Em Teste": "active",
  "Testing": "active",

  // --- Estados de ESPERA (tempo em fila) ---
  "To Do": "start", // Também marca início do Cycle Time
  "A Fazer": "start",
  "Pendente": "start",
  "Code Review": "wait",
  "Revisão de Código": "wait",
  "Waiting for Test": "wait",
  "Aguardando Teste": "wait",
  "Waiting for Delivery": "wait",
  "Aguardando Implantação": "wait",
  "Aguardando Deploy": "wait",

  // --- Estados de CONCLUSÃO ---
  "Concluído": "done",
  "Done": "done",
  "Closed": "done",
  "Finalizado": "done",

  // --- Estados IGNORADOS ---
  "Cancelado": "ignore",
  "CANCELADO": "ignore",
  "Rejeitado": "ignore",
  "Lista de Pendências": "ignore",
  "Backlog": "ignore",
};

/**
 * Nomes de status que indicam início do Cycle Time
 * (primeira transição PARA um desses = ponto de partida)
 * Inclui "In Progress" como fallback quando não há "To Do"
 */
export const CYCLE_TIME_START_STATUSES = new Set([
  "To Do",
  "A Fazer",
  "Pendente",
  "In Progress",
  "Em Progresso",
  "Em Desenvolvimento",
]);

/** To Do / A Fazer / Pendente: fila antes do compromisso. Não conta no WIP Aging nem no Cycle Time (regra de 09/12/2026). */
export const TODO_STATUSES = new Set(["To Do", "A Fazer", "Pendente"]);

/**
 * Status ANTES do fluxo (backlog, refinamento, selecionado para desenvolvimento).
 * WIP Aging: se o card volta para um destes depois de ter entrado no fluxo, a contagem zera e recomeça
 * na próxima entrada em To Do (ex.: To Do → Selected for Development → To Do conta da segunda entrada).
 */
export const PRE_FLOW_STATUSES = new Set([
  "Backlog",
  "Lista de Pendências",
  "Business Definition",
  "Refinamento de Negócio",
  "Refinamento de Negócios",
  "Refinamento Técnico",
  "Selected for Development",
  "Selecionado para Desenvolvimento",
]);

/** Compara status sem diferença de maiúsculas e acentos (cada squad escreve de um jeito: "REFINAMENTO TÉCNICO", "Refinamento Técnico"). */
const normStatus = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const PRE_FLOW_NORMALIZED = new Set([...PRE_FLOW_STATUSES].map(normStatus));

/** Status antes do fluxo (Backlog, Refinamento, Selected for Development...), em qualquer grafia. */
export function isPreFlowStatus(status: string): boolean {
  return PRE_FLOW_NORMALIZED.has(normStatus(status));
}

const TODO_NORMALIZED = new Set([...TODO_STATUSES].map(normStatus));
const CANCELED_NORMALIZED = new Set(["cancelado", "rejeitado"]);

/** To Do / A Fazer / Pendente, em qualquer grafia. */
export function isTodoStatus(status: string): boolean {
  return TODO_NORMALIZED.has(normStatus(status));
}

/**
 * Ponto de compromisso (regra de 09/12/2026): Em Progresso ou QUALQUER status depois dele (Code Review, Test,
 * Waiting for Delivery... e também Concluído, para o card que foi direto de To Do para Concluído).
 * Não é compromisso: antes do fluxo (Backlog, Refinamento, Selecionado...), To Do e Cancelado/Rejeitado.
 */
export function isCommittedStatus(status: string): boolean {
  return !isPreFlowStatus(status) && !isTodoStatus(status) && !CANCELED_NORMALIZED.has(normStatus(status));
}

/**
 * WIP Upstream (Computador de Bordo): status de Business Definition a Selecionado para Desenvolvimento, NA ORDEM
 * do quadro. Backlog e Lista de Pendências ficam fora.
 */
export const UPSTREAM_STATUS_ORDER = [
  // Regra de 09/12/2026: o Upstream conta de Business Definition a Selecionado para Desenvolvimento
  // (Backlog fica fora do WIP Upstream)
  "Business Definition",
  "Refinamento de Negócio",
  "Refinamento de Negócios",
  "Refinamento Técnico",
  "Selected for Development",
  "Selecionado para Desenvolvimento",
];
const UPSTREAM_NORMALIZED = UPSTREAM_STATUS_ORDER.map(normStatus);

/** Status do Upstream, em qualquer grafia ("REFINAMENTO TÉCNICO" = "Refinamento Técnico"). */
export function isUpstreamStatus(status: string): boolean {
  return UPSTREAM_NORMALIZED.includes(normStatus(status));
}

/** Backlog: coluna de ESPERA do WIP Upstream (aparece para mostrar o gargalo, sem contar tempo de fluxo). */
export function isBacklogStatus(status: string): boolean {
  return normStatus(status) === "backlog";
}

/** Posição do status na ordem do Upstream (para as colunas do gráfico); fora da lista = -1. */
export function upstreamStatusRank(status: string): number {
  return UPSTREAM_NORMALIZED.indexOf(normStatus(status));
}

/**
 * Nomes de status que indicam fim do Cycle Time
 * (última transição PARA um desses = ponto de chegada)
 */
export const CYCLE_TIME_END_STATUSES = new Set([
  "Concluído",
  "Done",
  "Closed",
  "Finalizado",
]);

/**
 * Estados ativos para cálculo de Eficiência de Fluxo
 */
export const ACTIVE_STATES = new Set([
  "In Progress",
  "Em Progresso",
  "Em Desenvolvimento",
  "Design Review",
  "Test",
  "Em Teste",
  "Testing",
]);

/**
 * Estados de espera para cálculo de Eficiência de Fluxo
 * Inclui os estados "start" (To Do) que também contam como espera
 */
export const WAIT_STATES = new Set([
  "To Do",
  "A Fazer",
  "Pendente",
  "Code Review",
  "Revisão de Código",
  "Waiting for Test",
  "Aguardando Teste",
  "Waiting for Delivery",
  "Aguardando Implantação",
  "Aguardando Deploy",
]);

/**
 * Status que indicam que a issue está "em andamento" (WIP)
 * Usado para calcular WIP Aging em squads Kanban
 */
export const WIP_STATUSES = new Set([
  "In Progress",
  "Em Progresso",
  "Design Review",
  "Code Review",
  "Test",
  "Em Teste",
  "Waiting for Test",
  "Waiting for Delivery",
]);

/**
 * Tipos de issue válidos para métricas
 */
export const VALID_ISSUE_TYPES = [
  "História",
  "Story",
  "Bug",
  "Design",
  "Technical Debt",
  "Kaizen",
  "Task",
  "Spike",
];

/**
 * Status que excluem issues de todos os cálculos
 */
export const EXCLUDED_STATUSES = new Set([
  "Cancelado",
  "CANCELADO",
  "Rejeitado",
  "Lista de Pendências",
]);

/**
 * Determina a categoria de um status.
 * Retorna "wait" como fallback para status desconhecidos que não são done/ignore.
 */
export function getStatusCategory(status: string): StatusCategory {
  return STATUS_MAPPING[status] ?? "wait";
}
