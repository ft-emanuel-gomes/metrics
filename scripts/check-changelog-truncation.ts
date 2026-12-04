/**
 * Changelog inline da busca (search/jql + expand=changelog) × changelog completo (/issue/{key}/changelog).
 * Mostra quantas transições de status a busca devolve contra o total real. Só leitura.
 *   npx tsx --env-file=.env scripts/check-changelog-truncation.ts BK-1212,BK-998,BK-981
 */
import { getJiraClient } from "../src/services/jira-client";
import { fetchChangelog } from "../src/services/jira-changelog";
import { getSquad } from "../src/services/squad-registry";
import { loadDashboardData } from "../src/services/dashboard-data";

type Raw = { key: string; changelog?: { histories: { created: string; items: { field: string }[] }[]; total?: number; maxResults?: number } };

(async () => {
  const keys = (process.argv[2] ?? "BK-1212").split(",");
  const client = getJiraClient();
  const res = await client.post<{ issues: Raw[] }>("/rest/api/3/search/jql", { jql: `key in (${keys.join(",")})`, fields: ["status"], expand: "changelog", maxResults: 50 });
  for (const r of res.issues) {
    const inlineHist = r.changelog?.histories ?? [];
    const inlineStatus = inlineHist.flatMap((h) => h.items.filter((i) => i.field === "status")).length;
    const full = await fetchChangelog(r.key);
    console.log(`${r.key}: inline ${inlineHist.length} históricos (total informado ${r.changelog?.total ?? "?"}, maxResults ${r.changelog?.maxResults ?? "?"}), ${inlineStatus} transições de status | completo: ${full.length} transições de status; primeira: ${full[0] ? `${full[0].fromStatus} → ${full[0].toStatus}` : "-"}`);
  }
  // O que a Visão Geral mostra para a Banking
  const squad = (await getSquad("custodia"))!;
  const data = await loadDashboardData(squad);
  for (const p of data.periodMetrics) {
    console.log(`VG ${p.period.shortName}: Vazão ${p.throughput.total} | CT P85 ${p.cycleTime.p85}d (${p.cycleTime.issueCount} cards com CT) | dias: ${p.cycleTime.issues.map((i) => `${i.key}=${i.days}`).join(", ")}`);
  }
  process.exit(0);
})();
