"use client";
import { useMemo, useRef, useState } from "react";
import { CartesianGrid, ComposedChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Scatter, XAxis, YAxis } from "recharts";
import { TODO_ATTENTION_DAYS, type WipAgingResult } from "@/metrics/wip-aging";
import { useChartTheme } from "@/lib/use-chart-theme";

interface WipAgingChartProps {
  wipAging: WipAgingResult;
  /** Percentis do Cycle Time da squad: definem as faixas do mapa de calor. Sem amostra, usa 7/14/30 dias. */
  percentiles?: { p50: number | null; p85: number | null; p95: number | null };
  /** Dentro de outro card (sem moldura própria). */
  embedded?: boolean;
  /** Título do card (padrão: WIP Aging). O total de itens é acrescentado. */
  title?: string;
  /** Colunas do gráfico, na ordem do quadro (padrão: colunas do fluxo downstream). */
  columns?: string[];
  /** Selo à direita do título (padrão: "Tempo real"). */
  badge?: string;
  /** Onde a idade é contada: "no fluxo" (WIP Aging) ou "no upstream" (WIP Upstream). */
  agePlace?: string;
  /** Texto quando não há itens. */
  emptyText?: string;
}

// Colunas do fluxo, na ordem em que o card percorre o quadro. Status fora da lista entram no final.
// To Do = coluna de ESPERA (regra de 09/12/2026): mostra o gargalo, mas o tempo nela não é tempo de fluxo
const FLOW_COLUMNS = ["To Do", "In Progress", "Code Review", "Design Review", "Waiting for Test", "Test", "Waiting for Delivery"];

const CHART_H = 316;
const PLOT_H = 226; // altura útil aproximada (para espaçar as bolinhas)
const DOT_PX = 15;
const STEP_X = 0.17; // deslocamento horizontal entre bolinhas vizinhas (em colunas), sem zoom

// Área útil do gráfico dentro do contêiner (px): mesmas medidas do ComposedChart abaixo (margens e eixos)
const PLOT_MARGIN = { top: 8, right: 8, left: 40, bottom: 58 };
/** Arraste menor que isso (px) é clique, não zoom */
const DRAG_MIN_PX = 6;

interface Dot {
  x: number;
  y: number;
  key: string;
  summary: string;
  status: string;
  daysInStatus?: number;
  /** Impedimento marcado no Jira: bolinha circulada em vermelho */
  blocked: boolean;
  /** Dias corridos com o impedimento ativo (quando o histórico do Jira informa) */
  blockedDays?: number;
  /** Dias no fluxo (0 nos cards de espera) */
  days: number;
  /** Status de espera (To Do / Backlog): mesma bolinha, na base do gráfico (não conta dias no fluxo) */
  waiting: boolean;
  /** Em To Do há mais de 5 dias: círculo amarelo de atenção */
  attention: boolean;
}

/** Área ampliada (coordenadas do gráfico: colunas no X, dias no Y) */
interface View {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** "há 1 dia" / "há 12 dias" / "desde hoje" */
function blockedLabel(days: number): string {
  return days === 0 ? "desde hoje" : days === 1 ? "há 1 dia" : `há ${days} dias`;
}

/**
 * Rampa roxa do DS (tokens --ds-color-primary-N) da base (cards novos) ao topo (cards antigos).
 * Sempre suave, no mesmo espírito do burndown:
 * - claro: de lilás muito claro a pastel (cores sólidas do DS);
 * - escuro: roxo translúcido sobre o card, forte na base e dissolvendo para o fundo no topo (topo = mais escuro).
 */
function readRamp(mode: "light" | "dark"): { c: string; o: number }[] {
  if (mode === "light") {
    const steps = [12, 11, 10, 9, 8];
    const fb = ["#ecedff", "#e6e6ff", "#d8d7ff", "#c1bfff", "#a39cff"];
    const cs = typeof document === "undefined" ? null : getComputedStyle(document.documentElement);
    return steps.map((n, i) => ({ c: cs?.getPropertyValue(`--ds-color-primary-${n}`).trim() || fb[i], o: 1 }));
  }
  const cs = typeof document === "undefined" ? null : getComputedStyle(document.documentElement);
  const c = cs?.getPropertyValue("--ds-color-primary-6").trim() || "#6540df";
  return [0.3, 0.2, 0.13, 0.07, 0.02].map((o) => ({ c, o }));
}

const fmtTick = (v: number) => (Number.isInteger(v) ? `${v}` : v.toFixed(1));

/**
 * WIP Aging em mapa de calor por coluna do fluxo.
 * Eixo X = colunas do fluxo; eixo Y = dias no fluxo como um todo (quanto mais alto, mais antigo);
 * cada bolinha é um card (halos sobrepostos mostram a concentração). Fundo em degradê roxo cuja
 * intensidade cresce com a idade; linhas tracejadas marcam P50/P85/P95 do Cycle Time.
 * Zoom: clicar e arrastar dentro do gráfico amplia a área selecionada (as bolinhas se espalham com mais folga);
 * "Restaurar zoom" ou duplo clique volta à visão inteira.
 */
export default function WipAgingChart({
  wipAging,
  percentiles,
  embedded = false,
  title = "WIP Aging — itens em andamento",
  columns: columnsProp,
  badge = "Tempo real",
  agePlace = "no fluxo",
  emptyText = "Nenhum item em andamento no momento.",
}: WipAgingChartProps) {
  const t = useChartTheme();
  // Bolinha sob o mouse e posição dela no gráfico (px): o tooltip é desenhado a partir disso, nunca de outro card
  const [hover, setHover] = useState<{ dot: Dot; cx: number; cy: number } | null>(null);
  // Zoom por seleção (clicar e arrastar) e o retângulo em desenho (px, relativo ao contêiner)
  const [view, setView] = useState<View | null>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  // Houve arraste: o clique que encerra a seleção não abre o card no Jira
  const draggedRef = useRef(false);
  const plotRef = useRef<HTMLDivElement | null>(null);
  const ramp = useMemo(() => readRamp(t.mode), [t.mode]);

  const p50 = percentiles?.p50 ?? 7;
  const p85 = percentiles?.p85 ?? 14;
  const p95 = percentiles?.p95 ?? 30;

  // Cards de espera (To Do / Backlog): só visibilidade de gargalo, o tempo deles não é tempo de fluxo
  const waiting = useMemo(() => wipAging.waiting ?? [], [wipAging.waiting]);
  const all = useMemo(() => [...wipAging.issues, ...waiting], [wipAging.issues, waiting]);

  const { columns, yMax } = useMemo(() => {
    const present = new Set(all.map((i) => i.status));
    const base = columnsProp ?? FLOW_COLUMNS;
    const extra = Array.from(present).filter((s) => !base.includes(s));
    // Cards de espera têm 0 dias no fluxo (agingDays = 0): ficam na base do gráfico
    const maxAge = Math.max(0, ...wipAging.issues.map((i) => i.agingDays));
    return { columns: [...base, ...extra], yMax: Math.max(10, Math.ceil((Math.max(maxAge, p95) * 1.08) / 5) * 5) };
  }, [all, wipAging.issues, p95, columnsProp]);

  const full: View = { x0: -0.5, x1: columns.length - 0.5, y0: 0, y1: yMax };
  const v = view ?? full;
  // Tamanho real da área útil (px): com zoom, o espaço entre bolinhas e a margem dos eixos são calculados em pixels
  const plotW = Math.max(120, (plotRef.current?.clientWidth ?? 700) - PLOT_MARGIN.left - PLOT_MARGIN.right);
  const plotH = Math.max(80, (plotRef.current?.clientHeight ?? CHART_H) - PLOT_MARGIN.top - PLOT_MARGIN.bottom);
  // Com zoom: margem de uma bolinha em volta da área selecionada, para a bolinha da borda (ex.: 0 dias) não ser cortada
  const padX = view ? ((DOT_PX + 4) / plotW) * (v.x1 - v.x0) : 0;
  const padY = view ? ((DOT_PX + 4) / plotH) * (v.y1 - v.y0) : 0;
  const domX: [number, number] = [v.x0 - padX, v.x1 + padX];
  const domY: [number, number] = [v.y0 - padY, v.y1 + padY];

  // Espalha as bolinhas dentro da coluna (centro, +1, -1, +2, -2...) quando as idades se aproximam.
  // Com zoom, o espaçamento acompanha a área ampliada: cabem mais posições e os cards empilhados se separam.
  const dots = useMemo(() => {
    const isZoom = view !== null;
    // Sem zoom: medidas originais. Com zoom: uma bolinha (+ folga) em pixels, convertida para a área ampliada
    const step = isZoom ? ((DOT_PX + 5) / plotW) * (domX[1] - domX[0]) : STEP_X;
    const dotDays = isZoom ? ((DOT_PX + 3) / plotH) * (domY[1] - domY[0]) : (DOT_PX / PLOT_H) * yMax;
    // Sem zoom: exatamente o espalhamento original (8 posições, até ±0,4 da coluna). Com zoom: mais posições.
    const maxK = isZoom ? Math.min(400, Math.floor(0.8 / step)) : 7;
    const limit = isZoom ? 0.42 : 0.4;
    const out: Dot[] = [];
    columns.forEach((col, ci) => {
      const placed: { x: number; y: number }[] = [];
      const cards = all
        .filter((i) => i.status === col)
        .map((i) => ({ ...i, plotY: Math.min(i.agingDays, yMax) }))
        .sort((a, b) => a.plotY - b.plotY || a.key.localeCompare(b.key, "en", { numeric: true }));
      for (const c of cards) {
        let x = ci;
        for (let k = 0; k <= maxK; k++) {
          const off = k === 0 ? 0 : (k % 2 === 1 ? 1 : -1) * Math.ceil(k / 2) * step;
          const cand = ci + off;
          if (isZoom && Math.abs(off) > limit) break;
          const clash = placed.some((p) => Math.abs(p.y - c.plotY) < dotDays && Math.abs(p.x - cand) < step * 0.9);
          x = cand;
          if (!clash) break;
        }
        x = Math.min(Math.max(x, ci - limit), ci + limit);
        placed.push({ x, y: c.plotY });
        out.push({
          x,
          y: c.plotY,
          days: c.agingDays,
          key: c.key,
          summary: c.summary,
          status: c.status,
          daysInStatus: c.daysInCurrentStatus,
          blocked: c.blocked === true,
          blockedDays: c.blockedDays,
          waiting: c.waiting === true,
          attention: c.attention === true,
        });
      }
    });
    // Atenção e bloqueados por último: os círculos amarelo e vermelho ficam por cima dos halos vizinhos
    out.sort((a, b) => Number(a.blocked) * 2 + Number(a.attention) - (Number(b.blocked) * 2 + Number(b.attention)));
    return out;
    // v e full mudam só com zoom e colunas (valores primitivos abaixo)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, columns, yMax, view, plotW, plotH, domX[0], domX[1], domY[0], domY[1]]);

  const counts = columns.map((c) => all.filter((i) => i.status === c).length);
  // Bloqueados de todo o gráfico (inclusive em To Do / Backlog)
  const blockedCount = all.filter((i) => i.blocked).length;
  const attentionCount = waiting.filter((i) => i.attention).length;
  const over85 = wipAging.issues.filter((i) => i.agingDays > p85).length;
  const oldest = wipAging.issues.reduce<(typeof wipAging.issues)[number] | null>((m, i) => (!m || i.agingDays > m.agingDays ? i : m), null);
  const pos = (val: number) => `${(1 - val / yMax) * 100}%`;
  const zoomed = view !== null;

  // Pixel (dentro do contêiner) → coordenada do gráfico, pela área útil (margens e eixos)
  const toData = (px: number, py: number) => {
    const el = plotRef.current;
    const w = el?.clientWidth ?? 1;
    const h = el?.clientHeight ?? 1;
    const pw = Math.max(1, w - PLOT_MARGIN.left - PLOT_MARGIN.right);
    const ph = Math.max(1, h - PLOT_MARGIN.top - PLOT_MARGIN.bottom);
    const fx = Math.min(1, Math.max(0, (px - PLOT_MARGIN.left) / pw));
    const fy = Math.min(1, Math.max(0, (py - PLOT_MARGIN.top) / ph));
    // Mesma escala do gráfico (domínio com a margem de zoom)
    return { x: domX[0] + fx * (domX[1] - domX[0]), y: domY[1] - fy * (domY[1] - domY[0]) };
  };
  const localXY = (e: React.MouseEvent) => {
    const r = plotRef.current?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  };
  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const p = localXY(e);
    // Só dentro da área útil (não nos rótulos dos eixos)
    const el = plotRef.current;
    if (!el || p.x < PLOT_MARGIN.left || p.y < PLOT_MARGIN.top || p.y > el.clientHeight - PLOT_MARGIN.bottom) return;
    draggedRef.current = false;
    setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
  };
  const onMouseMove = (e: React.MouseEvent) => {
    if (!drag) return;
    const p = localXY(e);
    if (Math.abs(p.x - drag.x0) > DRAG_MIN_PX || Math.abs(p.y - drag.y0) > DRAG_MIN_PX) {
      draggedRef.current = true;
      setHover(null);
    }
    setDrag({ ...drag, x1: p.x, y1: p.y });
  };
  const onMouseUp = () => {
    if (!drag) return;
    if (draggedRef.current) {
      const a = toData(Math.min(drag.x0, drag.x1), Math.max(drag.y0, drag.y1));
      const b = toData(Math.max(drag.x0, drag.x1), Math.min(drag.y0, drag.y1));
      // Mínimo de área para não ampliar demais por engano
      if (b.x - a.x > 0.05 && b.y - a.y > 0.2) setView({ x0: a.x, x1: b.x, y0: Math.max(0, a.y), y1: b.y });
    }
    setDrag(null);
  };
  const resetZoom = () => {
    setHover(null);
    setView(null);
  };

  // Eixo Y: com zoom, marcas automáticas dentro da área; sem zoom, 0, P50/P85/P95 e o topo
  const yTicks = zoomed
    ? Array.from({ length: 5 }, (_, i) => v.y0 + ((v.y1 - v.y0) * i) / 4)
    : [0, ...[p50, p85, p95].filter((val, i, a) => a.indexOf(val) === i), yMax];
  const xTicks = columns.map((_, i) => i).filter((i) => i >= v.x0 - 0.01 && i <= v.x1 + 0.01);

  return (
    <div className={embedded ? "relative flex flex-1 flex-col justify-center" : "theme-section relative flex flex-col"}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <h3 className="text-[11px] font-bold uppercase tracking-wide t-secondary">
          {title} ({wipAging.totalWip + waiting.length} total)
        </h3>
        <div className="flex shrink-0 items-center gap-2">
          {zoomed && (
            <button
              type="button"
              onClick={resetZoom}
              className="rounded-full px-2.5 py-1 text-[10px] font-semibold"
              style={{ background: "var(--ds-color-feedback-neutral-surface)", color: "var(--ds-color-content-title)" }}
            >
              Restaurar zoom
            </button>
          )}
          <span className="rounded-full px-2.5 py-1 text-[10px] font-semibold" style={{ background: "var(--ds-color-feedback-primary-surface)", color: "var(--ds-color-feedback-primary-label)" }}>
            {badge}
          </span>
        </div>
      </div>

      {wipAging.totalWip === 0 && waiting.length === 0 ? (
        <p className="py-10 text-center text-[11px] t-muted">{emptyText}</p>
      ) : (
        <div style={{ position: "relative", width: "100%", flex: "1 1 auto", minHeight: CHART_H, maxHeight: Math.round(CHART_H * 1.7) }}>
          <div
            ref={plotRef}
            style={{ position: "absolute", inset: 0, cursor: drag ? "crosshair" : undefined, userSelect: "none" }}
            onMouseDown={onMouseDown}
            onMouseMove={onMouseMove}
            onMouseUp={onMouseUp}
            onMouseLeave={() => {
              setHover(null);
              if (drag) onMouseUp();
            }}
            onDoubleClick={resetZoom}
            title={zoomed ? undefined : "Clique e arraste para ampliar"}
          >
          <ResponsiveContainer>
            <ComposedChart margin={{ top: PLOT_MARGIN.top, right: PLOT_MARGIN.right, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="wip-heat" x1="0" y1="0" x2="0" y2="1">
                  <stop offset={pos(yMax)} stopColor={ramp[4].c} stopOpacity={ramp[4].o} />
                  <stop offset={pos(p95)} stopColor={ramp[3].c} stopOpacity={ramp[3].o} />
                  <stop offset={pos(p85)} stopColor={ramp[2].c} stopOpacity={ramp[2].o} />
                  <stop offset={pos(p50)} stopColor={ramp[1].c} stopOpacity={ramp[1].o} />
                  <stop offset={pos(0)} stopColor={ramp[0].c} stopOpacity={ramp[0].o} />
                </linearGradient>
              </defs>
              <XAxis
                type="number"
                dataKey="x"
                domain={domX}
                // Recorte nos limites do eixo só com zoom: sem zoom, as bolinhas da base (0 dias) aparecem inteiras
                allowDataOverflow={zoomed}
                ticks={xTicks}
                interval={0}
                axisLine={false}
                tickLine={false}
                tick={(p: { x?: number; y?: number; payload?: { value: number } }) => {
                  const i = p.payload?.value ?? 0;
                  const name = columns[i] ?? "";
                  // Quebra em duas linhas quando o nome é longo, para não encostar na coluna vizinha
                  const sp = name.indexOf(" ", Math.floor(name.length / 2) - 3);
                  const lines = name.length > 9 && sp > 0 ? [name.slice(0, sp), name.slice(sp + 1)] : [name];
                  return (
                    <g key={`ct-${i}`}>
                      {lines.map((ln, li) => (
                        <text key={li} x={p.x} y={(p.y ?? 0) + 12 + li * 12} textAnchor="middle" fill={t.body} fontSize={10} fontWeight={600}>{ln}</text>
                      ))}
                      <text x={p.x} y={(p.y ?? 0) + 12 + lines.length * 12 + 1} textAnchor="middle" fill={t.muted} fontSize={10}>WIP: {counts[i]}</text>
                    </g>
                  );
                }}
                height={PLOT_MARGIN.bottom}
              />
              <YAxis
                type="number"
                dataKey="y"
                domain={domY}
                allowDataOverflow={zoomed}
                ticks={yTicks}
                tickFormatter={fmtTick}
                tick={{ fill: t.muted, fontSize: 10 }}
                axisLine={false}
                tickLine={false}
                width={PLOT_MARGIN.left}
                allowDecimals={false}
                label={{ value: `Dias ${agePlace}`, angle: -90, position: "insideLeft", fill: t.muted, fontSize: 9, dx: 4 }}
              />
              <CartesianGrid stroke="none" />
              <ReferenceArea x1={full.x0} x2={full.x1} y1={0} y2={yMax} fill="url(#wip-heat)" fillOpacity={1} stroke="none" ifOverflow="hidden" />
              {columns.slice(0, -1).map((_, i) => (
                <ReferenceLine key={`sep-${i}`} x={i + 0.5} stroke={t.surface} strokeWidth={2} strokeOpacity={0.9} ifOverflow="hidden" />
              ))}
              {[
                { v: p50, l: "P50" },
                { v: p85, l: "P85" },
                { v: p95, l: "P95" },
              ].map((r) => (
                <ReferenceLine
                  key={r.l}
                  y={r.v}
                  ifOverflow="hidden"
                  stroke={t.mode === "light" ? t.title : t.body}
                  strokeOpacity={0.55}
                  strokeDasharray="4 4"
                  label={{ value: `${r.l} · ${r.v}d`, position: "insideTopRight", fill: t.mode === "light" ? t.title : t.body, fontSize: 9, fillOpacity: 0.8 }}
                />
              ))}
              {/*
                Sem o Tooltip do Recharts: ele escolhe o card pela posição do mouse no eixo e podia mostrar outro card
                (de baixo ou de outra coluna). Aqui cada bolinha controla o próprio hover e o tooltip é desenhado fora do SVG.
                Halos e anel vermelho não capturam o mouse (pointerEvents="none"); só a área do próprio card responde.
              */}
              <Scatter
                data={dots}
                isAnimationActive={false}
                shape={(p: unknown) => {
                  const { cx, cy, payload } = p as { cx: number; cy: number; payload: Dot };
                  const active = hover?.dot.key === payload.key;
                  return (
                    <g key={payload.key}>
                      <circle cx={cx} cy={cy} r={active ? 16 : 12} fill={t.mode === "light" ? t.series[0] : "#ffffff"} fillOpacity={active ? 0.3 : 0.2} pointerEvents="none" style={{ transition: "all .15s" }} />
                      <circle cx={cx} cy={cy} r={active ? 7.5 : 6} fill={t.surface} stroke={t.title} strokeWidth={2.5} pointerEvents="none" style={{ transition: "all .15s" }} />
                      {/* Bloqueado (impedimento no Jira): círculo vermelho em volta da bolinha */}
                      {payload.blocked && (
                        <circle cx={cx} cy={cy} r={active ? 12 : 10.5} fill="none" stroke={t.negative} strokeWidth={2.5} pointerEvents="none" style={{ transition: "all .15s" }} />
                      )}
                      {/* Atenção (To Do há mais de 5 dias): círculo amarelo; com bloqueio, fica por fora do vermelho */}
                      {payload.attention && (
                        <circle
                          cx={cx}
                          cy={cy}
                          r={payload.blocked ? (active ? 15 : 13.5) : active ? 12 : 10.5}
                          fill="none"
                          stroke={t.alert}
                          strokeWidth={2.5}
                          pointerEvents="none"
                          style={{ transition: "all .15s" }}
                        />
                      )}
                      {/* Área sensível: só a bolinha (raio 9px), transparente, por cima do desenho */}
                      <circle
                        cx={cx}
                        cy={cy}
                        r={9}
                        fill="transparent"
                        style={{ cursor: "pointer" }}
                        onMouseEnter={() => !drag && setHover({ dot: payload, cx, cy })}
                        onMouseLeave={() => setHover((h) => (h?.dot.key === payload.key ? null : h))}
                        onClick={() => {
                          // Fim de um arraste (zoom) não abre o card
                          if (draggedRef.current) return;
                          window.open(`https://montebravo.atlassian.net/browse/${payload.key}`, "_blank", "noopener,noreferrer");
                        }}
                      />
                    </g>
                  );
                }}
              />
            </ComposedChart>
          </ResponsiveContainer>
          {/* Retângulo da seleção do zoom */}
          {drag && draggedRef.current && (
            <div
              aria-hidden="true"
              style={{
                position: "absolute",
                left: Math.min(drag.x0, drag.x1),
                top: Math.min(drag.y0, drag.y1),
                width: Math.abs(drag.x1 - drag.x0),
                height: Math.abs(drag.y1 - drag.y0),
                border: `1.5px solid ${t.primary}`,
                background: t.mode === "light" ? "rgba(101,64,223,0.10)" : "rgba(255,255,255,0.10)",
                pointerEvents: "none",
              }}
            />
          )}
          {hover && !drag && (() => {
            const d = hover.dot;
            const w = plotRef.current?.clientWidth ?? 0;
            const h = plotRef.current?.clientHeight ?? 0;
            // Abre para o lado com mais espaço; acima da bolinha quando ela está na metade de baixo
            const toLeft = hover.cx > w / 2;
            const above = hover.cy > h / 2;
            return (
              <div
                role="tooltip"
                style={{
                  position: "absolute",
                  left: toLeft ? undefined : hover.cx + 16,
                  right: toLeft ? w - hover.cx + 16 : undefined,
                  top: above ? undefined : hover.cy - 8,
                  bottom: above ? h - hover.cy - 8 : undefined,
                  pointerEvents: "none",
                  zIndex: 10,
                  background: t.surface,
                  border: `1px solid ${t.grid}`,
                  borderRadius: 12,
                  padding: "8px 12px",
                  fontSize: 12,
                  color: t.title,
                  width: 260,
                  boxShadow: "0 4px 16px rgba(0,0,0,.12)",
                }}
              >
                <div style={{ fontWeight: 600 }}>{d.key}</div>
                <div style={{ color: t.body, margin: "2px 0 4px" }}>{d.summary}</div>
                {d.waiting ? (
                  <div>
                    <strong>0</strong> dias {agePlace}
                    <span style={{ color: t.muted }}> · {d.daysInStatus ?? 0}d em {d.status} (não conta no fluxo)</span>
                  </div>
                ) : (
                  <div><strong>{d.days}</strong> dias {agePlace}{d.daysInStatus !== undefined && <span style={{ color: t.muted }}> · {d.daysInStatus}d em {d.status}</span>}</div>
                )}
                {d.blocked && <div style={{ color: t.negative, fontWeight: 600, marginTop: 2 }}>Bloqueado{d.blockedDays !== undefined ? ` ${blockedLabel(d.blockedDays)}` : ""}: impedimento marcado no Jira</div>}
                {d.attention && (
                  <div style={{ color: t.alert, fontWeight: 600, marginTop: 2 }}>
                    Atenção: {d.daysInStatus ?? 0} dias em {d.status} (mais de {TODO_ATTENTION_DAYS} dias)
                  </div>
                )}
                <div style={{ color: t.muted, fontSize: 10, marginTop: 2 }}>Clique para abrir no Jira</div>
              </div>
            );
          })()}
          </div>
        </div>
      )}

      {counts.some((c) => c > 0) && (
        <p className="mt-1 text-[10px] t-muted">
          {zoomed ? "Zoom ativo: arraste de novo para ampliar mais; duplo clique ou \"Restaurar zoom\" volta à visão inteira." : "Clique e arraste dentro do gráfico para ampliar uma área e escolher o card com precisão."}
        </p>
      )}

      {oldest && (
        <p className="mt-2 text-[11px] t-muted leading-relaxed">
          {over85 === 0
            ? `Nenhum card passou do P85 (${p85}d).`
            : `${over85} de ${wipAging.totalWip} cards já passaram do P85 do Cycle Time (${p85}d).`}{" "}
          Mais antigo: {oldest.key}, {oldest.agingDays}d {agePlace} (em {oldest.status}).
        </p>
      )}

      {attentionCount > 0 && (
        <p className="mt-1 flex items-center gap-1.5 text-[11px] font-medium" style={{ color: "var(--ds-color-content-alert)" }}>
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" strokeWidth="2" />
          </svg>
          {attentionCount === 1 ? "1 card" : `${attentionCount} cards`} em To Do há mais de {TODO_ATTENTION_DAYS} dias, circulados em amarelo (atenção).
        </p>
      )}

      {blockedCount > 0 && (
        <p className="mt-1 flex items-center gap-1.5 text-[11px] font-medium" style={{ color: "var(--ds-color-content-negative)" }}>
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" strokeWidth="2" />
          </svg>
          {blockedCount === 1 ? "1 card bloqueado" : `${blockedCount} cards bloqueados`} (impedimento marcado no Jira), circulados em vermelho.
        </p>
      )}
    </div>
  );
}
