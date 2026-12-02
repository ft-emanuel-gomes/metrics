/**
 * Tamanho de camiseta dos cards em tempo real (Capacidade da Sprint e Backlog estimado da próxima sprint).
 * O tamanho é da HISTÓRIA inteira: usa as subtasks do card em QUALQUER sprint (inclusive as já concluídas numa
 * sprint anterior), não só o que sobrou para esta sprint. Regra em src/metrics/tshirt-size.ts.
 */
import { countSizes, sizeCards, type SizedCard, type TShirtCounts } from "@/metrics/tshirt-size";
import { CANCELED, EXCLUDED, SUBTASK_TYPES, hasCanceledParent, searchAll } from "./jira-burndown";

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
