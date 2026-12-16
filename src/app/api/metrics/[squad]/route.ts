import { NextRequest, NextResponse } from "next/server";
import { getSquad } from "@/services/squad-registry";
import { createDashboardAdapter } from "@/adapters/adapter-factory";
import { DataNotAvailableError } from "@/adapters/sprint-adapter-db";
import { NoClosedSprintsError } from "@/adapters/sprint-adapter";
import { loadRawMeta, loadRawPeriod } from "@/services/s3-raw-storage";
import { buildDashboardFromRaw } from "@/services/metrics-from-raw";
import { fetchAndSaveSprintPeriod, fetchAndSaveMonthPeriod, ensureWipAndR2, ensureCanceledSubtasks, ensureCompletedRule } from "@/services/s3-sync-on-demand";
import { resolveCapacitiesForPeriods } from "@/services/capacity-resolver";
import { getSquadDefaultHours } from "@/services/squad-team";
import { getMetricRuleVersions } from "@/services/metric-rules";

// Desabilitar cache do Next.js para esta rota (dados dinâmicos)
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ squad: string }> }
) {
  const { squad: slug } = await params;
  const squad = await getSquad(slug);

  if (!squad) {
    return NextResponse.json(
      { error: "SQUAD_NOT_FOUND", message: `Squad "${slug}" não encontrada.` },
      { status: 404 }
    );
  }

  // Ler filtros dos query params
  const sprintsParam = request.nextUrl.searchParams.get("sprints");
  const monthsParam = request.nextUrl.searchParams.get("months");
  const issueTypeParam = request.nextUrl.searchParams.get("issueType");
  let sprintIds = sprintsParam ? sprintsParam.split(",").map(Number).filter(Boolean) : undefined;
  // Sprints pedidas: só as da própria squad (sprint de outro projeto não conta). Sem Jira, mantém o pedido.
  if (sprintIds && sprintIds.length > 0 && squad.methodology === "sprint") {
    const { fetchClosedSprints } = await import("@/services/jira-sprints");
    const own = await fetchClosedSprints(squad.boardId, Number.MAX_SAFE_INTEGER).catch(() => null);
    if (own) {
      const ownIds = new Set(own.map((s) => s.id));
      const kept = sprintIds.filter((id) => ownIds.has(id));
      sprintIds = kept.length > 0 ? kept : undefined;
    }
  }
  const selectedMonths = monthsParam ? monthsParam.split(",").filter(Boolean) : undefined;
  const issueTypes = issueTypeParam ? issueTypeParam.split(",").filter(Boolean) : undefined;

  // Tentar S3 raw — buscar do Jira on-demand os períodos que estiverem faltando
  try {
    const rawMeta = await loadRawMeta(slug).catch(() => null);

    let periodIds: string[] = [];
    let sprintIdsToFetch: number[] = [];
    let monthsToFetch: string[] = [];

    if (squad.methodology === "sprint") {
      if (sprintIds && sprintIds.length > 0) {
        periodIds = sprintIds.map((id) => `sprint-${id}`);
        sprintIdsToFetch = sprintIds;
      } else {
        // Sempre consultar Jira para saber quais sprints estão concluídas (fonte da verdade)
        const { fetchClosedSprints } = await import("@/services/jira-sprints");
        // null = Jira indisponível (aí vale o que está salvo no S3); [] = a squad não tem sprint concluída própria
        const closedSprints = await fetchClosedSprints(squad.boardId, 3).catch(() => null);
        if (closedSprints && closedSprints.length > 0) {
          const latestIds = closedSprints.map((s) => s.id);
          periodIds = latestIds.map((id) => `sprint-${id}`);
          sprintIdsToFetch = latestIds;
        } else if (closedSprints) {
          return NextResponse.json(
            { error: "NO_CLOSED_SPRINTS", message: `A ${squad.name} ainda não tem sprints concluídas no board dela.` },
            { status: 404 }
          );
        } else if (rawMeta && rawMeta.sprintIds && rawMeta.sprintIds.length > 0) {
          periodIds = rawMeta.sprintIds.map((id) => `sprint-${id}`);
          sprintIdsToFetch = rawMeta.sprintIds;
        } else if (rawMeta && rawMeta.monthKeys && rawMeta.monthKeys.length > 0) {
          periodIds = rawMeta.monthKeys.map((m) => `month-${m}`);
          monthsToFetch = rawMeta.monthKeys;
        }
      }
    } else {
      if (selectedMonths && selectedMonths.length > 0) {
        periodIds = selectedMonths.map((m) => `month-${m}`);
        monthsToFetch = selectedMonths;
      } else if (rawMeta) {
        periodIds = rawMeta.monthKeys.map((m) => `month-${m}`);
        monthsToFetch = rawMeta.monthKeys;
      }
    }

    if (periodIds.length > 0) {
      const periodsRaw = await Promise.all(
        periodIds.map(async (id, idx) => {
          const existing = await loadRawPeriod(slug, id).catch(() => null);
          // Períodos antigos: completa as subtasks canceladas (Ocupação)
          if (existing) return ensureCanceledSubtasks(squad, id, await ensureCompletedRule(squad, id, existing));

          // Não existe no S3 — buscar do Jira e salvar
          if (sprintIdsToFetch[idx]) {
            return fetchAndSaveSprintPeriod(squad, sprintIdsToFetch[idx]);
          } else if (monthsToFetch[idx]) {
            return fetchAndSaveMonthPeriod(squad, monthsToFetch[idx]);
          }
          return null;
        })
      );

      const validPeriods = periodsRaw.filter(Boolean) as import("@/services/s3-raw-storage").RawPeriodData[];

      if (validPeriods.length > 0) {
        const [{ wipRaw, r2Raw }, capacityBySprintId, kanbanHoursPerDay, ruleVersions] = await Promise.all([
          ensureWipAndR2(squad),
          resolveCapacitiesForPeriods(squad, validPeriods),
          getSquadDefaultHours(squad.slug).catch(() => undefined),
          getMetricRuleVersions(),
        ]);
        const data = buildDashboardFromRaw(squad, validPeriods, wipRaw, r2Raw, issueTypes, { capacityBySprintId, kanbanHoursPerDay, ruleVersions });
        return NextResponse.json({ ...data, _source: "s3-raw" });
      }
    }
  } catch {
    // S3 indisponível — fallback para Jira
  }

  // Fallback: buscar direto do Jira (on-demand)
  try {
    const adapter = createDashboardAdapter(squad);

    const data =
      squad.methodology === "sprint"
        ? await adapter(squad, sprintIds, issueTypes)
        : await adapter(squad, selectedMonths, undefined, issueTypes);

    return NextResponse.json({ ...data, _source: "jira" });
  } catch (error) {
    if (error instanceof NoClosedSprintsError) {
      return NextResponse.json({ error: "NO_CLOSED_SPRINTS", message: error.message }, { status: 404 });
    }
    if (error instanceof DataNotAvailableError) {
      return NextResponse.json(
        { error: "NO_DATA_AVAILABLE", message: error.message, squadSlug: squad.slug },
        { status: 503 }
      );
    }

    console.error(`[API] Erro ao buscar métricas da squad ${slug}:`, error);

    const message =
      error instanceof Error ? error.message : "Erro interno desconhecido";

    return NextResponse.json(
      { error: "INTERNAL_ERROR", message },
      { status: 500 }
    );
  }
}
