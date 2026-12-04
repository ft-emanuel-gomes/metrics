/**
 * Progresso da Release por compromisso (Épicos e Features), com Replanejado e Cancelado/Rejeitado.
 *
 * Regras de negócio:
 * - Compromisso = item da squad que estava com o fixVersion da release no 1º dia da janela, mais quem entrou
 *   depois e segue nela no fim do período (fim = último dia da release, ou agora na release vigente).
 * - Replanejado = estava na release no 1º dia da janela, mas no fim do período já não está (foi movido para outra release
 *   ou para o fixVersion "Rejeitados").
 * - Cancelado/Rejeitado = status Cancelado, CANCELADO ou Rejeitado no fim do período (tem precedência sobre Replanejado).
 * - Os demais seguem o status no fim do período: Concluído, Em andamento ou Pendente.
 * - Release encerrada: o "fim do período" é o último dia da release (snapshot). Release vigente: agora (tempo real).
 * - O total é o compromisso inteiro: soma das cinco categorias.
 *
 * O estado em uma data é reconstruído pelo changelog (campos "status" e "Fix Version"), sem estimar.
 */

import type { ChangelogHistory } from "@/services/jira-changelog";
import { CYCLE_TIME_END_STATUSES } from "@/config/status-mapping";
import { IN_PROGRESS_STATUSES } from "@/metrics/r2-progress";

export type ReleaseScopeCategory = "done" | "inProgress" | "pending" | "replanned" | "canceled";

export interface ReleaseScopeCount {
  total: number;
  done: number;
  inProgress: number;
  pending: number;
  replanned: number;
  canceled: number;
}

export interface ReleaseScopeItem {
  key: string;
  issueType: "epic" | "feature";
  /** Status atual no Jira */
  status: string;
  /** Data de criação (ISO 8601) */
  created: string;
  /** O item está AGORA com o fixVersion da release? */
  inReleaseNow: boolean;
  /** Histórico completo (todos os campos) */
  histories: ChangelogHistory[];
}

export interface ReleaseWindow {
  /** Nome exato do fixVersion no Jira */
  name: string;
  /** Início da janela (ms epoch): 00:00 do 1º dia, Brasília */
  startMs: number;
  /** Fim do período apurado (ms epoch): 23:59:59.999 do último dia, ou agora se a release está vigente */
  endMs: number;
}

const CANCELED_STATUSES = new Set(["Cancelado", "CANCELADO", "Rejeitado"]);
const FIX_VERSION_FIELD = /^fix ?versions?$/i;

/** Brasília é UTC-3 o ano todo (sem horário de verão desde 2019). */
const BRT = "-03:00";
const DAY_MS = 24 * 3600 * 1000;

/** 00:00 de uma data YYYY-MM-DD em Brasília (ms epoch). */
export function startOfDayBrtMs(isoDate: string): number {
  return new Date(`${isoDate}T00:00:00.000${BRT}`).getTime();
}

/** 23:59:59.999 de uma data YYYY-MM-DD em Brasília (ms epoch). */
export function endOfDayBrtMs(isoDate: string): number {
  return new Date(`${isoDate}T23:59:59.999${BRT}`).getTime();
}

interface Timeline {
  at: number;
  field: "status" | "fixVersion";
  from: string | null;
  to: string | null;
}

/** Só os eventos de status e fixVersion, do mais antigo para o mais novo. */
function timelineOf(histories: ChangelogHistory[]): Timeline[] {
  const out: Timeline[] = [];
  for (const h of histories) {
    const at = new Date(h.created).getTime();
    for (const it of h.items) {
      const from = it.fromString ?? null;
      const to = it.toString ?? null;
      if (it.field === "status") out.push({ at, field: "status", from, to });
      else if (FIX_VERSION_FIELD.test(it.field)) out.push({ at, field: "fixVersion", from, to });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** O item estava com o fixVersion em `atMs`? Desfaz os eventos posteriores a partir do estado atual. */
function inReleaseAt(events: Timeline[], name: string, nowIn: boolean, atMs: number): boolean {
  let state = nowIn;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.field !== "fixVersion" || e.at <= atMs) continue;
    if (e.to === name) state = false;
    else if (e.from === name) state = true;
  }
  return state;
}

/** Status em `atMs`: o de origem da 1ª transição, avançando até o instante. */
function statusAt(events: Timeline[], current: string, atMs: number): string {
  const transitions = events.filter((e) => e.field === "status");
  if (transitions.length === 0) return current;
  let status = transitions[0].from ?? current;
  for (const t of transitions) {
    if (t.at > atMs) break;
    status = t.to ?? status;
  }
  return status;
}

/**
 * Categoria do item no compromisso da release, ou null se ele nunca esteve na release dentro da janela.
 */
export function classifyReleaseItem(item: ReleaseScopeItem, win: ReleaseWindow): ReleaseScopeCategory | null {
  if (new Date(item.created).getTime() > win.endMs) return null;
  const events = timelineOf(item.histories);

  const inAtEnd = inReleaseAt(events, win.name, item.inReleaseNow, win.endMs);
  // Replanejado só vale para quem já estava na release no 1º dia da janela (fim do dia, Brasília).
  // Quem entrou depois e saiu antes do fim não é compromisso; quem entrou depois e segue na release conta pelo status.
  const inAtStart = inReleaseAt(events, win.name, item.inReleaseNow, win.startMs + DAY_MS - 1);
  if (!inAtStart && !inAtEnd) return null;

  const status = statusAt(events, item.status, win.endMs);
  if (CANCELED_STATUSES.has(status)) return "canceled";
  if (!inAtEnd) return "replanned";
  if (CYCLE_TIME_END_STATUSES.has(status)) return "done";
  if (IN_PROGRESS_STATUSES.has(status)) return "inProgress";
  return "pending";
}

export function emptyScopeCount(): ReleaseScopeCount {
  return { total: 0, done: 0, inProgress: 0, pending: 0, replanned: 0, canceled: 0 };
}

/** Conta os itens por categoria. Só quantidades, nunca nomes (regra do Progresso da Release). */
export function countReleaseScope(items: ReleaseScopeItem[], win: ReleaseWindow): ReleaseScopeCount {
  const count = emptyScopeCount();
  for (const item of items) {
    const category = classifyReleaseItem(item, win);
    if (!category) continue;
    count[category]++;
    count.total++;
  }
  return count;
}
