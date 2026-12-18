import { notFound, redirect } from "next/navigation";
import { getSquad } from "@/services/squad-registry";
import { DataNotAvailableError } from "@/adapters/sprint-adapter-db";
import { NoClosedSprintsError } from "@/adapters/sprint-adapter";
import { getAuthSession } from "@/services/auth-session";
import { canViewApuracao, squadAccessLevel } from "@/lib/apuracao-access-rules";
import { fetchClosedSprints, fetchOpenSprints } from "@/services/jira-sprints";
import { getSprintNamer } from "@/services/sprint-display";
import { displaySprintName, releaseNumber, sprintReleaseShort } from "@/lib/sprint-name";

/** Primeira release cujas sprints aparecem no filtro (R2 em diante: R2, R3, R4…). */
const FIRST_FILTER_RELEASE = 2;
/** Sprints concluídas listadas no modal de Capacidade (além da vigente e da próxima) */
const CAPACITY_CLOSED_SPRINTS = 2;
import { loadDashboardData, DEFAULT_ISSUE_TYPES } from "@/services/dashboard-data";
import { ensureWipAndR2 } from "@/services/s3-sync-on-demand";
import { buildDashboardFromRaw } from "@/services/metrics-from-raw";
import KpiCards from "@/components/dashboard/KpiCards";
import CycleTimeChart from "@/components/dashboard/CycleTimeChart";
import ThroughputVsCycleTime from "@/components/dashboard/ThroughputVsCycleTime";
import ThroughputDonuts from "@/components/dashboard/ThroughputDonuts";
import FlowEfficiencyBars from "@/components/dashboard/FlowEfficiencyBars";
import WipAgingChart from "@/components/dashboard/WipAgingChart";
import SprintBurndown from "@/components/dashboard/SprintBurndown";
import ArrivalThroughputChart from "@/components/dashboard/ArrivalThroughputChart";
import UpstreamWipCard from "@/components/dashboard/UpstreamWipCard";
import FlowBoard from "@/components/dashboard/FlowBoard";
import BordoUpdateBar from "@/components/dashboard/BordoUpdateBar";
import { getBordoStatus } from "@/services/bordo-cache";
import { updatedLabel } from "@/lib/updated-label";
import SprintExecutive from "@/components/dashboard/SprintExecutive";
import LiveSprintMetrics from "@/components/dashboard/LiveSprintMetrics";
import OccupationBars from "@/components/dashboard/OccupationBars";
import ReleaseCalendarBar from "@/components/dashboard/ReleaseCalendarBar";
import SprintCapacityBar from "@/components/dashboard/SprintCapacityBar";
import { refreshReleaseSprints } from "@/services/release-calendar-sync";
import { fetchProjectVersions } from "@/services/jira-versions";
import { formatReleaseLabel } from "@/lib/release-calendar";
import { fetchBugCycleTimes, type BugCycleTimePeriod } from "@/services/bug-cycle-time";
import { getMetricRuleVersions } from "@/services/metric-rules";
import PercentilesBars from "@/components/dashboard/PercentilesBars";
import ForecastCards from "@/components/dashboard/ForecastCards";
import EvolutionTable from "@/components/dashboard/EvolutionTable";
import InsightsGrid from "@/components/dashboard/InsightsGrid";
import SpilloverDots from "@/components/dashboard/SpilloverDots";
import BugsQuality from "@/components/dashboard/BugsQuality";
import BugCycleTimeChart from "@/components/dashboard/BugCycleTimeChart";
import { hasQualityData, hasBugCycleTimeData } from "@/lib/quality-visibility";
import PeriodSelector, { type BordoFlow } from "@/components/dashboard/PeriodSelector";
import UpstreamSprintMetrics from "@/components/dashboard/UpstreamSprintMetrics";
import WidgetBoard from "@/components/dashboard/WidgetBoard";
import EmptyWidget from "@/components/dashboard/EmptyWidget";
import { resolveViewConfig } from "@/services/view-config";
import { firstEnabledTab, hiddenWidgetsOf } from "@/lib/view-config";
import type { BoardId, TabId } from "@/config/widgets";
import { kpiItemsFor } from "@/lib/kpi-visibility";
import ExportButton from "@/components/dashboard/ExportButton";
import AdminDashboardMenu from "@/components/dashboard/AdminDashboardMenu";
import ThemeToggle from "@/components/ui/ThemeToggle";
import SquadViewTabs from "@/components/dashboard/SquadViewTabs";
import ReleaseAssessmentView from "@/components/dashboard/ReleaseAssessmentView";
import { formatFullDate } from "@/lib/utils";

// Desabilitar cache do Next.js (dados dinâmicos com filtros)
export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ squad: string }>;
  searchParams: Promise<{ sprints?: string; months?: string; startDate?: string; endDate?: string; issueType?: string; view?: string; fluxo?: string }>;
}

export default async function DashboardPage({ params, searchParams }: PageProps) {
  const { squad: slug } = await params;
  const resolvedSearch = await searchParams;
  const squad = await getSquad(slug);
  if (!squad) notFound();

  // Verificar permissão do usuário para esta squad
  const session = await getAuthSession();
  if (!session) redirect("/login");
  const accessLevel = squadAccessLevel(session, slug);
  if (accessLevel === "none") {
    notFound(); // Sem permissão — tratar como não encontrado
  }
  // Telas e gráficos desta squad: template do modelo (Scrum ou Kanban) + ajustes da squad (Central Administrativa)
  const viewCfg = await resolveViewConfig(squad);
  const baseUrl = `/dashboard/${encodeURIComponent(slug)}`;
  // Lista "Acesso à Apuração": só a aba Apuração; qualquer outra visão volta para ela
  const apuracaoOnly = accessLevel === "apuracao";
  // A aba Apuração precisa da permissão da pessoa E de estar ligada para a squad
  const showApuracao = canViewApuracao(session, slug) && viewCfg.tabs.apuracao;
  // Só tem acesso à Apuração e ela está desligada nesta squad: não há o que mostrar (evita redirecionar em círculo)
  if (apuracaoOnly && !viewCfg.tabs.apuracao) notFound();
  // Apuração restrita: quem não é admin nem está na lista volta para a visão da squad
  if (resolvedSearch.view === "apuracao" && !showApuracao) redirect(`/dashboard/${encodeURIComponent(slug)}`);
  if (apuracaoOnly && resolvedSearch.view !== "apuracao") redirect(`/dashboard/${encodeURIComponent(slug)}?view=apuracao`);

  // Parse sprint IDs dos query params (se fornecidos)
  const requestedSprintIds = resolvedSearch.sprints
    ? resolvedSearch.sprints.split(",").map(Number).filter(Boolean)
    : undefined;

  // Parse months para Kanban (formato "YYYY-MM", separado por vírgula)
  const requestedMonths = resolvedSearch.months
    ? resolvedSearch.months.split(",").filter(Boolean)
    : undefined;

  // Parse issue type filter (multi-select, separado por vírgula)
  // Default: História, Task, Bug e Tech Debt sempre selecionados
  const issueTypeFilter = resolvedSearch.issueType
    ? resolvedSearch.issueType.split(",").filter(Boolean)
    : DEFAULT_ISSUE_TYPES;

  // Modo Design (?issueType=Design sozinho): opção "Design" do filtro de Tipos da Visão Geral (a aba Design saiu em 11/12/2026)
  const isDesignMode = issueTypeFilter.length === 1 && issueTypeFilter[0] === "Design";
  // Computador de Bordo (?view=bordo): sprint vigente em tempo real, só Engenharia
  const isBordo = resolvedSearch.view === "bordo" && !isDesignMode;
  // Resumo Executivo (?view=resumo): resumo da sprint vigente, Features priorizadas e Progresso da Release (tempo real)
  const isResumo = resolvedSearch.view === "resumo" && !isDesignMode;
  // Visões da sprint vigente (sem filtro de período)
  const isLive = isBordo || isResumo;
  // Filtro "Fluxo" do Computador de Bordo: Downstream (execução e entrega) é o padrão; Upstream = preparação e entrada
  const bordoFlow: BordoFlow = resolvedSearch.fluxo === "upstream" ? "upstream" : "downstream";
  // Tela da Visão Geral em uso (Engenharia ou Design) e os gráficos ocultos dela; o Big Number de cada gráfico some junto
  const overviewBoard: BoardId = isDesignMode ? "design" : "visao-geral";
  const overviewHidden = hiddenWidgetsOf(viewCfg, overviewBoard);
  // Aba desligada para esta squad (Central Administrativa → Telas e gráficos): a URL dela leva à primeira aba ligada
  const tabNow: TabId = isDesignMode ? "visao-geral" : resolvedSearch.view === "bordo" ? "bordo" : resolvedSearch.view === "resumo" ? "resumo" : resolvedSearch.view === "apuracao" ? "apuracao" : "visao-geral";
  if (!apuracaoOnly && !viewCfg.tabs[tabNow]) {
    const target = firstEnabledTab(viewCfg, showApuracao);
    if (!target) notFound();
    redirect(target === "visao-geral" ? baseUrl : `${baseUrl}?view=${target}`);
  }
  // Apuração (?view=apuracao): consolidado da release encerrada; não precisa montar a Visão Geral
  if (resolvedSearch.view === "apuracao") {
    return (
      <main className="min-h-screen p-4 lg:p-6">
        <div className="mx-auto">
          <div className="h-1 rounded mb-4" style={{ background: "linear-gradient(to right, var(--accent), var(--ds-color-primary-8))" }} />
          {/* Espaçamento padrão de 16px entre título, abas, filtro e Big Numbers (mesmo gap-4 dos cards) */}
          {/* Botões fora do fluxo: a linha tem a altura do título, então título → abas = 16px em todas as visões.
            Sem transform no grupo: transform prende os modais (position: fixed) dentro dele (bug do modal de Capacidade). */}
          <div className="relative">
            <h1 className="pr-32 text-xl font-medium" style={{ color: "var(--text-primary)" }}>{squad.name}</h1>
            <div className="no-print absolute inset-y-0 right-0 flex items-center gap-2"><ThemeToggle /></div>
          </div>
          <div className="mt-4 flex">
            <SquadViewTabs squadSlug={slug} active="apuracao" apuracaoOnly={apuracaoOnly} enabledTabs={viewCfg.tabs} />
          </div>
          <ReleaseAssessmentView squadSlug={slug} />
        </div>
      </main>
    );
  }

  // Buscar dados: S3 raw (com filtros server-side), fallback Jira on-demand
  // Mesma montagem de dados da exportação (PDF): ver src/services/dashboard-data.ts
  let data;
  // Squad sem sprint concluída, mas com sprint em andamento: só o Computador de Bordo (Visão Geral e Design apagadas)
  let noClosedSprints = false;
  try {
    data = await loadDashboardData(squad, { sprintIds: requestedSprintIds, months: requestedMonths, issueTypes: issueTypeFilter });
  } catch (error) {
    if (error instanceof NoClosedSprintsError && squad.methodology === "sprint" && viewCfg.tabs.bordo && (await fetchOpenSprints(squad.boardId).catch(() => ({ active: null }))).active) {
      // Regra: com sprint vigente, o Computador de Bordo já funciona (tempo real); a Visão Geral volta após a 1ª sprint concluída
      if (!isLive) redirect(`/dashboard/${encodeURIComponent(slug)}?view=bordo`);
      const { wipRaw, r2Raw } = await ensureWipAndR2(squad);
      data = buildDashboardFromRaw(squad, [], wipRaw, r2Raw, issueTypeFilter, { ruleVersions: await getMetricRuleVersions() });
      noClosedSprints = true;
    } else if (error instanceof NoClosedSprintsError) {
      // Squad sem sprint concluída no próprio board (ex.: squad nova). Sprints de outro projeto não contam.
      return (
        <main className="min-h-screen p-4 lg:p-6">
          <h1 className="text-lg font-semibold" style={{ color: "var(--ds-color-content-title)" }}>{squad.name}</h1>
          <div className="mx-auto flex flex-col items-center justify-center py-16">
            <div className="ds-card max-w-md p-8 text-center">
              <h2 className="mb-2 text-base font-semibold" style={{ color: "var(--ds-color-content-title)" }}>Ainda sem sprints concluídas</h2>
              <p className="text-sm" style={{ color: "var(--ds-color-content-body)" }}>
                A <strong>{squad.name}</strong> ainda não concluiu nenhuma sprint no board dela no Jira (projeto {squad.project}).
                As métricas aparecem aqui assim que a primeira sprint for concluída.
              </p>
              <p className="mt-2 text-xs" style={{ color: "var(--text-muted)" }}>
                Sprints de outros projetos que aparecem no board (por cards migrados) não contam para esta squad.
              </p>
            </div>
          </div>
        </main>
      );
    } else if (error instanceof DataNotAvailableError) {
      return (
        <main className="min-h-screen p-4 lg:p-6">
          <div className="mx-auto flex flex-col items-center justify-center py-20">
            <div className="rounded-lg border border-[color:var(--ds-color-container-border-alert)] bg-[var(--ds-color-input-surface)] p-8 text-center max-w-md">
              <h2 className="text-lg font-semibold text-[color:var(--ds-color-content-alert)] mb-2">
                Dados não disponíveis
              </h2>
              <p className="text-sm text-[color:var(--ds-color-content-body)]">
                A sincronização de dados para a squad <strong>{squad.name}</strong> ainda não foi concluída.
                Os dados estarão disponíveis assim que o processo de sync completar o primeiro ciclo.
              </p>
            </div>
          </div>
        </main>
      );
    }
    else throw error;
  }
  if (!data) notFound();

  // Sprints para o filtro (somente sprint squads). Regra: TODAS as sprints concluídas da R2 em diante
  // (R2, R3, R4…), sem limite de quantidade; R1 e sprints fora de release ficam de fora.
  // Release da sprint = a do nome; sem release no nome, a da data de início (mesma regra do nome exibido).
  const availableSprints = squad.methodology === "sprint"
    ? await (async () => {
        const [sprints, versions] = await Promise.all([
          fetchClosedSprints(squad.boardId, Number.MAX_SAFE_INTEGER).catch(() => []),
          fetchProjectVersions("EP").catch(() => []),
        ]);
        return sprints
          .map((sp) => {
            const rel = sprintReleaseShort(sp.name, sp.startDate, versions);
            return {
              id: sp.id,
              // Padrão "Sprint N - RN" (filtro de sprints, modal de Capacidade, Monte Carlo)
              name: displaySprintName(sp.name, sp.startDate, versions),
              startDate: sp.startDate,
              endDate: sp.completeDate || sp.endDate,
              releaseLabel: rel ? formatReleaseLabel(rel) : undefined,
              releaseShort: rel,
            };
          })
          .filter((sp) => (releaseNumber(sp.releaseShort) ?? 0) >= FIRST_FILTER_RELEASE);
      })()
    : [];

  // Sprints do modal de Capacidade (só admin): vigente, próxima e as 2 últimas concluídas (mais recente primeiro).
  // Vigente e próxima aceitam ajuste por integrante; as concluídas, o formato antigo.
  const capacitySprints = squad.methodology === "sprint" && session.isAdmin
    ? await (async () => {
        const [open, name] = await Promise.all([
          fetchOpenSprints(squad.boardId).catch(() => ({ active: null, next: null })),
          getSprintNamer(),
        ]);
        const openOptions = [open.active, open.next]
          .filter((s): s is NonNullable<typeof s> => !!s)
          .map((s) => ({ id: s.id, name: name(s.name, s.startDate ?? new Date().toISOString()), state: s.state, startDate: s.startDate, endDate: s.endDate }));
        const closed = availableSprints
          .slice(0, CAPACITY_CLOSED_SPRINTS)
          .map((s) => ({ id: s.id, name: s.name, state: "closed" as const, startDate: s.startDate, endDate: s.endDate, releaseLabel: s.releaseShort }));
        return [...openOptions, ...closed];
      })()
    : [];
  // Gerar meses disponíveis (tanto para kanban quanto para sprint squads sem sprints concluídas)
  const availableMonths = generateAvailableMonths(6);

  // Meses atualmente selecionados (default: últimos 3 via data.periods)
  const currentMonths = requestedMonths || data.periods.map((p) => {
    // Extrair "YYYY-MM" do startDate do período
    return p.startDate.slice(0, 7);
  });

  const currentSprintIds = data.periods
    .filter((p) => p.type === "sprint" && p.id)
    .map((p) => p.id as number);

  // Pessoas da sprint mais recente: vem da Ocupação já resolvida (integrantes com % > 0 ou o formato antigo)
  const lastOccupation = data.periodMetrics[data.periodMetrics.length - 1]?.occupation;
  const displayTeamSize = lastOccupation?.headcount ?? squad.teamSize;

  const periodDates = data.periods.length > 0
    ? `Período Apurado: ${formatFullDate(data.periods[0].startDate)} a ${formatFullDate(data.periods[data.periods.length - 1].endDate)}`
    : "";

  const remaining = data.r2Progress.epics.total + data.r2Progress.features.total
    - data.r2Progress.epics.done - data.r2Progress.features.done;

  // Tipos de issue disponíveis (sem Design — Design só via submenu Design da sidebar)
  // Calendário da Release (Visão Geral): estado ATUAL das sprints direto no Jira (início/conclusão feitos entre dois Updates)
  if (!isLive && data.releaseCalendar && squad.methodology === "sprint") {
    const live = await refreshReleaseSprints(squad, data.releaseCalendar);
    if (live && (live.length > 0 || data.releaseCalendar.sprints.length === 0)) {
      data.releaseCalendar = { ...data.releaseCalendar, sprints: live };
    }
  }
  // Cycle Time de correção de bugs e sub-bugs (Visão Geral; changelogs reais, cache de 1h); falha não derruba o dashboard
  let bugCycleTimes: BugCycleTimePeriod[] = [];
  if (!isLive) {
    try {
      bugCycleTimes = await fetchBugCycleTimes(data.bugsQuality);
    } catch {
      bugCycleTimes = [];
    }
  }
  const allIssueTypes = ["História", "Bug", "Tech Debt", "Task", "Kaizen", "Spike"];
  const issueTypeParam = issueTypeFilter.length > 0 ? issueTypeFilter.join(",") : undefined;
  // Vazão do Downstream nas sprints concluídas da tela (3 últimas por padrão): base da cobertura do Estoque pronto do Upstream
  // Kanban: não há sprint; as janelas são mensais e a última é o mês corrente (ainda aberto). Os meses fechados fazem o papel
  // das sprints concluídas (referência e cobertura do Estoque pronto).
  const isKanbanSquad = squad.methodology === "kanban";
  const closedPeriods = isKanbanSquad ? data.periodMetrics.slice(0, -1) : data.periodMetrics.filter((p) => p.period.id !== undefined);
  const closedSprintThroughput = closedPeriods.map((p) => p.throughput.total);
  // Referência do Computador de Bordo: última sprint fechada
  const lastClosed = isKanbanSquad ? closedPeriods[closedPeriods.length - 1] : data.periodMetrics[data.periodMetrics.length - 1];
  const liveReference = lastClosed
    ? {
        name: lastClosed.period.shortName,
        cycleTimeP85: lastClosed.cycleTime.p85,
        throughput: lastClosed.throughput.total,
        flowEfficiency: lastClosed.flowEfficiency.issues.length > 0 ? Math.round(lastClosed.flowEfficiency.efficiency) : null,
      }
    : undefined;

  return (
    <main className="min-h-screen p-4 lg:p-6">
      <div className="mx-auto">
        {/* Header */}
        <div className="h-1 rounded mb-4" style={{ background: "linear-gradient(to right, var(--accent), var(--ds-color-primary-8))" }} />
        {/* Botões fora do fluxo: a linha tem a altura do título, então título → abas = 16px em todas as visões.
            Sem transform no grupo: transform prende os modais (position: fixed) dentro dele (bug do modal de Capacidade). */}
        <div className="relative">
          <h1 className="pr-64 text-xl font-medium" style={{ color: "var(--text-primary)" }}>
            {squad.name}
          </h1>
          <div className="no-print absolute inset-y-0 right-0 flex items-center gap-2">
            {session.isAdmin && (
              <AdminDashboardMenu squad={slug} teamSize={displayTeamSize} availableSprints={availableSprints} capacitySprints={capacitySprints} />
            )}
            <ThemeToggle />
          </div>
        </div>

        {/* Espaçamento padrão de 16px entre blocos (título, abas, filtros, conteúdo), o mesmo gap-4 dos cards.
            Textos de apoio (período apurado, última atualização) ficam a 8px do bloco a que pertencem. */}
        <div className="mt-4 flex">
          <SquadViewTabs squadSlug={slug} active={isBordo ? "bordo" : isResumo ? "resumo" : "overview"} sprints={resolvedSearch.sprints} months={resolvedSearch.months} onlyBordo={noClosedSprints} showApuracao={showApuracao} enabledTabs={viewCfg.tabs} />
        </div>
        {(!isLive || noClosedSprints) && (
        <div className="mt-4">
          {!isLive && <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{periodDates}</p>}
          {noClosedSprints && (
            <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
              A {squad.name} ainda não concluiu nenhuma sprint no board dela: a Visão Geral fica disponível após a primeira sprint concluída.
            </p>
          )}
        </div>
        )}
        <div className={`${!isLive || noClosedSprints ? "mt-2" : "mt-4"} no-print`}>
          <PeriodSelector
            methodology={squad.methodology}
            availableSprints={availableSprints}
            currentSprintIds={currentSprintIds}
            availableMonths={availableMonths}
            currentMonths={currentMonths}
            availableIssueTypes={allIssueTypes}
            designOption={!isLive}
            currentIssueTypes={issueTypeFilter}
            showPeriod={!isLive}
            flow={isBordo ? bordoFlow : undefined}
          />
        </div>

        {isLive ? (
          <>
            {/* Dados da sprint vigente, atualizados a cada 10 min no servidor (ou no "Update") */}
            <div className="mt-4">
              <BordoUpdateBar squadSlug={slug} />
            </div>
            {isResumo ? (
              // Resumo Executivo: resumo da sprint vigente, Features priorizadas e Progresso da Release (primeira leitura do fórum)
              <div className="mt-4">
                <WidgetBoard
                  board="resumo-executivo"
                  hidden={hiddenWidgetsOf(viewCfg, "resumo-executivo")}
                  nodes={{ "executive-summary": <SprintExecutive squadSlug={slug} issueType={issueTypeParam} releaseProgress={data.r2Progress} /> }}
                />
              </div>
            ) : bordoFlow === "upstream" ? (
              // Upstream: preparação e entrada de trabalho. Big numbers do ciclo do PM no topo (mesmo modelo do Downstream)
              <div className="mt-4">
                <WidgetBoard
                  board="bordo-upstream"
                  hidden={hiddenWidgetsOf(viewCfg, "bordo-upstream")}
                  nodes={{
                    "upstream-metrics": <UpstreamSprintMetrics squadSlug={slug} issueType={issueTypeParam} closedSprintThroughput={closedSprintThroughput} />,
                    "upstream-wip": <UpstreamWipCard squadSlug={slug} issueType={issueTypeParam} percentiles={data.percentiles} />,
                    "arrival-throughput": (
                      <ArrivalThroughputChart
                        squadSlug={slug}
                        issueType={issueTypeParam}
                        closedThroughput={data.periodMetrics
                          .filter((p) => p.period.id !== undefined)
                          .map((p) => ({ id: p.period.id as number, throughput: p.throughput.total }))}
                      />
                    ),
                    // CFD com os status do Upstream já selecionados e, abaixo, o Funil do Upstream
                    "cfd-funnel": <FlowBoard squadSlug={slug} issueType={issueTypeParam} flow="upstream" />,
                  }}
                />
              </div>
            ) : (
              // Downstream: execução e entrega de trabalho
              <div className="mt-4">
                <WidgetBoard
                  board="bordo-downstream"
                  hidden={hiddenWidgetsOf(viewCfg, "bordo-downstream")}
                  nodes={{
                    "sprint-metrics": <LiveSprintMetrics squadSlug={slug} issueType={issueTypeParam} reference={liveReference} />,
                    "sprint-capacity": <SprintCapacityBar squadSlug={slug} issueType={issueTypeParam} />,
                    "wip-aging": data.wipAging ? (
                      <WipAgingChart wipAging={data.wipAging} percentiles={data.percentiles} badge={updatedLabel(getBordoStatus(slug).squad.updatedAt ?? new Date().toISOString())} />
                    ) : (
                      <div className="theme-section flex items-center justify-center">
                        <p className="text-[11px] t-muted">Nenhum item em andamento no momento.</p>
                      </div>
                    ),
                    burndown: <SprintBurndown squadSlug={slug} issueType={issueTypeParam} />,
                    // CFD com os status do Downstream já selecionados (sem o Funil, que é do Upstream)
                    cfd: <FlowBoard squadSlug={slug} issueType={issueTypeParam} flow="downstream" />,
                  }}
                />
              </div>
            )}
          </>
        ) : (
          <>
            {/* Última atualização + alerta de dados históricos */}
            <p className="mt-2 text-[9px]" style={{ color: "var(--text-muted)" }}>
              Última atualização: {new Date(data.generatedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}
            </p>
            {data.isHistoricalFallback && (
              <div className="mt-2 rounded-md bg-[color-mix(in_srgb,var(--ds-color-content-alert)_12%,transparent)] px-3 py-2 text-[10px] text-[color:var(--ds-color-content-alert)] flex items-center gap-2">
                <span>⚠️</span>
                <span>Alguns dados foram buscados diretamente do Jira (período anterior a 3 meses). Isso pode ter impactado o tempo de carregamento.</span>
              </div>
            )}
            {/* Visão Geral: gráficos como itens independentes; o motor de layout arruma sem deixar buraco */}
            <div className="mt-4">
              <WidgetBoard
                board={overviewBoard}
                hidden={overviewHidden}
                nodes={{
                  // Calendário da Release (sprints da release ativa; estado atual do Jira)
                  "release-calendar": data.releaseCalendar ? <ReleaseCalendarBar calendar={data.releaseCalendar} /> : null,
                  // Big Numbers: cada um acompanha o gráfico dele; sem nenhum Big Number visível, o bloco some
                  kpis:
                    kpiItemsFor(data.kpis, isDesignMode, overviewHidden).length > 0 ? (
                      <KpiCards kpis={data.kpis} squad={slug} availableSprints={availableSprints} isDesignMode={isDesignMode} hiddenWidgets={overviewHidden} />
                    ) : null,
                  "cycle-time": <CycleTimeChart periodMetrics={data.periodMetrics} stakeholderNote={data.stakeholderNote} kanban={isKanbanSquad} />,
                  "throughput-vs-cycle-time": <ThroughputVsCycleTime periodMetrics={data.periodMetrics} />,
                  "throughput-donuts": <ThroughputDonuts periodMetrics={data.periodMetrics} />,
                  occupation: <OccupationBars periodMetrics={data.periodMetrics} teamSize={displayTeamSize} />,
                  "flow-efficiency": <FlowEfficiencyBars periodMetrics={data.periodMetrics} kanban={isKanbanSquad} />,
                  // Transbordo só existe em squad de sprint; no Kanban ligado mostra o aviso
                  spillover:
                    squad.methodology === "sprint" ? (
                      <SpilloverDots periodMetrics={data.periodMetrics} />
                    ) : (
                      <EmptyWidget title="Transbordo" message="Sem dados: o Transbordo só existe em squad de sprint." />
                    ),
                  // Qualidade e Cycle Time de correção somem quando não há dado (regra do responsável)
                  quality: hasQualityData(data.bugsQuality) ? <BugsQuality data={data.bugsQuality} /> : null,
                  "bug-cycle-time": hasBugCycleTimeData(bugCycleTimes) ? <BugCycleTimeChart data={bugCycleTimes} kanban={isKanbanSquad} /> : null,
                  percentiles: <PercentilesBars {...data.percentiles} />,
                  forecast: <ForecastCards forecast={data.forecast} />,
                  "evolution-table": <EvolutionTable evolution={data.evolution} periods={data.periods} />,
                  "wip-aging": data.wipAging ? (
                    <WipAgingChart wipAging={data.wipAging} />
                  ) : (
                    <div className="theme-section flex items-center justify-center py-6">
                      <p className="text-[11px] t-muted">Nenhum item Design em andamento</p>
                    </div>
                  ),
                  // Insights (em Design mode, filtrar insights irrelevantes)
                  insights: (
                    <InsightsGrid
                      insights={isDesignMode
                        ? data.insights.filter((i) => !i.title.match(/R[23]|Feature|Release|Épico|Eficiência|eficiência|gargalo|Ocupação|ocupação/i))
                        : data.insights}
                    />
                  ),
                }}
              />
            </div>
          </>
        )}      </div>
    </main>
  );
}

/**
 * Gera lista de meses disponíveis para seleção (Kanban).
 * Retorna últimos N meses no formato { value: "YYYY-MM", label: "Mai/26" }.
 */
function generateAvailableMonths(count: number): { value: string; label: string }[] {
  const monthNames = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
  const today = new Date();
  const months: { value: string; label: string }[] = [];

  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    const year = d.getFullYear();
    const month = d.getMonth();
    const value = `${year}-${String(month + 1).padStart(2, "0")}`;
    const label = `${monthNames[month]}/${String(year).slice(2)}`;
    months.push({ value, label });
  }

  return months;
}
