/**
 * Sobe a hierarquia de issues do Jira (parent) a partir das chaves dadas e mostra tipo, projeto, status,
 * fixVersions e campos que parecem domínio. Só leitura.
 *   npx tsx --env-file=.env scripts/inspect-hierarchy.ts FT-1279,FT-1066
 */
import { getJiraClient } from "../src/services/jira-client";

type F = Record<string, any>;
(async () => {
  const client = getJiraClient();
  const fieldsMeta = await client.get<{ id: string; name: string }[]>("/rest/api/3/field");
  const nameOf = new Map(fieldsMeta.map((f) => [f.id, f.name]));
  const domainFields = fieldsMeta.filter((f) => /dom[ií]nio|domain|iniciativa|initiative|monte bravo teams|value stream/i.test(f.name));
  console.log("Campos candidatos:", domainFields.map((f) => `${f.id}=${f.name}`).join(" | "));
  for (const start of (process.argv[2] ?? "FT-1279").split(",")) {
    console.log(`\n### ${start}`);
    let key: string | undefined = start;
    let depth = 0;
    while (key && depth < 6) {
      const r: { key: string; fields: F } = await client.get<{ key: string; fields: F }>(`/rest/api/3/issue/${key}`, { fields: "*all" });
      const f: F = r.fields;
      const extras = domainFields
        .map((d) => [d.name, f[d.id]] as const)
        .filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0))
        .map(([n, v]) => `${n}=${JSON.stringify(Array.isArray(v) ? v.map((x: any) => x?.value ?? x?.name ?? x) : v?.value ?? v?.name ?? v).slice(0, 80)}`);
      console.log(`${"  ".repeat(depth)}${r.key} [${f.issuetype?.name}] proj=${f.project?.key} status=${f.status?.name} fixVersions=${(f.fixVersions ?? []).map((v: any) => v.name).join(";") || "-"} | ${String(f.summary).slice(0, 60)}`);
      if (extras.length) console.log(`${"  ".repeat(depth)}   ${extras.join(" · ")}`);
      key = f.parent?.key;
      depth++;
    }
  }
  void nameOf;
  process.exit(0);
})();
