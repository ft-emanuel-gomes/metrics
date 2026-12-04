/**
 * Compromisso da Release por Domínio de Negócio (tempo real, cache de 5 min). Regra em src/metrics/release-commitment.ts.
 * - Release vigente: a mesma do Progresso da Release (findActiveRelease nas versions do projeto EP).
 * - Itens priorizados: Épicos (EP) e Features (FT) da squad ("Monte Bravo Teams") com fixVersion = release vigente.
 * - Hierarquia (Feature → Épico → Iniciativa → Domínio) lida pelo campo parent, também para as Features da sprint
 *   (coluna "Domínio de Negócio"), mesmo que não estejam na release.
 */
import type { SquadConfig } from "@/config/squads";
import { getCacheManager } from "@/cache/cache-manager";
import { hashString } from "@/lib/utils";
import { buildDomainCommitments, hierarchyTypeOf, type DomainCommitment, type HierarchyNode, type ReleaseItem } from "@/metrics/release-commitment";
import { ancestorOfType } from "@/metrics/release-commitment";
import { searchAll, type RawSearchIssue } from "./jira-burndown";
import { fetchProjectVersions, findActiveRelease } from "./jira-versions";

const CACHE_TTL = 300;
const KEYS_PER_QUERY = 80;
const FIELDS = ["summary", "status", "issuetype", "parent"];

export interface ReleaseCommitmentResult {
  releaseName: string;
  /** Domínio de cada Feature pedida (featureKey → domínio); sem domínio no Jira, ausente */
  domainOfFeature: Record<string, { key: string; title: string }>;
  /** Compromisso da release por domínio (só domínios com itens na release) */
  domains: Record<string, DomainCommitment>;
}

const toNode = (r: RawSearchIssue): HierarchyNode => ({
  key: r.key,
  type: hierarchyTypeOf(r.fields.issuetype?.name),
  title: r.fields.summary ?? r.key,
  status: r.fields.status?.name ?? "",
  parentKey: r.fields.parent?.key ?? null,
});

/** Busca as issues pelas chaves e sobe pelos pais até o topo (no máximo 5 níveis). */
async function loadHierarchy(startKeys: string[], nodes: Map<string, HierarchyNode>): Promise<void> {
  let pending = startKeys.filter((k) => !nodes.has(k));
  for (let level = 0; pending.length > 0 && level < 5; level++) {
    const found: HierarchyNode[] = [];
    for (let i = 0; i < pending.length; i += KEYS_PER_QUERY) {
      const chunk = pending.slice(i, i + KEYS_PER_QUERY).join(",");
      for (const r of await searchAll(`key in (${chunk})`, FIELDS, false)) found.push(toNode(r));
    }
    for (const n of found) nodes.set(n.key, n);
    pending = [...new Set(found.map((n) => n.parentKey).filter((k): k is string => !!k && !nodes.has(k)))];
  }
}

export async function fetchReleaseCommitment(squad: SquadConfig, featureKeys: string[]): Promise<ReleaseCommitmentResult | null> {
  const release = findActiveRelease(await fetchProjectVersions("EP"));
  if (!release || !squad.teamFieldValue) return null;
  const cache = getCacheManager();
  const cacheKey = `release-commitment:${squad.slug}:${hashString(release.name + "|" + [...featureKeys].sort().join(","))}`;
  const cached = cache.get<ReleaseCommitmentResult>(cacheKey);
  if (cached) return cached;

  const team = squad.teamFieldValue.replace(/"/g, '\\"');
  const version = release.name.replace(/"/g, '\\"');
  const [epics, features] = await Promise.all([
    searchAll(`project = EP AND issuetype = Epic AND fixVersion = "${version}" AND "Monte Bravo Teams" = "${team}"`, FIELDS, false),
    searchAll(`project = FT AND fixVersion = "${version}" AND "Monte Bravo Teams" = "${team}"`, FIELDS, false),
  ]);
  const nodes = new Map<string, HierarchyNode>();
  for (const r of [...epics, ...features]) nodes.set(r.key, toNode(r));
  // Pais dos itens da release e a cadeia das Features da sprint (para a coluna Domínio)
  await loadHierarchy([...new Set([...[...nodes.values()].map((n) => n.parentKey).filter((k): k is string => !!k), ...featureKeys])], nodes);

  const items: ReleaseItem[] = [
    ...epics.map((r) => ({ key: r.key, type: "epic" as const, status: r.fields.status?.name ?? "" })),
    ...features.map((r) => ({ key: r.key, type: "feature" as const, status: r.fields.status?.name ?? "" })),
  ];
  const domains = Object.fromEntries(buildDomainCommitments(items, nodes));
  const domainOfFeature: ReleaseCommitmentResult["domainOfFeature"] = {};
  for (const k of featureKeys) {
    const d = ancestorOfType(k, "domain", nodes);
    if (d) domainOfFeature[k] = { key: d.key, title: d.title };
  }
  const result: ReleaseCommitmentResult = { releaseName: release.name, domainOfFeature, domains };
  cache.set(cacheKey, result, CACHE_TTL);
  return result;
}
