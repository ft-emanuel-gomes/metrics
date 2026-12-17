"use client";
/**
 * Big numbers do Upstream (Computador de Bordo, Fluxo = Upstream), no mesmo modelo dos big numbers do Downstream:
 * - Cycle Time P85 do PM: de Business Definition até liberar o card para Refinamento Técnico (cards liberados na sprint).
 * - Vazão: cards liberados para Refinamento Técnico na sprint vigente (base do que entra na sprint seguinte).
 * - Estoque pronto: cards em Selecionado para Desenvolvimento agora e quantas sprints cobrem, pela MEDIANA da vazão do
 *   Downstream: 3 últimas sprints concluídas + a vigente, que entra depois de 50% dos dias (mesma regra do T-Shirt).
 * Regras em src/metrics/upstream-big-numbers.ts.
 */
import { useCallback, useEffect, useState } from "react";
import type { UpstreamBigNumbers } from "@/services/upstream-big-numbers";
import { downstreamMedianThroughput, stockCoverage } from "@/metrics/upstream-big-numbers";
import { useChartTheme } from "@/lib/use-chart-theme";
import { updatedLabel, useBordoVersion } from "@/lib/use-bordo-refresh";
import { Card, typeColor } from "./LiveSprintMetrics";

const REFRESH_MS = 5 * 60 * 1000;
const TZ = "America/Sao_Paulo";
const fmtDayMonth = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: TZ });
const fmt1 = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

interface Props {
  squadSlug: string;
  issueType?: string;
  /** Vazão do Downstream em cada sprint concluída da tela (3 últimas), base da cobertura do estoque */
  closedSprintThroughput: number[];
}

export default function UpstreamSprintMetrics({ squadSlug, issueType, closedSprintThroughput }: Props) {
  const t = useChartTheme();
  const [data, setData] = useState<UpstreamBigNumbers | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "empty" | "error">("loading");
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [downstreamCurrent, setDownstreamCurrent] = useState<{ throughput: number; startDate: string; endDate: string; name: string } | null>(null);
  const bordoVersion = useBordoVersion(squadSlug);

  const load = useCallback(async () => {
    try {
      const qs = issueType ? `?issueType=${encodeURIComponent(issueType)}` : "";
      const res = await fetch(`/api/upstream-live/${squadSlug}${qs}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || "erro");
      if (!json.live) {
        setData(null);
        setState("empty");
        return;
      }
      setData(json.live as UpstreamBigNumbers);
      setUpdatedAt(json.updatedAt ?? null);
      setDownstreamCurrent(json.downstreamCurrent ?? null);
      setState("ok");
    } catch {
      setState("error");
    }
    // bordoVersion: recarrega no "Update" do Computador de Bordo
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [squadSlug, issueType, bordoVersion]);

  useEffect(() => {
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);

  // Squad Kanban não tem sprint: Cycle Time do PM e Vazão valem para o mês vigente (regra de 18/12/2026)
  const isWindow = data?.kind === "window";
  const header = (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-[11px] font-bold uppercase tracking-wide t-secondary">Upstream — {isWindow ? "período vigente" : "sprint vigente"}{data ? ` — ${data.sprint.name}` : ""}</h2>
        <p className="mt-0.5 text-xs" style={{ color: "var(--text-secondary)" }}>
          {data ? `${fmtDayMonth(data.sprint.startDate)} a ${fmtDayMonth(data.sprint.endDate)} · ` : ""}
          ciclo do PM: de Business Definition até liberar o card para Refinamento Técnico
        </p>
      </div>
      <span className="rounded-full px-2.5 py-1 text-[10px] font-semibold" style={{ background: "var(--ds-color-feedback-primary-surface)", color: "var(--ds-color-feedback-primary-label)" }}>
        {updatedLabel(updatedAt)}
      </span>
    </div>
  );

  if (state !== "ok" || !data) {
    return (
      <section aria-label="Indicadores do Upstream na sprint vigente">
        {header}
        <div className="theme-section py-6 text-center text-[12px] t-muted">
          {state === "loading" && "Buscando o Upstream no Jira…"}
          {state === "empty" && "Nenhuma sprint ativa ou planejada no Jira."}
          {state === "error" && (
            <>
              Não foi possível buscar os indicadores do Upstream.{" "}
              <button onClick={() => { setState("loading"); load(); }} className="underline" style={{ color: "var(--ds-color-content-primary)" }}>
                Tentar de novo
              </button>
            </>
          )}
        </div>
      </section>
    );
  }

  const notStarted = data.state === "future" ? `Aguardando start da sprint (prevista para ${fmtDayMonth(data.sprint.startDate)})` : undefined;
  const noHandoffs = data.state === "active" && data.throughput.total === 0 ? "Aguardando as primeiras liberações para Refinamento Técnico" : undefined;
  const waiting = notStarted || noHandoffs;
  const ref = data.reference;
  const refLine = (text: string) => <p className="text-[11px] t-muted">{ref ? `${ref.name} fechou com ${text}` : ""}</p>;
  const base = downstreamMedianThroughput(closedSprintThroughput, downstreamCurrent);
  const coverage = stockCoverage(data.stock, base.median);
  const covered = coverage !== null && coverage >= 1;

  return (
    <section aria-label="Indicadores do Upstream na sprint vigente">
      {header}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card title="Cycle Time P85 (PM)" value={data.cycleTime.p85 !== null ? String(data.cycleTime.p85) : "—"} unit="dias" waiting={waiting}>
          <p className="mb-1 text-[11px]" style={{ color: "var(--ds-color-content-body)" }}>
            {data.cycleTime.issueCount} {data.cycleTime.issueCount === 1 ? "card liberado" : "cards liberados"} {isWindow ? "no mês" : "na sprint"}
          </p>
          {ref && refLine(ref.cycleTimeP85 !== null ? `${ref.cycleTimeP85} dias` : "sem dados")}
        </Card>

        <Card title="Vazão (liberados)" value={String(data.throughput.total)} unit={data.throughput.total === 1 ? "card" : "cards"} waiting={waiting}>
          {data.throughput.byType.length > 0 && (
            <div className="mb-2">
              <div className="flex h-2 w-full overflow-hidden rounded-full" style={{ background: "var(--ds-color-container-divider-card)" }}>
                {data.throughput.byType.map((b) => (
                  <div key={b.type} title={`${b.type}: ${b.count}`} style={{ width: `${(b.count / data.throughput.total) * 100}%`, background: typeColor(t, b.type) }} />
                ))}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px]" style={{ color: "var(--ds-color-content-body)" }}>
                {data.throughput.byType.map((b) => (
                  <span key={b.type} className="flex items-center gap-1">
                    <i className="inline-block h-2 w-2 rounded-full" style={{ background: typeColor(t, b.type) }} />
                    {b.type} {b.count}
                  </span>
                ))}
              </div>
            </div>
          )}
          {ref && refLine(`${ref.throughput} ${ref.throughput === 1 ? "card" : "cards"}`)}
        </Card>

        <Card title="Estoque pronto" value={String(data.stock)} unit={data.stock === 1 ? "card" : "cards"}>
          <div className="mb-1 flex flex-wrap items-center gap-2">
            {coverage !== null && (
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-bold"
                style={{
                  background: covered ? "var(--ds-color-feedback-positive-surface)" : "var(--ds-color-feedback-alert-surface)",
                  color: covered ? "var(--ds-color-feedback-positive-label)" : "var(--ds-color-feedback-alert-label)",
                }}
              >
                Cobre {fmt1(coverage)} {isWindow ? (coverage === 1 ? "mês" : "meses") : coverage === 1 ? "sprint" : "sprints"}
              </span>
            )}
            <span
              className="text-[11px]"
              style={{ color: "var(--ds-color-content-body)" }}
              title={
                `Cards em Selecionado para Desenvolvimento agora, comparados com a mediana da vazão do Downstream: 3 últimos ${isWindow ? "meses fechados" : "sprints concluídos"} + o ${isWindow ? "mês" : "sprint"} vigente, que entra depois de 50% dos dias` +
                (downstreamCurrent && !base.includesCurrent ? ` (${downstreamCurrent.name} ainda não passou da metade)` : "")
              }
            >
              {base.median !== null
                ? `Downstream entrega ${fmt1(base.median)} cards/${isWindow ? "mês" : "sprint"}, mediana (${closedSprintThroughput.length} ${isWindow ? (closedSprintThroughput.length === 1 ? "mês fechado" : "meses fechados") : closedSprintThroughput.length === 1 ? "concluída" : "concluídas"}${base.includesCurrent ? " + vigente" : ""})`
                : "Em Selecionado para Desenvolvimento"}
            </span>
          </div>
          {ref && refLine(`${ref.stock} ${ref.stock === 1 ? "card pronto" : "cards prontos"}`)}
        </Card>
      </div>
    </section>
  );
}
