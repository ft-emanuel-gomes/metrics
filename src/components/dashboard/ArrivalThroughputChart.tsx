"use client";
/**
 * Arrival & Throughput rate (Computador de Bordo): itens por dia corrido nas 3 últimas sprints concluídas, na
 * vigente e na próxima. Regras em src/metrics/arrival-throughput.ts.
 */
import { useEffect, useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useChartTheme } from "@/lib/use-chart-theme";
import { updatedLabel, useBordoVersion } from "@/lib/use-bordo-refresh";
import { buildArrivalThroughput, type ArrivalThroughputInput, type ArrivalThroughputPoint } from "@/metrics/arrival-throughput";

interface ArrivalThroughputChartProps {
  squadSlug: string;
  issueType?: string;
  /** Vazão das sprints concluídas (regra da Vazão da Visão Geral), já carregada pela página */
  closedThroughput: { id: number; throughput: number }[];
}

const REFRESH_MS = 5 * 60 * 1000;
const fmt = (v: number | null) => (v === null ? "—" : v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fmtDays = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
const stateLabel = { closed: "", active: " (vigente)", future: " (próxima)" } as const;

interface Row extends ArrivalThroughputPoint {
  label: string;
  /** Throughput real (concluídas e vigente) */
  tpReal: number | null;
  /** Trecho projetado: da vigente (ou última concluída) até a próxima */
  tpProj: number | null;
}

export default function ArrivalThroughputChart({ squadSlug, issueType, closedThroughput }: ArrivalThroughputChartProps) {
  const t = useChartTheme();
  const [inputs, setInputs] = useState<ArrivalThroughputInput[] | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  // "window" = squad Kanban: meses no lugar de sprints (regra de 18/12/2026)
  const [kind, setKind] = useState<"sprint" | "window">("sprint");
  const bordoVersion = useBordoVersion(squadSlug);

  useEffect(() => {
    let cancelled = false;
    const qs = issueType ? `?issueType=${encodeURIComponent(issueType)}` : "";
    fetch(`/api/arrival-throughput/${squadSlug}${qs}`, { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.message || "Falha ao buscar o Arrival & Throughput");
        if (!cancelled) { setInputs(json.sprints as ArrivalThroughputInput[]); setKind(json.kind === "window" ? "window" : "sprint"); setUpdatedAt(json.updatedAt ?? null); setError(""); }
      })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : "Erro ao buscar o Arrival & Throughput"); });
    return () => { cancelled = true; };
  }, [squadSlug, issueType, tick, bordoVersion]);

  // Vigente e próxima em tempo real
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), REFRESH_MS);
    return () => clearInterval(id);
  }, []);

  const rows: Row[] = useMemo(() => {
    if (!inputs) return [];
    const byId = new Map(closedThroughput.map((c) => [c.id, c.throughput]));
    // Vazão das concluídas: a da Visão Geral (já carregada pela página); sem ela (Kanban), a que o serviço calculou
    const merged = inputs.map((s) => (s.state === "closed" ? { ...s, throughput: byId.get(s.id) ?? s.throughput ?? null } : s));
    const points = buildArrivalThroughput(merged);
    const lastRealIdx = points.map((p) => !p.projected && p.throughputRate !== null).lastIndexOf(true);
    return points.map((p, i) => ({
      ...p,
      label: `${p.name}${stateLabel[p.state]}`,
      tpReal: p.projected ? null : p.throughputRate,
      // Linha tracejada liga o último ponto real à projeção
      tpProj: p.projected ? p.throughputRate : i === lastRealIdx && points.some((x) => x.projected) ? p.throughputRate : null,
    }));
  }, [inputs, closedThroughput]);
  const isWindow = kind === "window";
  const hasProjection = rows.some((r) => r.projected);

  const arrivalColor = t.series[0];
  const tpColor = t.series[1] ?? t.positive;

  return (
    <div className="theme-section flex flex-col">
      <div className="mb-3 flex items-start justify-between gap-3">
        <h3 className="text-[11px] font-bold uppercase tracking-wide t-secondary">Arrival &amp; Throughput rate — itens por dia</h3>
        <span className="shrink-0 rounded-full px-2.5 py-1 text-[10px] font-semibold" style={{ background: "var(--ds-color-feedback-primary-surface)", color: "var(--ds-color-feedback-primary-label)" }}>
          {updatedLabel(updatedAt)}
        </span>
      </div>

      {!inputs ? (
        <p className="py-10 text-center text-[11px]" style={{ color: error ? "var(--ds-color-content-negative)" : undefined }}>
          {error || <span className="t-muted">{isWindow ? "Calculando as taxas dos meses…" : "Calculando as taxas das sprints…"}</span>}
        </p>
      ) : rows.length === 0 ? (
        <p className="py-10 text-center text-[11px] t-muted">{isWindow ? "Sem meses para comparar." : "Sem sprints para comparar."}</p>
      ) : (
        <>
          <div className="mb-2 flex flex-wrap items-center gap-4 text-[11px] t-secondary">
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded" style={{ background: arrivalColor }} />Arrival rate (entrada)</span>
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded" style={{ background: tpColor }} />Throughput rate (saída)</span>
            {hasProjection && <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed" style={{ borderColor: tpColor }} />Projeção</span>}
          </div>
          <div style={{ width: "100%", height: 260 }}>
            <ResponsiveContainer>
              <LineChart data={rows} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={t.grid} vertical={false} />
                <XAxis dataKey="label" tick={{ fill: t.body, fontSize: 10 }} axisLine={false} tickLine={false} interval={0} />
                <YAxis tick={{ fill: t.muted, fontSize: 10 }} axisLine={false} tickLine={false} width={40} tickFormatter={(v: number) => fmt(v)} />
                <Tooltip
                  cursor={{ stroke: t.grid }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const r = payload[0].payload as Row;
                    return (
                      <div style={{ background: t.surface, border: `1px solid ${t.grid}`, borderRadius: 12, padding: "8px 12px", fontSize: 12, color: t.title, boxShadow: "0 4px 16px rgba(0,0,0,.12)" }}>
                        <div style={{ fontWeight: 600, marginBottom: 4 }}>{r.label}</div>
                        <div style={{ color: arrivalColor }}>
                          Arrival: <strong>{fmt(r.arrivalRate)}</strong> itens/dia
                          <span style={{ color: t.muted }}> · {r.arrival} cards em {fmtDays(r.arrivalDays)} dias{r.estimatedDuration ? " (duração estimada)" : ""}{isWindow && r.state === "active" ? " (até agora)" : ""}</span>
                        </div>
                        <div style={{ color: tpColor }}>
                          Throughput: <strong>{fmt(r.throughputRate)}</strong> itens/dia
                          {r.projected ? (
                            <span style={{ color: t.muted }}> · projeção: mediana das 3 últimas sprints</span>
                          ) : r.throughput !== null ? (
                            <span style={{ color: t.muted }}> · {r.throughput} concluídos em {fmtDays(r.throughputDays)} dias{r.state === "active" ? " (até agora)" : ""}</span>
                          ) : null}
                        </div>
                      </div>
                    );
                  }}
                />
                <Line type="monotone" dataKey="arrivalRate" stroke={arrivalColor} strokeWidth={2.5} dot={{ r: 3.5, fill: arrivalColor }} isAnimationActive={false} />
                <Line type="monotone" dataKey="tpReal" stroke={tpColor} strokeWidth={2.5} dot={{ r: 3.5, fill: tpColor }} connectNulls={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="tpProj" stroke={tpColor} strokeWidth={2.5} strokeDasharray="5 5" dot={{ r: 3.5, fill: t.surface, stroke: tpColor, strokeWidth: 2 }} connectNulls isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed t-muted">
            {isWindow
              ? "Arrival = cards que entraram no fluxo no mês (de Business Definition em diante, a mesma conta do CFD) por dia corrido; Throughput = concluídos pela regra da Vazão por dia corrido. No mês vigente, as duas taxas usam os dias corridos até agora."
              : "Arrival = cards que entraram na sprint (comprometidos + adicionados) por dia corrido; Throughput = concluídos pela regra da Vazão por dia corrido (na vigente, até agora). Próxima sprint: cards já planejados e Throughput projetado pela mediana das 3 últimas."}
          </p>
        </>
      )}
    </div>
  );
}
