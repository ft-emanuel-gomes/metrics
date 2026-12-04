import type { SquadConfig } from "@/config/squads";
import { RELEASE_COMMITMENT_WINDOWS } from "@/config/release-plans";
import { getJiraClient } from "./jira-client";
import { fetchProjectVersions, type JiraVersion } from "./jira-versions";
import { fetchFullHistories } from "./jira-changelog";
import { loadRawReleaseSnapshot, saveRawReleaseSnapshot } from "./s3-raw-storage";
import {
  countReleaseScope,
  endOfDayBrtMs,
  startOfDayBrtMs,
  type ReleaseScopeCount,
  type ReleaseScopeItem,
  type ReleaseWindow,
} from "@/metrics/release-scope";
import { generateR2RiskInsight, type R2ProgressResult } from "@/metrics/r2-progress";

/** Primeira release exibida no filtro (R1 fica de fora, como no filtro de sprints). */
const FIRST_RELEASE_NUMBER = 2;
/** Mude ao alterar a regra de classificação: snapshots com outra marca são refeitos na leitura. */
export const RELEASE_SNAPSHOT_RULE = "release-scope-v2";
const HISTORY_PARALLEL = 5;

export interface ReleaseOption {
  /** Nome exato do fixVersion no Jira */
  name: string;
  state: "active" | "closed";
  startDate: string;
  releaseDate: string;
}

export interface ReleaseProgressResult extends R2ProgressResult {
  /** vigente = tempo real; encerrada = snapshot do último dia */
  state: "active" | "closed";
  /** Último dia da release (YYYY-MM-DD) */
  releaseEndDate: string;
  /** Data do snapshot (YYYY-MM-DD), só em release encerrada */
  snapshotDate?: string;
}

interface ReleaseSnapshot {
  rule: string;
  releaseName: string;
  startDate: string;
  releaseDate: string;
  capturedAt: string;
  epics: ReleaseScopeCount;
  features: ReleaseScopeCount;
}

/** Hoje em Brasília (YYYY-MM-DD), mesmo com o servidor em UTC. */
function todayBrt(): string {
  return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
}

function releaseNumber(name: string): number {
  return Number(/^R(\d+)/i.exec(name)?.[1] ?? NaN);
}

/** Chave estável do snapshot no S3: "R3 - NOME" vira "r3". */
function releaseKeyOf(name: string): string {
  return `r${releaseNumber(name)}`;
}

/** Releases do filtro: da vigente para trás, de R2 em diante; sem as futuras (ainda não iniciadas). */
export async function listReleaseOptions(): Promise<ReleaseOption[]> {
  const today = todayBrt();
  const versions = await fetchProjectVersions("EP");
  const options: ReleaseOption[] = [];
  for (const v of versions) {
    if (releaseNumber(v.name) < FIRST_RELEASE_NUMBER) continue;
    // R2 e R3 têm janela oficial própria; as demais (R4) usam as datas do Fix Version
    const fixed = RELEASE_COMMITMENT_WINDOWS[releaseNumberLabel(v.name)];
    const startDate = fixed?.start ?? v.startDate;
    const releaseDate = fixed?.end ?? v.releaseDate;
    if (!startDate || !releaseDate || startDate > today) continue;
    options.push({ name: v.name, state: releaseDate >= today ? "active" : "closed", startDate, releaseDate });
  }
  return options.sort((a, b) => releaseNumber(b.name) - releaseNumber(a.name));
}

function jqlQuote(value: string): string {
  return `"${value.replace(/"/g, '\\"')}"`;
}

interface FoundIssue {
  key: string;
  status: string;
  created: string;
}

/** Busca paginada direto no Jira, sem cache (a release vigente é tempo real). */
async function searchFresh(jql: string): Promise<FoundIssue[]> {
  const client = getJiraClient();
  const out: FoundIssue[] = [];
  let nextPageToken: string | undefined;
  do {
    const body: Record<string, unknown> = { jql, fields: ["status", "created"], maxResults: 100 };
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const res = await client.post<{
      issues: { key: string; fields: { status: { name: string }; created: string } }[];
      nextPageToken?: string;
      isLast?: boolean;
    }>("/rest/api/3/search/jql", body);
    for (const i of res.issues) out.push({ key: i.key, status: i.fields.status.name, created: i.fields.created });
    nextPageToken = res.isLast ? undefined : res.nextPageToken;
  } while (nextPageToken);
  return out;
}

/** Épicos (EP) ou Features (FT) da squad que estão na release agora ou estiveram nela durante a janela. */
async function loadScopeItems(
  squad: SquadConfig,
  kind: "epic" | "feature",
  version: JiraVersion,
  endDate: string
): Promise<ReleaseScopeItem[]> {
  const base =
    kind === "epic"
      ? `project = EP AND issuetype = Epic AND "Monte Bravo Teams" = ${jqlQuote(squad.teamFieldValue)}`
      : `project = FT AND "Monte Bravo Teams" = ${jqlQuote(squad.teamFieldValue)}`;
  const name = jqlQuote(version.name);
  const [candidates, current] = await Promise.all([
    searchFresh(`${base} AND (fixVersion = ${name} OR fixVersion WAS ${name} DURING (${jqlQuote(version.startDate as string)}, ${jqlQuote(endDate)}))`),
    searchFresh(`${base} AND fixVersion = ${name}`),
  ]);
  const currentKeys = new Set(current.map((i) => i.key));

  const items: ReleaseScopeItem[] = [];
  // Changelog completo de cada item, no máximo 5 chamadas em paralelo
  for (let i = 0; i < candidates.length; i += HISTORY_PARALLEL) {
    const chunk = candidates.slice(i, i + HISTORY_PARALLEL);
    const histories = await Promise.all(chunk.map((c) => fetchFullHistories(c.key)));
    chunk.forEach((c, idx) =>
      items.push({ key: c.key, issueType: kind, status: c.status, created: c.created, inReleaseNow: currentKeys.has(c.key), histories: histories[idx] })
    );
  }
  return items;
}

async function buildCounts(squad: SquadConfig, version: JiraVersion, endMs: number, endDate: string) {
  const win: ReleaseWindow = { name: version.name, startMs: startOfDayBrtMs(version.startDate as string), endMs };
  const [epicItems, featureItems] = await Promise.all([
    loadScopeItems(squad, "epic", version, endDate),
    loadScopeItems(squad, "feature", version, endDate),
  ]);
  return { epics: countReleaseScope(epicItems, win), features: countReleaseScope(featureItems, win) };
}

function toResult(
  counts: { epics: ReleaseScopeCount; features: ReleaseScopeCount },
  version: JiraVersion,
  state: "active" | "closed",
  snapshotDate?: string
): ReleaseProgressResult {
  const deadline = version.releaseDate as string;
  return {
    ...counts,
    releaseName: version.name,
    deadline,
    state,
    releaseEndDate: deadline,
    snapshotDate,
    // Só a release vigente tem "ritmo" a cobrar
    riskInsight: state === "active" ? generateR2RiskInsight(counts.features, deadline, releaseNumberLabel(version.name)) : undefined,
  };
}

function releaseNumberLabel(name: string): string {
  return name.split(" - ")[0] || name;
}

/**
 * Progresso de uma release da squad.
 * - Vigente: calculado agora, direto no Jira (tempo real).
 * - Encerrada: snapshot do último dia da release, lido do S3. Na primeira leitura é reconstruído pelo changelog
 *   e gravado; o Jira não é mais consultado para ela (a menos que as datas da release mudem no Jira).
 * Retorna null se a release não existe no filtro.
 */
export async function getReleaseProgress(squad: SquadConfig, releaseName: string): Promise<ReleaseProgressResult | null> {
  const options = await listReleaseOptions();
  const option = options.find((o) => o.name === releaseName);
  if (!option) return null;
  const version: JiraVersion = { id: "", name: option.name, startDate: option.startDate, releaseDate: option.releaseDate, released: option.state === "closed" };

  if (option.state === "active") {
    const today = todayBrt();
    const counts = await buildCounts(squad, version, Date.now(), today);
    return toResult(counts, version, "active");
  }

  const key = releaseKeyOf(option.name);
  const saved = await loadRawReleaseSnapshot<ReleaseSnapshot>(squad.slug, key).catch(() => null);
  if (saved && saved.rule === RELEASE_SNAPSHOT_RULE && saved.startDate === option.startDate && saved.releaseDate === option.releaseDate && saved.releaseName === option.name) {
    return toResult({ epics: saved.epics, features: saved.features }, version, "closed", saved.releaseDate);
  }

  const counts = await buildCounts(squad, version, endOfDayBrtMs(option.releaseDate), option.releaseDate);
  const snapshot: ReleaseSnapshot = {
    rule: RELEASE_SNAPSHOT_RULE,
    releaseName: option.name,
    startDate: option.startDate,
    releaseDate: option.releaseDate,
    capturedAt: new Date().toISOString(),
    ...counts,
  };
  // Falha ao gravar não impede de mostrar o dado; tenta de novo na próxima leitura
  await saveRawReleaseSnapshot(squad.slug, key, snapshot).catch(() => undefined);
  return toResult(counts, version, "closed", option.releaseDate);
}
