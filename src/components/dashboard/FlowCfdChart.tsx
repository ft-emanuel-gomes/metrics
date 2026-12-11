"use client";
/**
 * CFD (Cumulative Flow Diagram) do Computador de Bordo: Business Definition até Concluído, um ponto por dia.
 * Visual no padrão do DS Monte Bravo: faixas em tons suaves com contorno fino, eixos "N itens" / "dd mmm" e linhas
 * tracejadas de tendência (chegada e vazão) com a taxa no fim. Interativo: tooltip por dia, legenda clicável (com
 * atalhos Todos / Upstream / Downstream), zoom de clicar e arrastar nos dias e período. O resumo abaixo acompanha
 * os status selecionados. Regras em src/metrics/flow-cfd.ts.
 */
import { useEffect, useMemo, useState } from "react";
import { Area, CartesianGrid, ComposedChart, Line, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useChartTheme } from "@/lib/use-chart-theme";
import { CFD_COLUMNS, FUNNEL_EXIT, FUNNEL_STAGES, type CfdColumn, type CfdResult } from "@/metrics/flow-cfd";

/** Cores do DS (tokens com fallback): rampa roxa no Upstream, alerta no To Do, tons suaves no fluxo, positivo no Concluído */
export const CFD_COLORS: Record<CfdColumn, string> = {
  "Business Definition": "var(--ds-color-primary-11, #e6e6ff)",
  "Refinamento de Negócio": "var(--ds-color-primary-10, #d8d7ff)",
  "Refinamento Técnico": "var(--ds-color-primary-9, #c1bfff)",
  "Selecionado para Desenvolvimento": "var(--ds-color-primary-8, #a39cff)",
  "To Do": "#f8e0a0",
  "In Progress": "#e9b1d2",
  "Code Review": "#d9a6e0",
  "Design Review": "#c9b3ef",
  "Waiting for Test": "#f5c9a8",
  Test: "#f1abab",
  "Waiting for Delivery": "#a9d3e4",
  Concluído: "#8fd1a8",
};

const UPSTREAM: CfdColumn[] = [...FUNNEL_STAGES, FUNNEL_EXIT];
const DOWNSTREAM: CfdColumn[] = CFD_COLUMNS.filter((c) => !UPSTREAM.includes(c));
const colsOf = (flow?: "upstream" | "downstream"): CfdColumn[] =>
  flow === "upstream" ? UPSTREAM : flow === "downstream" ? DOWNSTREAM : [...CFD_COLUMNS];
const PERIODS: { id: string; label: string }[] = [
  { id: "sprints", label: "3 sprints + vigente" },
  { id: "30", label: "30 dias" },
  { id: "60", label: "60 dias" },
  { id: "90", label: "90 dias" },
];
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const fmtDay = (ymd: string) => `${ymd.slice(8, 10)} ${MONTHS[Number(ymd.slice(5, 7)) - 1]}`;
const fmtN = (v: number | null, d = 2) => (v === null ? "—" : v.toLocaleString("pt-BR", { maximumFractionDigits: d }));

export default function FlowCfdChart({
  cfd,
  period,
  periodLabel,
  onPeriod,
  loading,
  updated,
  initialFlow,
}: {
  cfd: CfdResult;
  period: string;
  periodLabel: string;
  onPeriod: (p: string) => void;
  loading: boolean;
  /** "Atualizado às HH:MM" (cache do Computador de Bordo) */
  updated?: string;
  /** Seleção inicial dos status: "upstream" ou "downstream" (filtro Fluxo do Computador de Bordo) */
  initialFlow?: "upstream" | "downstream";
}) {
  const t = useChartTheme();
  // Filtro "Fluxo" do Computador de Bordo define a seleção inicial (Upstream ou Downstream); sem ele, todos os status
  const [visible, setVisible] = useState<Set<CfdColumn>>(() => new Set(colsOf(initialFlow)));
  useEffect(() => {
    setVisible(new Set(colsOf(initialFlow)));
  }, [initialFlow]);
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [sel, setSel] = useState<{ a: string; b?: string } | null>(null);
  const s = cfd.summary;
  const outline = t.mode === "light" ? "rgba(40,36,70,0.45)" : "rgba(255,255,255,0.35)";

  // Linhas de tendência: chegada acompanha o topo (entradas no fluxo), vazão acompanha o Concluído (começa em 0)
  const rows = useMemo(() => {
    const top0 = cfd.days.length > 0 ? CFD_COLUMNS.reduce((acc, c) => acc + cfd.days[0].counts[c], 0) : 0;
    return cfd.days.map((d, i) => ({
      date: d.date,
      label: fmtDay(d.date),
      ...d.counts,
      arrivalTrend: Math.round((top0 + s.arrivalRate * i) * 100) / 100,
      throughputTrend: Math.round(s.throughputRate * i * 100) / 100,
    }));
  }, [cfd.days, s.arrivalRate, s.throughputRate]);
  const shown = zoom ? rows.slice(zoom[0], zoom[1] + 1) : rows;
  const lastIdx = shown.length - 1;
  const stack = [...CFD_COLUMNS].reverse(); // Concluído embaixo, Business Definition no topo
  const last = cfd.days[cfd.days.length - 1];
  const allOn = visible.size === CFD_COLUMNS.length;

  const toggle = (c: CfdColumn) =>
    setVisible((v) => {
      const n = new Set(v);
      if (n.has(c)) {
        if (n.size > 1) n.delete(c);
      } else n.add(c);
      return n;
    });
  const preset = (cols: CfdColumn[]) => setVisible(new Set(cols));
  const finishSelection = () => {
    if (sel?.a && sel.b && sel.a !== sel.b) {
      const i = rows.findIndex((r) => r.label === sel.a);
      const j = rows.findIndex((r) => r.label === sel.b);
      if (i >= 0 && j >= 0) setZoom([Math.min(i, j), Math.max(i, j)]);
    }
    setSel(null);
  };

  // Resumo da seleção: só os status visíveis; entrada = do primeiro status selecionado, saída = do último (ordem do quadro)
  const selCols = s.columns.filter((c) => visible.has(c.column));
  const selWip = selCols.reduce((a, c) => a + c.avgWip, 0);
  const selDays = selCols.every((c) => c.avgDays !== null) && selCols.length > 0 ? selCols.reduce((a, c) => a + (c.avgDays ?? 0), 0) : null;
  const selNow = selCols.reduce((a, c) => a + c.current, 0);
  const doneOn = visible.has("Concluído");
  // Gargalo: status selecionado com o MAIOR tempo médio (WIP médio ÷ saída do próprio status); empate = maior WIP médio
  const bottleneck = selCols.reduce<(typeof selCols)[number] | null>((m, c) => {
    if (c.avgDays === null || c.avgDays <= 0) return m;
    if (!m || m.avgDays === null || c.avgDays > m.avgDays || (c.avgDays === m.avgDays && c.avgWip > m.avgWip)) return c;
    return m;
  }, null);

  const chip = (active: boolean) =>
    active
      ? { background: "var(--tab-active-bg)", color: "var(--tab-active-text)" }
      : { background: "var(--ds-color-feedback-neutral-surface)", color: "var(--ds-color-content-title)" };
  const sameSet = (cols: CfdColumn[]) => cols.length === visible.size && cols.every((c) => visible.has(c));

  return (
    <div className="theme-section flex flex-col">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-[11px] font-bold uppercase tracking-wide t-secondary">CFD — fluxo acumulado</h3>
          <p className="mt-0.5 text-[11px] t-muted">Business Definition até Concluído · {periodLabel} · {fmtDay(cfd.startDate)} a {fmtDay(cfd.endDate)}{updated ? ` · ${updated}` : ""}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {zoom && (
            <button type="button" onClick={() => setZoom(null)} className="rounded-full px-2.5 py-1 text-[10px] font-semibold" style={chip(false)}>
              Restaurar zoom
            </button>
          )}
          {PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={loading}
              onClick={() => {
                setZoom(null);
                onPeriod(p.id);
              }}
              className="rounded-full px-2.5 py-1 text-[10px] font-semibold disabled:opacity-50"
              style={chip(period === p.id)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-4 lg:flex-row">
        <div className={`min-w-0 flex-1 ${loading ? "opacity-60" : ""}`} style={{ height: 320, userSelect: "none" }}>
          <ResponsiveContainer>
            <ComposedChart
              data={shown}
              margin={{ top: 12, right: 64, left: 4, bottom: 0 }}
              onMouseDown={(e) => e?.activeLabel && setSel({ a: String(e.activeLabel) })}
              onMouseMove={(e) => sel && e?.activeLabel && setSel({ ...sel, b: String(e.activeLabel) })}
              onMouseUp={finishSelection}
              onDoubleClick={() => setZoom(null)}
            >
              <CartesianGrid stroke={t.grid} />
              <XAxis dataKey="label" tick={{ fill: t.muted, fontSize: 10 }} axisLine={{ stroke: t.grid }} tickLine={false} minTickGap={24} />
              <YAxis tick={{ fill: t.muted, fontSize: 10 }} axisLine={false} tickLine={false} width={52} allowDecimals={false} tickFormatter={(v: number) => `${v} itens`} />
              <Tooltip
                content={({ active, payload, label }) => {
                  if (!active || !payload?.length) return null;
                  const row = payload[0].payload as Record<string, number | string>;
                  const cols = CFD_COLUMNS.filter((c) => visible.has(c));
                  return (
                    <div style={{ background: t.surface, border: `1px solid ${t.grid}`, borderRadius: 12, padding: "8px 12px", fontSize: 12, color: t.title, boxShadow: "0 4px 16px rgba(0,0,0,.12)", minWidth: 200 }}>
                      <div style={{ fontWeight: 600, marginBottom: 4 }}>{label}</div>
                      {cols.map((c) => (
                        <div key={c} style={{ display: "flex", justifyContent: "space-between", gap: 16 }}>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            <span style={{ width: 8, height: 8, borderRadius: 2, background: CFD_COLORS[c], border: `1px solid ${outline}`, display: "inline-block" }} />
                            {c}
                          </span>
                          <strong>{Number(row[c] ?? 0)}</strong>
                        </div>
                      ))}
                    </div>
                  );
                }}
              />
              {/* Todas as faixas ficam sempre no gráfico, na ordem do quadro; a desmarcada só é ocultada (hide).
                  Remover e recolocar a faixa fazia o Recharts empilhá-la por último (ex.: In Progress acima do To Do). */}
              {stack.map((c) => (
                <Area
                  key={c}
                  type="linear"
                  dataKey={c}
                  stackId="cfd"
                  hide={!visible.has(c)}
                  stroke={outline}
                  strokeWidth={1}
                  fill={CFD_COLORS[c]}
                  fillOpacity={0.9}
                  isAnimationActive={false}
                />
              ))}
              {/* Tendências (tracejadas) com a taxa no fim: chegada no topo; vazão no Concluído */}
              {allOn && (
                <Line
                  dataKey="arrivalTrend"
                  stroke={t.body}
                  strokeDasharray="4 4"
                  strokeWidth={1.2}
                  dot={false}
                  isAnimationActive={false}
                  label={(p: { index?: number; x?: number; y?: number }) =>
                    p.index === lastIdx ? (
                      <text key="al" x={(p.x ?? 0) + 4} y={(p.y ?? 0) - 6} fontSize={10} fill={t.title} fontWeight={600}>
                        {fmtN(s.arrivalRate)} itens/dia
                      </text>
                    ) : (
                      <g key={`al-${p.index}`} />
                    )
                  }
                />
              )}
              {doneOn && (
                <Line
                  dataKey="throughputTrend"
                  stroke={t.body}
                  strokeDasharray="4 4"
                  strokeWidth={1.2}
                  dot={false}
                  isAnimationActive={false}
                  label={(p: { index?: number; x?: number; y?: number }) =>
                    p.index === lastIdx ? (
                      <text key="tl" x={(p.x ?? 0) + 4} y={(p.y ?? 0) + 12} fontSize={10} fill={t.title} fontWeight={600}>
                        {fmtN(s.throughputRate)} itens/dia
                      </text>
                    ) : (
                      <g key={`tl-${p.index}`} />
                    )
                  }
                />
              )}
              {sel?.a && sel.b && <ReferenceArea x1={sel.a} x2={sel.b} stroke={t.primary} strokeOpacity={0.4} fill={t.primary} fillOpacity={0.1} />}
            </ComposedChart>
          </ResponsiveContainer>
        </div>

        {/* Legenda: escolha os status; a quantidade de hoje à direita */}
        <div className="flex shrink-0 flex-col gap-2 lg:w-60">
          <div className="flex flex-wrap gap-1">
            {[
              { l: "Todos", cols: [...CFD_COLUMNS] },
              { l: "Upstream", cols: UPSTREAM },
              { l: "Downstream", cols: DOWNSTREAM },
            ].map((p) => (
              <button key={p.l} type="button" onClick={() => preset(p.cols)} className="rounded-full px-2.5 py-0.5 text-[10px] font-semibold" style={chip(sameSet(p.cols))}>
                {p.l}
              </button>
            ))}
          </div>
          <ul className="flex flex-col gap-0.5 text-[11px]">
            {CFD_COLUMNS.map((c) => (
              <li key={c}>
                <button
                  type="button"
                  onClick={() => toggle(c)}
                  className="flex w-full items-center justify-between gap-2 rounded-md px-1.5 py-0.5 text-left hover:bg-[var(--ds-color-action-tonal-surface)]"
                  style={{ opacity: visible.has(c) ? 1 : 0.4, color: "var(--ds-color-content-title)" }}
                  title={visible.has(c) ? "Esconder o status" : "Mostrar o status"}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: CFD_COLORS[c], border: `1px solid ${outline}` }} />
                    <span className="truncate">{c}</span>
                  </span>
                  <span className="shrink-0 tabular-nums t-muted">{last?.counts[c] ?? 0} itens</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <p className="mt-1 text-[10px] t-muted">
        Clique e arraste no gráfico para ampliar um trecho de dias (duplo clique volta). Linhas tracejadas: tendência de chegada (topo) e de vazão (Concluído), com a taxa no fim.
      </p>

      {/* Resumo dos status selecionados (como o quadro de estatísticas do CFD) */}
      <div className="mt-3 overflow-x-auto rounded-lg" style={{ border: "1px solid var(--ds-color-container-divider-card)" }}>
        <table className="w-full text-[11px]">
          <thead>
            <tr className="text-left text-[10px] uppercase tracking-wide t-muted">
              <th className="px-3 py-1.5 font-semibold">{allOn ? `Sistema (${s.days} dias)` : `Seleção · ${selCols.length + (doneOn ? 1 : 0)} status (${s.days} dias)`}</th>
              <th className="px-2 py-1.5 text-right font-semibold" title="Cards que entraram por dia">Entrada/dia</th>
              <th className="px-2 py-1.5 text-right font-semibold" title="Cards que saíram por dia">Saída/dia</th>
              <th className="px-2 py-1.5 text-right font-semibold">WIP médio</th>
              <th className="px-2 py-1.5 text-right font-semibold" title="Lei de Little: WIP médio ÷ saída diária do próprio status">Tempo médio</th>
              <th className="px-3 py-1.5 text-right font-semibold" title="Quantidade de itens em cada status hoje">Itens por status</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-t font-semibold" style={{ borderColor: "var(--ds-color-container-divider-card)", background: "var(--ds-color-feedback-neutral-surface)", color: "var(--ds-color-content-title)" }}>
              <td className="px-3 py-1.5">{allOn ? "Sistema" : "Seleção"}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{fmtN(allOn ? s.arrivalRate : selCols[0]?.arrivalRate ?? null)}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{fmtN(allOn ? s.throughputRate : selCols[selCols.length - 1]?.exitRate ?? null)}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{fmtN(allOn ? s.avgWip : selWip)}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{(allOn ? s.avgDays : selDays) === null ? "—" : `${fmtN(allOn ? s.avgDays : selDays, 1)}d`}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{selNow}</td>
            </tr>
            {selCols.map((c) => {
              const isBottleneck = bottleneck?.column === c.column;
              return (
              <tr
                key={c.column}
                className="border-t"
                style={{
                  borderColor: "var(--ds-color-container-divider-card)",
                  color: "var(--ds-color-content-body)",
                  // Gargalo: linha inteira em vermelho bem clarinho (superfície negativa do DS)
                  background: isBottleneck ? "var(--ds-color-feedback-negative-surface, rgba(235,87,87,0.10))" : undefined,
                }}
                title={isBottleneck ? "Gargalo: maior tempo médio entre os status selecionados" : undefined}
              >
                <td className="px-3 py-1.5">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-sm" style={{ background: CFD_COLORS[c.column], border: `1px solid ${outline}` }} />
                    {c.column}
                    {isBottleneck && <span className="ds-badge ds-badge-negative ml-1">gargalo</span>}
                  </span>
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtN(c.arrivalRate)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtN(c.exitRate)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtN(c.avgWip)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{c.avgDays === null ? "—" : `${fmtN(c.avgDays, 1)}d`}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{c.current}</td>
              </tr>
              );
            })}
            {doneOn && (
              <tr className="border-t" style={{ borderColor: "var(--ds-color-container-divider-card)", color: "var(--ds-color-content-body)" }}>
                <td className="px-3 py-1.5">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-sm" style={{ background: CFD_COLORS["Concluído"], border: `1px solid ${outline}` }} />
                    Concluído
                  </span>
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtN(s.throughputRate)}</td>
                <td className="px-2 py-1.5 text-right t-muted">—</td>
                <td className="px-2 py-1.5 text-right t-muted">—</td>
                <td className="px-2 py-1.5 text-right t-muted">—</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{s.completed}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-[10px] t-muted">
        Em vermelho: o gargalo (maior tempo médio entre os status selecionados). Entrada/saída = cards que entraram ou saíram do status por dia no período. Tempo médio pela Lei de Little: WIP médio do status ÷ saída/dia do próprio status (sem saída no período = —). Na seleção, a entrada é a do primeiro status, a saída a do último (ordem do quadro) e o tempo médio é a soma dos tempos dos status.
      </p>
    </div>
  );
}
