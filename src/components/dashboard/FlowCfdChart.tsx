"use client";
/**
 * CFD (Cumulative Flow Diagram) do Computador de Bordo: Business Definition até Concluído, um ponto por dia.
 * Interativo: tooltip por dia, clique na legenda esconde/mostra a faixa, clicar e arrastar amplia um trecho de dias,
 * período (3 últimas sprints + vigente, 30, 60 ou 90 dias) e quadro de resumo. Regras em src/metrics/flow-cfd.ts.
 */
import { useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useChartTheme } from "@/lib/use-chart-theme";
import { CFD_COLUMNS, type CfdColumn, type CfdResult } from "@/metrics/flow-cfd";

export const CFD_COLORS: Record<CfdColumn, string> = {
  "Business Definition": "#d4cff7",
  "Refinamento de Negócio": "#b3a8f2",
  "Refinamento Técnico": "#9181ea",
  "Selecionado para Desenvolvimento": "#6d58de",
  "To Do": "#f2c94c",
  "In Progress": "#56ccf2",
  "Code Review": "#2d9cdb",
  "Design Review": "#bb6bd9",
  "Waiting for Test": "#f2994a",
  Test: "#eb5757",
  "Waiting for Delivery": "#f78fb3",
  Concluído: "#27ae60",
};

const PERIODS: { id: string; label: string }[] = [
  { id: "sprints", label: "3 sprints + vigente" },
  { id: "30", label: "30 dias" },
  { id: "60", label: "60 dias" },
  { id: "90", label: "90 dias" },
];

const fmtDay = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
const fmtN = (v: number | null) => (v === null ? "—" : v.toLocaleString("pt-BR", { maximumFractionDigits: 2 }));

export default function FlowCfdChart({
  cfd,
  period,
  periodLabel,
  onPeriod,
  loading,
}: {
  cfd: CfdResult;
  period: string;
  periodLabel: string;
  onPeriod: (p: string) => void;
  loading: boolean;
}) {
  const t = useChartTheme();
  const [hidden, setHidden] = useState<Set<CfdColumn>>(new Set());
  // Zoom por seleção de dias (clicar e arrastar)
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [sel, setSel] = useState<{ a: string; b?: string } | null>(null);

  const rows = useMemo(() => cfd.days.map((d) => ({ date: d.date, label: fmtDay(d.date), ...d.counts })), [cfd.days]);
  const shown = zoom ? rows.slice(zoom[0], zoom[1] + 1) : rows;
  // Empilhamento: Concluído embaixo, Business Definition no topo (como no quadro, da direita para a esquerda)
  const stack = [...CFD_COLUMNS].reverse();
  const last = cfd.days[cfd.days.length - 1];
  const toggle = (c: CfdColumn) =>
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(c)) n.delete(c);
      else n.add(c);
      return n;
    });

  const finishSelection = () => {
    if (sel?.a && sel.b && sel.a !== sel.b) {
      const i = rows.findIndex((r) => r.label === sel.a);
      const j = rows.findIndex((r) => r.label === sel.b);
      if (i >= 0 && j >= 0) setZoom([Math.min(i, j), Math.max(i, j)]);
    }
    setSel(null);
  };
  const s = cfd.summary;

  return (
    <div className="theme-section flex flex-col">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-[11px] font-bold uppercase tracking-wide t-secondary">CFD — fluxo acumulado (Business Definition até Concluído)</h3>
          <p className="mt-0.5 text-[11px] t-muted">{periodLabel} · {fmtDay(cfd.startDate)} a {fmtDay(cfd.endDate)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {zoom && (
            <button type="button" onClick={() => setZoom(null)} className="rounded-full px-2.5 py-1 text-[10px] font-semibold" style={{ background: "var(--ds-color-feedback-neutral-surface)", color: "var(--ds-color-content-title)" }}>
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
              style={
                period === p.id
                  ? { background: "var(--tab-active-bg)", color: "var(--tab-active-text)" }
                  : { background: "var(--ds-color-feedback-neutral-surface)", color: "var(--ds-color-content-title)" }
              }
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row">
        <div className={`min-w-0 flex-1 ${loading ? "opacity-60" : ""}`} style={{ height: 340, userSelect: "none" }}>
          <ResponsiveContainer>
            <AreaChart
              data={shown}
              margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
              onMouseDown={(e) => e?.activeLabel && setSel({ a: String(e.activeLabel) })}
              onMouseMove={(e) => sel && e?.activeLabel && setSel({ ...sel, b: String(e.activeLabel) })}
              onMouseUp={finishSelection}
              onDoubleClick={() => setZoom(null)}
            >
              <CartesianGrid stroke={t.grid} vertical={false} />
              <XAxis dataKey="label" tick={{ fill: t.muted, fontSize: 10 }} axisLine={false} tickLine={false} minTickGap={18} />
              <YAxis tick={{ fill: t.muted, fontSize: 10 }} axisLine={false} tickLine={false} width={36} allowDecimals={false} label={{ value: "Cards", angle: -90, position: "insideLeft", fill: t.muted, fontSize: 9, dx: 6 }} />
              <Tooltip
                content={({ active, payload, label }) => {
                  if (!active || !payload?.length) return null;
                  const row = payload[0].payload as Record<string, number | string>;
                  const wip = CFD_COLUMNS.filter((c) => c !== "Concluído" && !hidden.has(c)).reduce((acc, c) => acc + Number(row[c] ?? 0), 0);
                  return (
                    <div style={{ background: t.surface, border: `1px solid ${t.grid}`, borderRadius: 12, padding: "8px 12px", fontSize: 12, color: t.title, boxShadow: "0 4px 16px rgba(0,0,0,.12)" }}>
                      <div style={{ fontWeight: 600, marginBottom: 4 }}>{label}</div>
                      {CFD_COLUMNS.filter((c) => !hidden.has(c)).map((c) => (
                        <div key={c} style={{ display: "flex", justifyContent: "space-between", gap: 16 }}>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            <span style={{ width: 8, height: 8, borderRadius: 2, background: CFD_COLORS[c], display: "inline-block" }} />
                            {c}
                          </span>
                          <strong>{Number(row[c] ?? 0)}</strong>
                        </div>
                      ))}
                      <div style={{ color: t.muted, marginTop: 4 }}>WIP (sem Concluído): {wip}</div>
                    </div>
                  );
                }}
              />
              {stack.map((c) =>
                hidden.has(c) ? null : (
                  <Area key={c} type="linear" dataKey={c} stackId="cfd" stroke={CFD_COLORS[c]} fill={CFD_COLORS[c]} fillOpacity={0.85} isAnimationActive={false} />
                )
              )}
              {sel?.a && sel.b && <ReferenceArea x1={sel.a} x2={sel.b} strokeOpacity={0.4} fill={t.primary} fillOpacity={0.12} />}
            </AreaChart>
          </ResponsiveContainer>
        </div>

        {/* Legenda: clique esconde/mostra a faixa; à direita, a quantidade de hoje */}
        <ul className="flex shrink-0 flex-col gap-0.5 text-[11px] lg:w-56">
          {CFD_COLUMNS.map((c) => (
            <li key={c}>
              <button
                type="button"
                onClick={() => toggle(c)}
                className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-0.5 text-left hover:opacity-80"
                style={{ opacity: hidden.has(c) ? 0.4 : 1, color: "var(--ds-color-content-title)" }}
                title={hidden.has(c) ? "Mostrar a faixa" : "Esconder a faixa"}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: CFD_COLORS[c] }} />
                  <span className="truncate">{c}</span>
                </span>
                <span className="shrink-0 tabular-nums t-muted">{last?.counts[c] ?? 0}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <p className="mt-1 text-[10px] t-muted">Clique e arraste no gráfico para ampliar um trecho de dias; duplo clique ou &quot;Restaurar zoom&quot; volta. Clique na legenda para esconder ou mostrar uma faixa.</p>

      {/* Resumo do período (taxas em itens por dia; tempo médio pela Lei de Little = WIP médio ÷ vazão) */}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-[11px]">
          <thead>
            <tr className="text-left text-[10px] uppercase tracking-wide t-muted">
              <th className="py-1 pr-2 font-semibold">Resumo ({s.days} dias)</th>
              <th className="py-1 pr-2 text-right font-semibold">Chegada/dia</th>
              <th className="py-1 pr-2 text-right font-semibold">Vazão/dia</th>
              <th className="py-1 pr-2 text-right font-semibold">WIP médio</th>
              <th className="py-1 pr-2 text-right font-semibold" title="Lei de Little: WIP médio ÷ vazão diária">Tempo médio</th>
              <th className="py-1 text-right font-semibold">Hoje</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-t font-semibold" style={{ borderColor: "var(--ds-color-container-divider-card)", color: "var(--ds-color-content-title)" }}>
              <td className="py-1 pr-2">Sistema</td>
              <td className="py-1 pr-2 text-right tabular-nums">{fmtN(s.arrivalRate)}</td>
              <td className="py-1 pr-2 text-right tabular-nums">{fmtN(s.throughputRate)}</td>
              <td className="py-1 pr-2 text-right tabular-nums">{fmtN(s.avgWip)}</td>
              <td className="py-1 pr-2 text-right tabular-nums">{s.avgDays === null ? "—" : `${fmtN(s.avgDays)}d`}</td>
              <td className="py-1 text-right tabular-nums">{s.columns.reduce((a, c) => a + c.current, 0)}</td>
            </tr>
            {s.columns.map((c) => (
              <tr key={c.column} className="border-t" style={{ borderColor: "var(--ds-color-container-divider-card)", color: "var(--ds-color-content-body)" }}>
                <td className="py-1 pr-2">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-sm" style={{ background: CFD_COLORS[c.column] }} />
                    {c.column}
                  </span>
                </td>
                <td className="py-1 pr-2 text-right t-muted">—</td>
                <td className="py-1 pr-2 text-right t-muted">—</td>
                <td className="py-1 pr-2 text-right tabular-nums">{fmtN(c.avgWip)}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{c.avgDays === null ? "—" : `${fmtN(c.avgDays)}d`}</td>
                <td className="py-1 text-right tabular-nums">{c.current}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-1 text-[10px] t-muted">
          Chegada = cards que entraram no fluxo (Business Definition em diante) no período; vazão = concluídos no período; tempo médio pela Lei de Little (WIP médio ÷ vazão). Cards de todo o projeto, sem Kaizen e Design.
        </p>
      </div>
    </div>
  );
}
