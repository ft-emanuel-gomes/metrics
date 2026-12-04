/**
 * Compromisso da Release por Domínio de Negócio (Resumo executivo), regra de negócio de 03/12/2026.
 *
 * Hierarquia no Jira: Feature (FT) → Épico (EP) → Iniciativa (IN) → Domínio (DM).
 * O progresso do domínio NÃO olha tudo o que está abaixo dele: só o que foi priorizado na release vigente.
 * - Épicos e Features: os da squad ("Monte Bravo Teams") com fixVersion = release vigente.
 * - Iniciativa: entra se tiver pelo menos um Épico ou Feature na release (Iniciativas não têm fixVersion no Jira);
 *   conta como concluída quando TODOS os itens dela na release estiverem concluídos.
 * - Cancelado/Rejeitado ficam fora da conta.
 * - Avanço (regra de 04/12/2026) = SÓ as Features: Features do domínio na release concluídas ÷ Features do domínio na
 *   release. Iniciativas e Épicos continuam contados em byType (informativo), mas não entram no percentual.
 */

export type HierarchyType = "feature" | "epic" | "initiative" | "domain" | "other";

export interface HierarchyNode {
  key: string;
  type: HierarchyType;
  title: string;
  status: string;
  parentKey: string | null;
}

export interface ReleaseItem {
  key: string;
  type: "feature" | "epic";
  status: string;
}

export interface DomainCommitment {
  key: string;
  title: string;
  total: number;
  done: number;
  pct: number;
  byType: Record<"initiative" | "epic" | "feature", { total: number; done: number }>;
}

const DONE = new Set(["Concluído", "Done", "Closed", "Finalizado"]);
const CANCELED = new Set(["Cancelado", "CANCELADO", "Rejeitado"]);

const TYPE_NAMES: Record<string, HierarchyType> = {
  feature: "feature",
  epic: "epic",
  "épico": "epic",
  initiative: "initiative",
  iniciativa: "initiative",
  domain: "domain",
  "domínio": "domain",
  dominio: "domain",
};

/** Tipo da issue no Jira → nível da hierarquia (nomes em inglês ou português). */
export function hierarchyTypeOf(issueTypeName: string | undefined): HierarchyType {
  return TYPE_NAMES[(issueTypeName ?? "").trim().toLowerCase()] ?? "other";
}

/** Sobe a hierarquia até achar um nó do tipo pedido (limite de 6 níveis, contra ciclo). */
export function ancestorOfType(key: string, type: HierarchyType, nodes: Map<string, HierarchyNode>): HierarchyNode | null {
  let cur = nodes.get(key);
  for (let i = 0; cur && i < 6; i++) {
    if (cur.type === type) return cur;
    cur = cur.parentKey ? nodes.get(cur.parentKey) : undefined;
  }
  return null;
}

export function buildDomainCommitments(items: ReleaseItem[], nodes: Map<string, HierarchyNode>): Map<string, DomainCommitment> {
  const out = new Map<string, DomainCommitment>();
  const initiatives = new Map<string, { domainKey: string; done: boolean }>();
  const get = (d: HierarchyNode) => {
    let c = out.get(d.key);
    if (!c) {
      c = { key: d.key, title: d.title, total: 0, done: 0, pct: 0, byType: { initiative: { total: 0, done: 0 }, epic: { total: 0, done: 0 }, feature: { total: 0, done: 0 } } };
      out.set(d.key, c);
    }
    return c;
  };
  for (const item of items) {
    if (CANCELED.has(item.status)) continue;
    const domain = ancestorOfType(item.key, "domain", nodes);
    if (!domain) continue;
    const c = get(domain);
    const isDone = DONE.has(item.status);
    c.byType[item.type].total++;
    if (isDone) c.byType[item.type].done++;
    const ini = ancestorOfType(item.key, "initiative", nodes);
    if (ini) {
      const cur = initiatives.get(ini.key) ?? { domainKey: domain.key, done: true };
      cur.done = cur.done && isDone;
      initiatives.set(ini.key, cur);
    }
  }
  for (const ini of initiatives.values()) {
    const c = out.get(ini.domainKey)!;
    c.byType.initiative.total++;
    if (ini.done) c.byType.initiative.done++;
  }
  for (const c of out.values()) {
    c.total = c.byType.feature.total;
    c.done = c.byType.feature.done;
    c.pct = c.total > 0 ? Math.round((c.done / c.total) * 100) : 0;
  }
  return out;
}
