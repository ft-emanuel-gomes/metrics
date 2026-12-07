/**
 * Squad sem sprint concluída: confere a sprint vigente e monta os dados do Computador de Bordo sem períodos.
 * Só leitura (ensureWipAndR2 grava o WIP/R2 da squad no S3 local, como a página faz).
 *   npx tsx --env-file=.env scripts/check-bordo-sem-sprint.ts fundos
 */
import { getSquad, listSquads } from "../src/services/squad-registry";
import { fetchClosedSprints, fetchOpenSprints } from "../src/services/jira-sprints";
import { ensureWipAndR2 } from "../src/services/s3-sync-on-demand";
import { buildDashboardFromRaw } from "../src/services/metrics-from-raw";
import { DEFAULT_ISSUE_TYPES } from "../src/services/dashboard-data";

(async () => {
  const slug = process.argv[2];
  const squad = slug ? await getSquad(slug) : null;
  if (!squad) {
    console.log("squads:", (await listSquads()).map((s) => s.slug).join(", "));
    process.exit(0);
  }
  const [closed, open] = await Promise.all([fetchClosedSprints(squad.boardId, 3), fetchOpenSprints(squad.boardId)]);
  console.log(`${squad.name} (${squad.project}, board ${squad.boardId}): concluídas ${closed.length} | vigente: ${open.active?.name ?? "(nenhuma)"} | próxima: ${open.next?.name ?? "-"}`);
  const { wipRaw, r2Raw } = await ensureWipAndR2(squad);
  const data = buildDashboardFromRaw(squad, [], wipRaw, r2Raw, DEFAULT_ISSUE_TYPES);
  console.log(`dados do Bordo: release ${data.r2Progress.releaseName} (Épicos ${data.r2Progress.epics.total}, Features ${data.r2Progress.features.total}) | WIP ${data.wipAging ? "sim" : "não"} | períodos ${data.periods.length}`);
  process.exit(0);
})();
