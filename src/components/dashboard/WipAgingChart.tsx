"use client";
import { useMemo, useRef, useState } from "react";
import { CartesianGrid, ComposedChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Scatter, XAxis, YAxis } from "recharts";
import type { WipAgingResult } from "@/metrics/wip-aging";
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
const STEP_X = 0.17; // deslocamento horizontal entre bolinhas vizinhas (em colunas)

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
/**
 * WIP Aging em mapa de calor por coluna do fluxo.
 * Eixo X = colunas do fluxo; eixo Y = dias no fluxo como um todo (quanto mais alto, mais antigo);
 * cada bolinha é um card (halos sobrepostos mostram a concentração). Fundo em degradê roxo cuja
 * intensidade cresce com a idade; linhas tracejadas marcam P50/P85/P95 do Cycle Time.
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
  // Zoom por coluna: a coluna escolhida ocupa o gráfico inteiro, um card por posição (sem bolinhas empilhadas)
  const [zoomCol, setZoomCol] = useState<string | null>(null);
  const plotRef = useRef<HTMLDivElement | null>(null);
  const ramp = useMemo(() => readRamp(t.mode), [t.mode]);

  const p50 = percentiles?.p50 ?? 7;
  const p85 = percentiles?.p85 ?? 14;
  const p95 = percentiles?.p95 ?? 30;

  // Cards de espera (To Do / Backlog): só visibilidade de gargalo, o tempo deles não é tempo de fluxo
  const waiting = useMemo(() => wipAging.waiting ?? [], [wipAging.waiting]);
  const all = useMemo(() => [...wipAging.issues, ...waiting], [wipAging.issues, waiting]);

  const { columns, dots, yMax } = useMemo(() => {
    const present = new Set(all.map((i) => i.status));
    const base = columnsProp ?? FLOW_COLUMNS;
    const extra = Array.from(present).filter((s) => !base.includes(s));
    const columns = [...base, ...extra];
    // Cards de espera têm 0 dias no fluxo (agingDays = 0): ficam na base do gráfico
    const maxAge = Math.max(0, ...wipAging.issues.map((i) => i.agingDays));
    const yMax = Math.max(10, Math.ceil((Math.max(maxAge, p95) * 1.08) / 5) * 5);
    const dotDays = (DOT_PX / PLOT_H) * yMax;

    // Espalha as bolinhas dentro da coluna (centro, +1, -1, +2, -2...) quando as idades se aproximam
    const dots: Dot[] = [];
    columns.forEach((col, ci) => {
      const placed: { x: number; y: number }[] = [];
      const cards = all
        .filter((i) => i.status === col)
        .map((i) => ({ ...i, plotY: Math.min(i.agingDays, yMax) }))
        .sort((a, b) => a.plotY - b.plotY);
      for (const c of cards) {
        let x = ci;
        for (let k = 0; k < 8; k++) {
          const off = k === 0 ? 0 : (k % 2 === 1 ? 1 : -1) * Math.ceil(k / 2) * STEP_X;
          const cand = ci + off;
          const clash = placed.some((p) => Math.abs(p.y - c.plotY) < dotDays && Math.abs(p.x - cand) < STEP_X * 0.9);
          if (!clash) { x = cand; break; }
          x = cand;
        }
        x = Math.min(Math.max(x, ci - 0.4), ci + 0.4);
        placed.push({ x, y: c.plotY });
        dots.push({
          x,
          y: c.plotY,
          days: c.agingDays,
          key: c.key,
          summary: c.summary,
          status: c.status,
          daysInStatus: (c as { daysInCurrentStatus?: number }).daysInCurrentStatus,
          blocked: c.blocked === true,
          blockedDays: c.blockedDays,
          waiting: c.waiting === true,
        });
      }
    });
    // Bloqueados por último: o círculo vermelho fica por cima dos halos vizinhos
    dots.sort((a, b) => Number(a.blocked) - Number(b.blocked));
    return { columns, dots, yMax };
  }, [all, wipAging.issues, p95, columnsProp]);

  // Zoom: cards da coluna do mais antigo para o mais novo (espera: pelo tempo parado no status), um por posição
  const zoomDots: Dot[] = useMemo(() => {
    if (!zoomCol) return [];
    return all
      .filter((i) => i.status === zoomCol)
      .sort((a, b) => b.agingDays - a.agingDays || (b.daysInCurrentStatus ?? 0) - (a.daysInCurrentStatus ?? 0))
      .map((c, i) => ({
        x: i,
        y: Math.min(c.agingDays, yMax),
        days: c.agingDays,
        key: c.key,
        summary: c.summary,
        status: c.status,
        daysInStatus: c.daysInCurrentStatus,
        blocked: c.blocked === true,
        blockedDays: c.blockedDays,
        waiting: c.waiting === true,
      }));
  }, [zoomCol, all, yMax]);
  const zoomed = zoomCol !== null;
  const shownDots = zoomed ? zoomDots : dots;
  const xDomain: [number, number] = zoomed ? [-0.5, Math.max(1, zoomDots.length) - 0.5] : [-0.5, columns.length - 0.5];
  const openZoom = (col: string) => {
    setHover(null);
    setZoomCol(col);
  };
  const closeZoom = () => {
    setHover(null);
    setZoomCol(null);
  };

  const counts = columns.map((c) => all.filter((i) => i.status === c).length);
  const blockedCount = wipAging.issues.filter((i) => i.blocked).length;
  const over85 = wipAging.issues.filter((i) => i.agingDays > p85).length;
  const oldest = wipAging.issues.reduce<(typeof wipAging.issues)[number] | null>((m, i) => (!m || i.agingDays > m.agingDays ? i : m), null);
  const pos = (v: number) => `${(1 - v / yMax) * 100}%`;

  return (
    <div className={embedded ? "relative flex flex-1 flex-col justify-center" : "theme-section relative flex flex-col"}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <h3 className="text-[11px] font-bold uppercase tracking-wide t-secondary">
          {title} ({wipAging.totalWip + waiting.length} total)
        </h3>
        <span className="shrink-0 rounded-full px-2.5 py-1 text-[10px] font-semibold" style={{ background: "var(--ds-color-feedback-primary-surface)", color: "var(--ds-color-feedback-primary-label)" }}>
          {badge}
        </span>
      </div>

      {/* Zoom da coluna: barra com o nome, a quantidade e a volta ao gráfico */}
      {zoomed && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: "var(--ds-color-content-title)" }}>
            <svg width="14" height="14" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={1.4} aria-hidden="true">
              <circle cx="5" cy="5" r="3.6" />
              <line x1="7.7" y1="7.7" x2="10.6" y2="10.6" strokeLinecap="round" />
            </svg>
            {zoomCol} · {zoomDots.length === 1 ? "1 card" : `${zoomDots.length} cards`}
          </p>
          <button
            type="button"
            onClick={closeZoom}
            className="rounded-full px-3 py-1 text-[11px] font-semibold"
            style={{ background: "var(--ds-color-feedback-neutral-surface)", color: "var(--ds-color-content-title)" }}
          >
            ← Voltar ao gráfico
          </button>
        </div>
      )}

      {wipAging.totalWip === 0 && waiting.length === 0 ? (
        <p className="py-10 text-center text-[11px] t-muted">{emptyText}</p>
      ) : (
        <div style={{ position: "relative", width: "100%", flex: "1 1 auto", minHeight: CHART_H, maxHeight: Math.round(CHART_H * 1.7) }}>
          <div ref={plotRef} style={{ position: "absolute", inset: 0 }} onMouseLeave={() => setHover(null)}>
          <ResponsiveContainer>
            <ComposedChart margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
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
                domain={xDomain}
                ticks={zoomed ? [] : columns.map((_, i) => i)}
                interval={0}
                axisLine={false}
                tickLine={false}
                tick={(p: { x?: number; y?: number; payload?: { value: number } }) => {
                  const i = p.payload?.value ?? 0;
                  const name = columns[i] ?? "";
                  // Quebra em duas linhas quando o nome é longo, para não encostar na coluna vizinha
                  const sp = name.indexOf(" ", Math.floor(name.length / 2) - 3);
                  const lines = name.length > 9 && sp > 0 ? [name.slice(0, sp), name.slice(sp + 1)] : [name];
                  const wipY = (p.y ?? 0) + 12 + lines.length * 12 + 1;
                  const wipLabel = `WIP: ${counts[i]}`;
                  // Lupa logo depois do "WIP: N" (largura aproximada do texto em 10px)
                  const lx = (p.x ?? 0) + wipLabel.length * 2.9 + 8;
                  return (
                    // Coluna com cards: clique no nome (ou na lupa) abre o zoom da coluna
                    <g
                      key={`ct-${i}`}
                      style={{ cursor: counts[i] > 0 ? "pointer" : "default" }}
                      onClick={() => counts[i] > 0 && openZoom(name)}
                    >
                      <title>{counts[i] > 0 ? `Ampliar ${name}` : name}</title>
                      {lines.map((ln, li) => (
                        <text key={li} x={p.x} y={(p.y ?? 0) + 12 + li * 12} textAnchor="middle" fill={t.body} fontSize={10} fontWeight={600}>{ln}</text>
                      ))}
                      <text x={(p.x ?? 0) - (counts[i] > 0 ? 6 : 0)} y={wipY} textAnchor="middle" fill={t.muted} fontSize={10}>{wipLabel}</text>
                      {counts[i] > 0 && (
                        <g transform={`translate(${lx - 6}, ${wipY - 8})`} stroke={t.body} strokeWidth={1.4} fill="none" aria-hidden="true">
                          <circle cx={4} cy={4} r={3.2} />
                          <line x1={6.4} y1={6.4} x2={9} y2={9} strokeLinecap="round" />
                        </g>
                      )}
                    </g>
                  );
                }}
                height={zoomed ? 8 : 58}
              />
              <YAxis
                type="number"
                dataKey="y"
                domain={[0, yMax]}
                ticks={[0, ...[p50, p85, p95].filter((v, i, a) => a.indexOf(v) === i), yMax]}
                tickFormatter={(v) => `${v}`}
                tick={{ fill: t.muted, fontSize: 10 }}
                axisLine={false}
                tickLine={false}
                width={40}
                allowDecimals={false}
                label={{ value: `Dias ${agePlace}`, angle: -90, position: "insideLeft", fill: t.muted, fontSize: 9, dx: 4 }}
              />
              <CartesianGrid stroke="none" />
              <ReferenceArea x1={xDomain[0]} x2={xDomain[1]} y1={0} y2={yMax} fill="url(#wip-heat)" fillOpacity={1} stroke="none" ifOverflow="hidden" />
              {!zoomed &&
                columns.slice(0, -1).map((_, i) => (
                  <ReferenceLine key={`sep-${i}`} x={i + 0.5} stroke={t.surface} strokeWidth={2} strokeOpacity={0.9} />
                ))}
              {[
                { v: p50, l: "P50" },
                { v: p85, l: "P85" },
                { v: p95, l: "P95" },
              ].map((r) => (
                <ReferenceLine
                  key={r.l}
                  y={r.v}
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
                data={shownDots}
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
                      {/* Área sensível: só a bolinha (raio 9px), transparente, por cima do desenho */}
                      <circle
                        cx={cx}
                        cy={cy}
                        r={9}
                        fill="transparent"
                        style={{ cursor: "pointer" }}
                        onMouseEnter={() => setHover({ dot: payload, cx, cy })}
                        onMouseLeave={() => setHover((h) => (h?.dot.key === payload.key ? null : h))}
                        onClick={() => window.open(`https://montebravo.atlassian.net/browse/${payload.key}`, "_blank", "noopener,noreferrer")}
                      />
                    </g>
                  );
                }}
              />
            </ComposedChart>
          </ResponsiveContainer>
          {hover && (() => {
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
                <div style={{ color: t.muted, fontSize: 10, marginTop: 2 }}>Clique para abrir no Jira</div>
              </div>
            );
          })()}
          </div>
        </div>
      )}

      {/* Zoom: lista dos cards da coluna (mesma ordem do gráfico), para escolher o card com precisão */}
      {zoomed && (
        <ul className="mt-3 max-h-60 overflow-y-auto rounded-lg text-[12px]" style={{ border: "1px solid var(--ds-color-container-divider-card)" }}>
          {zoomDots.map((d) => (
            <li
              key={d.key}
              className="flex items-center gap-3 px-3 py-1.5 first:border-t-0"
              style={{ borderTop: "1px solid var(--ds-color-container-divider-card)", color: "var(--ds-color-content-title)" }}
            >
              <a
                href={`https://montebravo.atlassian.net/browse/${d.key}`}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 font-semibold underline-offset-2 hover:underline"
                style={{ color: "var(--ds-color-content-primary)" }}
              >
                {d.key}
              </a>
              <span className="min-w-0 flex-1 truncate" title={d.summary}>{d.summary}</span>
              {d.blocked && <span className="ds-badge ds-badge-negative shrink-0">bloqueado</span>}
              <span className="shrink-0 tabular-nums t-muted">
                {d.waiting ? `0d ${agePlace} · ${d.daysInStatus ?? 0}d em ${d.status}` : `${d.days}d ${agePlace}`}
              </span>
            </li>
          ))}
        </ul>
      )}

      {!zoomed && oldest && (
        <p className="mt-2 text-[11px] t-muted leading-relaxed">
          {over85 === 0
            ? `Nenhum card passou do P85 (${p85}d).`
            : `${over85} de ${wipAging.totalWip} cards já passaram do P85 do Cycle Time (${p85}d).`}{" "}
          Mais antigo: {oldest.key}, {oldest.agingDays}d {agePlace} (em {oldest.status}).
        </p>
      )}

      {!zoomed && counts.some((c) => c > 0) && (
        <p className="mt-1 text-[10px] t-muted">Clique no nome de uma coluna (ou na lupa) para ampliar e escolher o card com precisão.</p>
      )}

      {!zoomed && blockedCount > 0 && (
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
