"use client";
/**
 * Funil do Upstream (Computador de Bordo): Business Definition → Refinamento de Negócio → Refinamento Técnico,
 * com a saída em Selecionado para Desenvolvimento. Cada bolinha é um card (passar o mouse mostra o card; clique abre
 * no Jira). A legenda mostra a evolução de um dia para o outro: quantidade e diferença por etapa, quantos avançaram
 * e voltaram entre etapas, quantos entraram do Backlog e quantos foram movidos para Selecionado, por origem.
 * Regras em src/metrics/flow-cfd.ts.
 */
import { useMemo, useState } from "react";
import { useChartTheme } from "@/lib/use-chart-theme";
import type { FunnelDay } from "@/metrics/flow-cfd";
import { CFD_COLORS } from "./FlowCfdChart";

const JIRA = "https://montebravo.atlassian.net/browse/";
const W = 640;
const STAGE_H = 74;
const GAP = 34;
const MAX_DOTS = 36;

const fmtDay = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

export default function UpstreamFunnel({ funnel }: { funnel: FunnelDay[] }) {
  const t = useChartTheme();
  const [dayIdx, setDayIdx] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [hover, setHover] = useState<{ key: string; summary: string; x: number; y: number } | null>(null);
  const day = funnel[dayIdx];
  const prevLabel = funnel[dayIdx + 1] ? fmtDay(funnel[dayIdx + 1].date) : "dia anterior";

  // Etapas + saída (Selecionado) com a mesma estrutura
  const blocks = useMemo(() => {
    if (!day) return [];
    return [
      ...day.stages.map((s) => ({ stage: s.stage, count: s.count, delta: s.delta, cards: s.cards, exit: false })),
      { stage: "Selecionado para Desenvolvimento" as const, count: day.selected.count, delta: day.selected.delta, cards: day.selected.cards, exit: true },
    ];
  }, [day]);
  if (!day) return null;

  const max = Math.max(1, ...blocks.map((b) => b.count));
  // Formato de funil: largura base decrescente por etapa, ajustada pela quantidade (mínimo legível)
  const widthOf = (i: number, count: number) => {
    const shape = [1, 0.8, 0.62, 0.5][i] ?? 0.5;
    return W * shape * (0.55 + 0.45 * (count / max));
  };
  const totalH = blocks.length * STAGE_H + (blocks.length - 1) * GAP + 28;
  const openBlock = blocks.find((b) => b.stage === open);

  return (
    <div className="theme-section flex flex-col">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-[11px] font-bold uppercase tracking-wide t-secondary">Funil do Upstream — Business Definition a Selecionado para Desenvolvimento</h3>
          <p className="mt-0.5 text-[11px] t-muted">Evolução de {prevLabel} para {fmtDay(day.date)}{dayIdx === 0 ? " (hoje, até agora)" : ""}</p>
        </div>
        <label className="flex items-center gap-1.5 text-[11px] font-semibold t-secondary">
          Dia
          <select value={dayIdx} onChange={(e) => { setDayIdx(Number(e.target.value)); setOpen(null); }} className="theme-input rounded-md py-0.5 text-[11px]">
            {funnel.map((d, i) => (
              <option key={d.date} value={i}>{i === 0 ? `Hoje (${fmtDay(d.date)})` : i === 1 ? `Ontem (${fmtDay(d.date)})` : fmtDay(d.date)}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-col gap-4 lg:flex-row">
        {/* Funil */}
        <div className="relative min-w-0 flex-1" onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${totalH}`} className="w-full" role="img" aria-label="Funil do Upstream">
            <text x={W / 2} y={14} textAnchor="middle" fontSize={11} fill={t.muted}>
              Entraram do Backlog no dia: {day.enteredFromBacklog}
            </text>
            {blocks.map((b, i) => {
              const y = 24 + i * (STAGE_H + GAP);
              const wTop = widthOf(i, b.count);
              const wBot = b.exit ? wTop : wTop * 0.86;
              const xTop = (W - wTop) / 2;
              const xBot = (W - wBot) / 2;
              const path = `M${xTop},${y} L${xTop + wTop},${y} L${xBot + wBot},${y + STAGE_H} L${xBot},${y + STAGE_H} Z`;
              const color = CFD_COLORS[b.stage];
              const dots = b.cards.slice(0, MAX_DOTS);
              const perRow = Math.max(1, Math.floor((wBot - 40) / 16));
              const move = !b.exit ? day.moves[i] : null;
              return (
                <g key={b.stage}>
                  <path
                    d={path}
                    fill={color}
                    fillOpacity={open === b.stage ? 0.75 : 0.45}
                    stroke={color}
                    strokeWidth={1.5}
                    style={{ cursor: "pointer" }}
                    onClick={() => setOpen(open === b.stage ? null : b.stage)}
                  >
                    <title>{`${b.stage}: ${b.count} cards (clique para listar)`}</title>
                  </path>
                  <text x={W / 2} y={y + 16} textAnchor="middle" fontSize={11} fontWeight={700} fill={t.title} pointerEvents="none">
                    {b.stage} · {b.count} <tspan fill={b.delta > 0 ? t.positive : b.delta < 0 ? t.negative : t.muted}>({signed(b.delta)})</tspan>
                  </text>
                  {/* Uma bolinha por card (até 36); passar o mouse mostra o card, clique abre no Jira */}
                  {dots.map((c, k) => {
                    const row = Math.floor(k / perRow);
                    const col = k % perRow;
                    const inRow = Math.min(perRow, dots.length - row * perRow);
                    const cx = W / 2 - ((inRow - 1) * 16) / 2 + col * 16;
                    const cy = y + 34 + row * 15;
                    if (cy > y + STAGE_H - 6) return null;
                    return (
                      <circle
                        key={c.key}
                        cx={cx}
                        cy={cy}
                        r={5.5}
                        fill={t.surface}
                        stroke={t.title}
                        strokeWidth={1.6}
                        style={{ cursor: "pointer" }}
                        onMouseEnter={() => setHover({ ...c, x: cx, y: cy })}
                        onClick={() => window.open(`${JIRA}${c.key}`, "_blank", "noopener,noreferrer")}
                      />
                    );
                  })}
                  {b.cards.length > MAX_DOTS && (
                    <text x={W / 2} y={y + STAGE_H - 4} textAnchor="middle" fontSize={10} fill={t.muted} pointerEvents="none">
                      +{b.cards.length - MAX_DOTS} cards (clique na etapa para listar)
                    </text>
                  )}
                  {/* Entre a etapa e a seguinte: quantos avançaram e quantos voltaram no dia */}
                  {move && (
                    <text x={W / 2} y={y + STAGE_H + GAP / 2 + 4} textAnchor="middle" fontSize={11} fill={t.body} pointerEvents="none">
                      ↓ {move.forward} {move.forward === 1 ? "avançou" : "avançaram"} · ↑ {move.back} {move.back === 1 ? "voltou" : "voltaram"}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
          {hover && (
            <div
              role="tooltip"
              className="pointer-events-none absolute z-10 max-w-[260px] rounded-xl px-3 py-2 text-[12px] shadow-lg"
              style={{ left: `${(hover.x / W) * 100}%`, top: 8, transform: "translateX(-50%)", background: t.surface, border: `1px solid ${t.grid}`, color: t.title }}
            >
              <div className="font-semibold">{hover.key}</div>
              <div style={{ color: t.body }}>{hover.summary}</div>
              <div className="mt-0.5 text-[10px]" style={{ color: t.muted }}>Clique para abrir no Jira</div>
            </div>
          )}
        </div>

        {/* Legenda: evolução do dia */}
        <div className="shrink-0 text-[12px] lg:w-72" style={{ color: "var(--ds-color-content-body)" }}>
          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--ds-color-content-caption)" }}>
            Evolução de {prevLabel} para {fmtDay(day.date)}
          </p>
          <ul className="space-y-1">
            {blocks.map((b) => (
              <li key={b.stage} className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: CFD_COLORS[b.stage] }} />
                  <span className="truncate">{b.stage}</span>
                </span>
                <span className="shrink-0 tabular-nums">
                  {b.count}{" "}
                  <span style={{ color: b.delta > 0 ? "var(--ds-color-content-positive)" : b.delta < 0 ? "var(--ds-color-content-negative)" : "var(--ds-color-content-subdued)" }}>
                    ({signed(b.delta)})
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <ul className="mt-3 space-y-1 border-t pt-2" style={{ borderColor: "var(--ds-color-container-divider-card)" }}>
            <li>Entraram do Backlog: <strong>{day.enteredFromBacklog}</strong></li>
            {day.moves.map((m) => (
              <li key={m.from}>
                {m.from} → {m.to}: <strong>{m.forward}</strong> {m.forward === 1 ? "avançou" : "avançaram"}
                {m.back > 0 ? <>, <strong>{m.back}</strong> {m.back === 1 ? "voltou" : "voltaram"}</> : null}
              </li>
            ))}
            <li>
              Movidos para Selecionado para Desenvolvimento: <strong>{day.toSelected.total}</strong>
              {day.toSelected.total > 0 && (
                <span className="t-muted"> ({Object.entries(day.toSelected.byOrigin).map(([o, n]) => `${o} ${n}`).join(" · ")})</span>
              )}
            </li>
          </ul>
        </div>
      </div>

      {/* Lista da etapa clicada */}
      {openBlock && (
        <div className="mt-3">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--ds-color-content-caption)" }}>
            {openBlock.stage} · {openBlock.count} cards em {fmtDay(day.date)}
          </p>
          <ul className="max-h-56 overflow-y-auto rounded-lg text-[12px]" style={{ border: "1px solid var(--ds-color-container-divider-card)" }}>
            {openBlock.cards.length === 0 ? (
              <li className="px-3 py-2 t-muted">Nenhum card nesta etapa.</li>
            ) : (
              openBlock.cards.map((c) => (
                <li key={c.key} className="flex items-center gap-3 px-3 py-1.5 first:border-t-0" style={{ borderTop: "1px solid var(--ds-color-container-divider-card)" }}>
                  <a href={`${JIRA}${c.key}`} target="_blank" rel="noopener noreferrer" className="shrink-0 font-semibold hover:underline" style={{ color: "var(--ds-color-content-primary)" }}>{c.key}</a>
                  <span className="min-w-0 flex-1 truncate" title={c.summary}>{c.summary}</span>
                </li>
              ))
            )}
          </ul>
        </div>
      )}
      <p className="mt-2 text-[10px] t-muted">
        Cada bolinha é um card (passe o mouse para ver, clique para abrir no Jira). Clique numa etapa para listar os cards. Cards de todo o projeto, sem Kaizen e Design.
      </p>
    </div>
  );
}
