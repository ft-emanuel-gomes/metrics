/**
 * Backlog estimado (tempo real): quanto do trabalho já preparado cabe na PRÓXIMA sprint.
 *
 * Regras de negócio:
 * - Escopo = A ∪ B, cada card UMA vez só:
 *   A) cards do projeto em "Selected for Development" que NÃO estão na sprint vigente: sem sprint, ou só com
 *      sprints já encerradas (que não contam), ou na próxima sprint. Card em Selected que já está na sprint vigente
 *      é trabalho da sprint atual e fica fora;
 *   B) cards da próxima sprint, em qualquer status (menos concluídos, cancelados, rejeitados e Lista de Pendências).
 *   Card em Selected for Development E na próxima sprint conta uma vez (no grupo "na próxima sprint").
 * - Horas: mesma regra das demais visões (sprintAllocationHours): por card, o maior entre a estimativa do card
 *   (descontadas as subtasks canceladas/rejeitadas e as já concluídas) e a soma das subtasks ainda abertas.
 * - Mesmo filtro de tipos da tela; subtask segue o card pai.
 * - Capacidade = a da próxima sprint por integrante (resolveSprintCapacity em modo prévia: herda da vigente), com as
 *   horas por dia vigentes na data de início da próxima sprint.
 */

import type { SquadConfig } from "@/config/squads";
import { CYCLE_TIME_END_STATUSES } from "@/config/status-mapping";
import { sprintAllocationHours, type AllocationCard, type AllocationSub } from "@/metrics/sprint-executive";
import { resolveSprintCapacity } from "./capacity-resolver";
import { EXCLUDED, STANDARD_TYPES, SUBTASK_TYPES, CANCELED, hasCanceledParent, searchAll, type RawSearchIssue } from "./jira-burndown";
import { fetchActiveSprint, fetchNextSprint } from "./jira-sprints";
import { getSprintNamer } from "./sprint-display";
import { fetchCardSizes, fetchSizeHistory, type CardSizes } from "./tshirt-sizing";
import { compareWithHistory, type SizeComparisonRow, type TShirtCounts } from "@/metrics/tshirt-size";

/** Status que define o backlog preparado. */
export const SELECTED_FOR_DEVELOPMENT = "Selected for Development";
/** Campo Sprint do Jira (lista de sprints do card) */
const SPRINT_FIELD = process.env.JIRA_SPRINT_FIELD || "customfield_10020";
const DONE_LIST = [...CYCLE_TIME_END_STATUSES].map((s) => `"${s}"`).join(", ");
/** Lote de chaves por consulta de subtasks (limite prático da JQL) */
const KEYS_PER_QUERY = 80;

export interface BacklogGroup {
  cards: number;
  hours: number;
}

export interface BacklogEstimateResult {
  nextSprint: { id: number; name: string; startDate?: string; endDate?: string };
  capacity: { teamSize: number; fte: number; businessDays: number; availableHours: number; hoursPerDay: number; source: string };
  /** A ∪ B, sem repetir card */
  total: BacklogGroup;
  /** Cards da próxima sprint (com ou sem Selected for Development) */
  inNextSprint: BacklogGroup;
  /** Cards em Selected for Development que ainda não estão na próxima sprint */
  onlySelected: BacklogGroup;
  /** Cards que estão nos dois (contados uma vez, dentro de inNextSprint) */
  inBoth: number;
  /** Backlog por tamanho de camiseta (P, M, G, GG), por card */
  sizes: CardSizes;
  /** Histórico (mediana e P85 das 3 últimas sprints concluídas) × backlog da próxima sprint, por tamanho; null = sem histórico */
  sizeComparison: {
    sprints: string[];
    rows: SizeComparisonRow[];
    /** Sprint vigente: entra no histórico só depois de 50% dos dias corridos (included) */
    current?: { name: string; included: boolean; elapsedPct: number; counts?: TShirtCounts };
  } | null;
  /** Cards sem nenhuma estimativa (card e subtasks): somam 0h */
  unestimatedCards: string[];
  /** Cards em Selected for Development que já estão na sprint vigente: fora do backlog (só informativo) */
  excludedInActiveSprint: string[];
  asOf: string;
}

const hoursOf = (r: RawSearchIssue) => (Number(r.fields.timetracking?.originalEstimateSeconds) || 0) / 3600;
const round1 = (n: number) => Math.round(n * 10) / 10;

export async function fetchBacklogEstimate(
  squad: SquadConfig,
  typeFilter?: (issueType: string) => boolean
): Promise<BacklogEstimateResult | null> {
  if (squad.methodology !== "sprint") return null;
  const next = await fetchNextSprint(squad.boardId);
  if (!next) return null;

  const fields = ["issuetype", "status", "timetracking", "summary"];
  const notDone = `status not in (${DONE_LIST})`;
  const active = await fetchActiveSprint(squad.boardId);
  const [selectedRaw, sprintRaw] = await Promise.all([
    searchAll(`project = "${squad.project}" AND status = "${SELECTED_FOR_DEVELOPMENT}" AND issuetype in ${STANDARD_TYPES} AND ${EXCLUDED}`, [...fields, SPRINT_FIELD], false),
    searchAll(`project = "${squad.project}" AND sprint = ${next.id} AND issuetype in ${STANDARD_TYPES} AND ${EXCLUDED} AND ${notDone}`, fields, false),
  ]);
  const keep = (r: RawSearchIssue) => !typeFilter || typeFilter(r.fields.issuetype.name);
  // Card em Selected for Development que já está na sprint VIGENTE é trabalho da sprint atual: fica fora do backlog
  const inActive = (r: RawSearchIssue) =>
    !!active && ((r.fields[SPRINT_FIELD] as { id: number }[] | null | undefined) ?? []).some((s) => s.id === active.id);
  const inSprint = new Map(sprintRaw.filter(keep).map((r) => [r.key, r]));
  const selectedInActive = selectedRaw.filter((r) => keep(r) && !inSprint.has(r.key) && inActive(r)).map((r) => r.key);
  const selected = new Map(selectedRaw.filter((r) => keep(r) && !inActive(r)).map((r) => [r.key, r]));
  // União sem repetir: o card da próxima sprint prevalece
  const cardsRaw = new Map<string, RawSearchIssue>([...selected, ...inSprint]);
  const keys = [...cardsRaw.keys()];

  // Subtasks de todos esses cards (de qualquer sprint): abertas somam; concluídas e canceladas só descontam do card
  const subs: AllocationSub[] = [];
  for (let i = 0; i < keys.length; i += KEYS_PER_QUERY) {
    const chunk = keys.slice(i, i + KEYS_PER_QUERY).join(",");
    const [open, done, canceled] = await Promise.all([
      searchAll(`parent in (${chunk}) AND issuetype in ${SUBTASK_TYPES} AND ${EXCLUDED} AND ${notDone}`, ["parent", "timetracking"], false),
      searchAll(`parent in (${chunk}) AND issuetype in ${SUBTASK_TYPES} AND status in (${DONE_LIST})`, ["parent", "timetracking"], false),
      searchAll(`parent in (${chunk}) AND issuetype in ${SUBTASK_TYPES} AND ${CANCELED}`, ["parent", "timetracking"], false),
    ]);
    for (const r of open) if (!hasCanceledParent(r)) subs.push({ key: r.key, parentKey: r.fields.parent?.key ?? null, hours: hoursOf(r), doneAtMs: null });
    // doneAtMs = 0 + isPrior(d !== null): trabalho já feito, só desconta da estimativa do card
    for (const r of done) subs.push({ key: r.key, parentKey: r.fields.parent?.key ?? null, hours: hoursOf(r), doneAtMs: 0 });
    for (const r of canceled) subs.push({ key: r.key, parentKey: r.fields.parent?.key ?? null, hours: hoursOf(r), doneAtMs: null, canceled: true });
  }
  const subsByParent = new Map<string, AllocationSub[]>();
  for (const s of subs) {
    if (!s.parentKey) continue;
    const list = subsByParent.get(s.parentKey) ?? [];
    list.push(s);
    subsByParent.set(s.parentKey, list);
  }

  const isPrior = (d: number | null) => d !== null;
  const group = (): BacklogGroup => ({ cards: 0, hours: 0 });
  const inNextSprint = group();
  const onlySelected = group();
  const unestimatedCards: string[] = [];
  for (const [key, r] of cardsRaw) {
    const card: AllocationCard = { key, estimateHours: hoursOf(r), doneAtMs: null };
    const own = subsByParent.get(key) ?? [];
    const h = sprintAllocationHours([card], own, isPrior).total;
    const target = inSprint.has(key) ? inNextSprint : onlySelected;
    target.cards += 1;
    target.hours += h;
    if (hoursOf(r) <= 0 && !own.some((s) => !s.canceled && s.hours > 0)) unestimatedCards.push(key);
  }
  inNextSprint.hours = round1(inNextSprint.hours);
  onlySelected.hours = round1(onlySelected.hours);
  const inBoth = [...inSprint.keys()].filter((k) => selected.has(k)).length;
  // Tamanho de camiseta de cada card do backlog (horas da história inteira) e o histórico das 3 últimas sprints
  const [sizes, sizeHistory] = await Promise.all([
    fetchCardSizes([...cardsRaw].map(([key, r]) => ({ key, estimateHours: hoursOf(r), issueType: r.fields.issuetype.name, summary: r.fields.summary }))),
    // Sem histórico (falha ou squad sem sprint concluída) a comparação some; o resto do Backlog continua
    fetchSizeHistory(squad, typeFilter).catch((error) => {
      console.error(`[backlog] Falha ao ler o histórico por tamanho de ${squad.slug}:`, error);
      return null;
    }),
  ]);
  const sizeComparison = sizeHistory ? compareWithHistory({ median: sizeHistory.median, p85: sizeHistory.p85 }, sizes.counts) : null;

  // Capacidade da próxima sprint por integrante (prévia: herda da vigente, horas vigentes na data de início dela)
  const resolved = await resolveSprintCapacity(
    squad,
    { id: next.id, state: "future", startDate: next.startDate, endDate: next.endDate },
    { preview: true }
  );
  return {
    nextSprint: { id: next.id, name: (await getSprintNamer())(next.name, next.startDate ?? new Date().toISOString()), startDate: next.startDate, endDate: next.endDate },
    capacity: {
      teamSize: resolved.headcount,
      fte: resolved.fte,
      businessDays: resolved.businessDays,
      availableHours: resolved.capacityHours,
      hoursPerDay: resolved.hoursPerDayDefault,
      source: resolved.source,
    },
    total: { cards: inNextSprint.cards + onlySelected.cards, hours: round1(inNextSprint.hours + onlySelected.hours) },
    inNextSprint,
    onlySelected,
    inBoth,
    sizes,
    sizeComparison:
      sizeComparison && sizeHistory
        ? { sprints: sizeHistory.sprints.map((s) => s.name), rows: sizeComparison, ...(sizeHistory.current ? { current: sizeHistory.current } : {}) }
        : null,
    unestimatedCards: unestimatedCards.sort((a, b) => a.localeCompare(b, "en", { numeric: true })),
    excludedInActiveSprint: selectedInActive.sort((a, b) => a.localeCompare(b, "en", { numeric: true })),
    asOf: new Date().toISOString(),
  };
}
