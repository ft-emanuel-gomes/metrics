"use client";
/**
 * Vazão por tamanho (Visão Geral): cards concluídos por tamanho de camiseta nas 3 últimas sprints da seleção,
 * com a média por sprint (arredondada). Mostra o que a squad realmente entrega, para planejar a próxima.
 * Regra em src/metrics/tshirt-size.ts; horas de cada card pela regra da Ocupação.
 */
import { useState } from "react";
import type { PeriodMetrics } from "@/adapters/types";
import { averageSizes, TSHIRT_SIZES, type TShirtSize } from "@/metrics/tshirt-size";
import { SIZE_RULE_TEXT, SIZE_STYLE, SizeBadge, SizedCardTable } from "./TShirtSize";

const SPRINTS = 3;
const BAR_HEIGHT = 170;

export default function ThroughputBySize({ periodMetrics }: { periodMetrics: PeriodMetrics[] }) {
  const sprints = periodMetrics.filter((p) => p.sizes).slice(-SPRINTS);
  const [selected, setSelected] = useState<{ period: string; size: TShirtSize | "none" } | null>(null);
  if (sprints.length === 0) return null;

  const counts = sprints.map((p) => p.sizes!.counts);
  const avg = averageSizes(counts);
  const hasGG = counts.some((c) => c.GG > 0);
  const shown: TShirtSize[] = hasGG ? TSHIRT_SIZES : ["P", "M", "G"];
  const sized = (c: (typeof counts)[number]) => c.P + c.M + c.G + c.GG;
  const max = Math.max(1, ...counts.map(sized));
  const noEstimate = counts.reduce((a, c) => a + c.none, 0);
  const selCards = selected
    ? (sprints.find((p) => p.period.shortName === selected.period)?.sizes?.cards ?? []).filter((c) => (selected.size === "none" ? c.size === null : c.size === selected.size))
    : [];

  return (
    <div className="theme-section flex flex-col">
      <h3 className="mb-1 text-[11px] font-bold uppercase tracking-wide t-secondary">Vazão por tamanho — {sprints.length === SPRINTS ? "3 últimas sprints" : `${sprints.length} sprint(s)`}</h3>
      <p className="mb-4 text-[11px] t-muted">Cards concluídos por tamanho de camiseta (horas estimadas, 8h por dia). Clique num bloco para ver os cards.</p>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {/* Barras empilhadas: P embaixo, depois M, G e GG */}
        <div>
          <div className="flex items-end justify-around gap-4" style={{ height: BAR_HEIGHT + 22 }}>
            {sprints.map((p, idx) => {
              const c = counts[idx];
              return (
                <div key={p.period.shortName} className="flex w-full max-w-[120px] flex-col items-center">
                  <span className="mb-1 text-[13px] font-semibold" style={{ color: "var(--ds-color-content-title)" }}>{sized(c)}</span>
                  <div className="flex w-full flex-col-reverse gap-[3px]" style={{ height: (sized(c) / max) * BAR_HEIGHT }}>
                    {shown.map((s) =>
                      c[s] > 0 ? (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setSelected(selected?.period === p.period.shortName && selected.size === s ? null : { period: p.period.shortName, size: s })}
                          className="flex w-full items-center justify-center rounded-md text-[12px] font-bold transition-opacity hover:opacity-85"
                          style={{ flexGrow: c[s], flexBasis: 0, minHeight: 18, background: SIZE_STYLE[s].bg, color: SIZE_STYLE[s].fg, outline: selected?.period === p.period.shortName && selected.size === s ? "2px solid var(--ds-color-content-title)" : undefined }}
                          aria-label={`${p.period.shortName}: ${c[s]} ${s}`}
                        >
                          {c[s]}
                        </button>
                      ) : null
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-1 flex justify-around gap-4">
            {sprints.map((p, idx) => (
              <div key={p.period.shortName} className="w-full max-w-[120px] text-center">
                <span className="block text-[11px] t-secondary">{p.period.shortName}</span>
                {counts[idx].none > 0 && (
                  <button type="button" onClick={() => setSelected({ period: p.period.shortName, size: "none" })} className="text-[10px] underline" style={{ color: "var(--ds-color-feedback-alert-label)" }}>
                    + {counts[idx].none} sem estimativa
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-[10px] t-muted">
            {shown.map((s) => <SizeBadge key={s} size={s} />)}
            <span>Cards concluídos por tamanho</span>
          </div>
        </div>

        {/* Média por sprint (arredondada) e como o tamanho é definido */}
        <div className="flex flex-col justify-center">
          <div className="flex flex-wrap items-baseline gap-x-3 text-[44px] font-semibold leading-none" style={{ color: "var(--ds-color-brand-purple-7)" }}>
            {shown.map((s, i) => (
              <span key={s} className="flex items-baseline gap-3">
                {i > 0 && <span className="text-[28px] t-muted">·</span>}
                <span style={s === "GG" ? { color: "var(--ds-color-feedback-negative-label)" } : undefined}>{avg[s]}</span>
              </span>
            ))}
          </div>
          <p className="mt-2 text-[12px] t-secondary">
            média de {shown.join(", ").replace(/, (?=[^,]*$)/, " e ")} concluídos por sprint (arredondada)
          </p>
          {noEstimate > 0 && (
            <p className="mt-1 text-[11px]" style={{ color: "var(--ds-color-feedback-alert-label)" }}>
              {noEstimate} card(s) concluído(s) sem estimativa ficam fora do tamanho.
            </p>
          )}
          <details className="mt-4 rounded-lg border px-3 py-2" style={{ borderColor: "var(--ds-color-container-divider-card)" }}>
            <summary className="cursor-pointer text-[12px] font-semibold" style={{ color: "var(--ds-color-content-title)" }}>Como o tamanho é definido</summary>
            <p className="mt-2 text-[11px] leading-relaxed t-secondary">{SIZE_RULE_TEXT}</p>
          </details>
        </div>
      </div>

      {selected && (
        <div className="mt-4 rounded-lg border p-3" style={{ borderColor: "var(--ds-color-container-divider-card)" }}>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[12px] font-semibold" style={{ color: "var(--ds-color-content-title)" }}>
              {selected.period} — {selected.size === "none" ? "sem estimativa" : selected.size} ({selCards.length})
            </span>
            <button type="button" onClick={() => setSelected(null)} className="text-[11px] t-muted hover:underline">Fechar</button>
          </div>
          <SizedCardTable cards={selCards} />
        </div>
      )}
    </div>
  );
}
