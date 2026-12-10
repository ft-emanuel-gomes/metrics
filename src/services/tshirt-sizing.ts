/**
 * Tamanho de camiseta dos cards em tempo real (Capacidade da Sprint e Backlog estimado da próxima sprint).
 * O tamanho é da HISTÓRIA inteira: usa as subtasks do card em QUALQUER sprint (inclusive as já concluídas numa
 * sprint anterior), não só o que sobrou para esta sprint. Regra em src/metrics/tshirt-size.ts.
 */
import type { SquadConfig } from "@/config/squads";
import {
  CURRENT_SPRINT_MIN_ELAPSED,
  countSizes,
  medianSizes,
  p85Sizes,
  sizeCards,
  sprintElapsed,
  type SizedCard,
  type TShirtCounts,
  type TShirtSize,
} from "@/metrics/tshirt-size";
import { CANCELED, EXCLUDED, SUBTASK_TYPES, hasCanceledParent, searchAll } from "./jira-burndown";
import { fetchActiveSprint, fetchClosedSprints } from "./jira-sprints";
import { fetchLiveSprintMetrics } from "./live-sprint-metrics";
import { getSprintNamer } from "./sprint-display";
import { loadRawPeriod } from "./s3-raw-storage";
import { ensureCanceledSubtasks, ensureCompletedRule, fetchAndSaveSprintPeriod } from "./s3-sync-on-demand";

/** Lote de chaves por consulta de subtasks (limite prático da JQL) */
const KEYS_PER_QUERY = 80;

export interface SizingCard {
  key: string;
  estimateHours: number;
  issueType?: string;
  summary?: string;
}

export interface CardSizes {
  counts: TShirtCounts;
  cards: SizedCard[];
}

/** Quantas sprints concluídas formam o histórico (mesma base da Vazão por tamanho da Visão Geral) */
export const SIZE_HISTORY_SPRINTS = 3;

export interface SizeHistory {
  /** Sprints usadas, da mais antiga para a mais recente ("Sprint N - RN"); a vigente, quando entra, é a última */
  sprints: { id: number; name: string; counts: TShirtCounts; current?: boolean }[];
  /** Mediana por sprint de cada tamanho */
  median: Record<TShirtSize, number>;
  /** P85 por sprint de cada tamanho */
  p85: Record<TShirtSize, number>;
  /**
   * Sprint vigente: entra no histórico (com o concluído até agora) só depois de 50% dos dias corridos.
   * included = já está na mediana e no P85; elapsedPct = % dos dias corridos já passados.
   */
  current?: { name: string; included: boolean; elapsedPct: number; counts?: TShirtCounts };
}

/**
 * Histórico por tamanho: cards concluídos nas 3 últimas sprints concluídas da squad, com a MESMA base e as mesmas
 * horas da Vazão por tamanho da Visão Geral (períodos gravados no S3; os que faltarem são buscados no Jira e
 * gravados), MAIS a sprint vigente depois de 50% dos dias corridos (concluído até agora, regra de 10/12/2026).
 * Mesmo filtro de tipos da tela. null = squad sem sprint concluída.
 */
export async function fetchSizeHistory(squad: SquadConfig, typeFilter?: (issueType: string) => boolean): Promise<SizeHistory | null> {
  const closed = (await fetchClosedSprints(squad.boardId, SIZE_HISTORY_SPRINTS))
    .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime());
  if (closed.length === 0) return null;
  const name = await getSprintNamer();
  const sprints = await Promise.all(
    closed.map(async (s) => {
      const key = `sprint-${s.id}`;
      const existing = await loadRawPeriod(squad.slug, key).catch(() => null);
      const raw = existing ? await ensureCanceledSubtasks(squad, key, await ensureCompletedRule(squad, key, existing)) : await fetchAndSaveSprintPeriod(squad, s.id);
      const done = raw.completedIssues.filter((i) => !typeFilter || typeFilter(i.issueType));
      const estimateByKey = new Map(raw.standardEstimates.map((e) => [e.key, e.originalEstimateSeconds]));
      const sized = sizeCards(
        done.map((i) => ({ key: i.key, originalEstimateSeconds: estimateByKey.get(i.key) ?? 0 })),
        raw.subtasksWithParent ?? [],
        raw.canceledSubtasks ?? []
      );
      return { id: s.id, name: name(s.name, s.startDate), counts: countSizes(sized) };
    })
  );

  // Sprint vigente (regra de 10/12/2026): entra com o concluído até agora (Vazão do Computador de Bordo), mas só
  // depois de 50% dos dias corridos. Falha ao buscar a vigente não derruba o histórico das concluídas.
  let current: SizeHistory["current"];
  const all: SizeHistory["sprints"] = [...sprints];
  try {
    const active = await fetchActiveSprint(squad.boardId);
    if (active) {
      const elapsed = sprintElapsed(active.startDate, active.endDate);
      const elapsedPct = Math.round(elapsed * 100);
      const currentName = name(active.name, active.startDate);
      if (elapsed >= CURRENT_SPRINT_MIN_ELAPSED) {
        const live = await fetchLiveSprintMetrics(squad, typeFilter);
        const done = live?.state === "active" ? live.completed ?? [] : [];
        const counts = (await fetchCardSizes(await withEstimates(done))).counts;
        all.push({ id: active.id, name: currentName, counts, current: true });
        current = { name: currentName, included: true, elapsedPct, counts };
      } else {
        current = { name: currentName, included: false, elapsedPct };
      }
    }
  } catch (error) {
    console.error(`[tshirt] Falha ao incluir a sprint vigente no histórico de ${squad.slug}:`, error);
  }

  return { sprints: all, median: medianSizes(all.map((s) => s.counts)), p85: p85Sizes(all.map((s) => s.counts)), ...(current ? { current } : {}) };
}

/** Original Estimate dos cards (para o tamanho de camiseta), em lotes de chaves. */
async function withEstimates(cards: { key: string; issueType: string; summary?: string }[]): Promise<SizingCard[]> {
  const estimate = new Map<string, number>();
  const keys = cards.map((c) => c.key);
  for (let i = 0; i < keys.length; i += KEYS_PER_QUERY) {
    const rows = await searchAll(`key in (${keys.slice(i, i + KEYS_PER_QUERY).join(",")})`, ["timetracking"], false);
    for (const r of rows) estimate.set(r.key, (Number((r.fields as { timetracking?: { originalEstimateSeconds?: number } }).timetracking?.originalEstimateSeconds) || 0) / 3600);
  }
  return cards.map((c) => ({ key: c.key, estimateHours: estimate.get(c.key) ?? 0, issueType: c.issueType, summary: c.summary }));
}

export async function fetchCardSizes(cards: SizingCard[]): Promise<CardSizes> {
  const keys = cards.map((c) => c.key);
  const subs: { parentKey: string | null; originalEstimateSeconds: number }[] = [];
  const canceled: { parentKey: string | null; originalEstimateSeconds: number }[] = [];
  const secondsOf = (r: { fields: { timetracking?: { originalEstimateSeconds?: number } } }) => Number(r.fields.timetracking?.originalEstimateSeconds) || 0;
  for (let i = 0; i < keys.length; i += KEYS_PER_QUERY) {
    const chunk = keys.slice(i, i + KEYS_PER_QUERY).join(",");
    const [active, canc] = await Promise.all([
      searchAll(`parent in (${chunk}) AND issuetype in ${SUBTASK_TYPES} AND ${EXCLUDED}`, ["parent", "timetracking"], false),
      searchAll(`parent in (${chunk}) AND issuetype in ${SUBTASK_TYPES} AND ${CANCELED}`, ["parent", "timetracking"], false),
    ]);
    for (const r of active) if (!hasCanceledParent(r)) subs.push({ parentKey: r.fields.parent?.key ?? null, originalEstimateSeconds: secondsOf(r) });
    for (const r of canc) canceled.push({ parentKey: r.fields.parent?.key ?? null, originalEstimateSeconds: secondsOf(r) });
  }
  const sized = sizeCards(
    cards.map((c) => ({ key: c.key, originalEstimateSeconds: c.estimateHours * 3600, issueType: c.issueType, summary: c.summary })),
    subs,
    canceled
  );
  return { counts: countSizes(sized), cards: sized };
}
