"use client";
/**
 * Funil do Upstream (Computador de Bordo), compacto e no padrão do DS: Business Definition → Refinamento de Negócio →
 * Refinamento Técnico, com a saída em Selecionado para Desenvolvimento. Etapas em trapézio (CSS), largura pela
 * quantidade; cada bolinha é um card (mouse mostra, clique abre no Jira); clique na etapa lista os cards.
 * Legenda: evolução de um dia para o outro (quantidade e diferença, avançaram/voltaram, entradas do Backlog e movidos
 * para Selecionado por origem). Regras em src/metrics/flow-cfd.ts.
 */
import { useMemo, useState } from "react";
import type { FunnelDay } from "@/metrics/flow-cfd";
import { CFD_COLORS } from "./FlowCfdChart";
import { useChartTheme } from "@/lib/use-chart-theme";

/**
 * Modo escuro: a rampa clara do CFD (lilás quase branco) some no fundo escuro e não dá contraste com o texto.
 * Usa a parte escura da mesma rampa roxa do DS (primary-3 a 6), do topo do funil para a saída, com texto branco.
 */
const DARK_FILL: Record<string, string> = {
  "Business Definition": "var(--ds-color-primary-3, #230f59)",
  "Refinamento de Negócio": "var(--ds-color-primary-4, #321a78)",
  "Refinamento Técnico": "var(--ds-color-primary-5, #482aa4)",
  "Selecionado para Desenvolvimento": "var(--ds-color-primary-6, #6540df)",
};

const JIRA = "https://montebravo.atlassian.net/browse/";
const MAX_DOTS = 24;
const SHAPE = [1, 0.84, 0.7, 0.58]; // largura máxima de cada etapa (fração), formato de funil

const fmtDay = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);
/** Cor do saldo; no escuro, dentro da etapa roxa, tons claros para manter o contraste */
const deltaColor = (n: number, onDarkFill = false) => {
  if (onDarkFill) return n > 0 ? "var(--ds-color-brand-green-9, #a3d988)" : n < 0 ? "#ffb4b4" : "rgba(255,255,255,0.75)";
  return n > 0 ? "var(--ds-color-content-positive)" : n < 0 ? "var(--ds-color-content-negative)" : "var(--ds-color-content-subdued)";
};

export default function UpstreamFunnel({ funnel }: { funnel: FunnelDay[] }) {
  const [dayIdx, setDayIdx] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const dark = useChartTheme().mode !== "light";
  const fill = (stage: string) => (dark ? DARK_FILL[stage] : CFD_COLORS[stage as keyof typeof CFD_COLORS]);
  const ink = dark ? "#ffffff" : "var(--ds-color-content-title)";
  const day = funnel[dayIdx];
  const prevLabel = funnel[dayIdx + 1] ? fmtDay(funnel[dayIdx + 1].date) : "dia anterior";

  const blocks = useMemo(() => {
    if (!day) return [];
    return [
      ...day.stages.map((s) => ({ stage: s.stage, count: s.count, previous: s.previous, delta: s.delta, entered: s.entered, left: s.left, cards: s.cards, exit: false })),
      {
        stage: "Selecionado para Desenvolvimento" as const,
        count: day.selected.count,
        previous: day.selected.previous,
        delta: day.selected.delta,
        entered: day.selected.entered,
        left: day.selected.left,
        cards: day.selected.cards,
        exit: true,
      },
    ];
  }, [day]);
  if (!day) return null;

  const max = Math.max(1, ...blocks.map((b) => b.count));
  const openBlock = blocks.find((b) => b.stage === open);

  return (
    <div className="theme-section flex flex-col">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-[11px] font-bold uppercase tracking-wide t-secondary">Funil do Upstream</h3>
          <p className="mt-0.5 text-[11px] t-muted">
            Business Definition a Selecionado para Desenvolvimento · evolução de {prevLabel} para {fmtDay(day.date)}
            {dayIdx === 0 ? " (hoje, até agora)" : ""}
          </p>
        </div>
        <label className="flex items-center gap-1.5 text-[11px] font-semibold t-secondary">
          Dia
          <select
            value={dayIdx}
            onChange={(e) => {
              setDayIdx(Number(e.target.value));
              setOpen(null);
            }}
            className="theme-input rounded-md py-0.5 text-[11px]"
          >
            {funnel.map((d, i) => (
              <option key={d.date} value={i}>
                {i === 0 ? `Hoje (${fmtDay(d.date)})` : i === 1 ? `Ontem (${fmtDay(d.date)})` : fmtDay(d.date)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
        {/* Funil */}
        <div className="flex flex-col items-center gap-1">
          <span className="ds-badge mb-1">Entraram do Backlog: {day.enteredFromBacklog}</span>
          {blocks.map((b, i) => {
            const width = `${Math.round(SHAPE[i] * (60 + 40 * (b.count / max)))}%`;
            const move = !b.exit ? day.moves[i] : null;
            const dots = b.cards.slice(0, MAX_DOTS);
            const active = open === b.stage;
            return (
              <div key={b.stage} className="flex w-full flex-col items-center">
                <button
                  type="button"
                  onClick={() => setOpen(active ? null : b.stage)}
                  title={`${b.stage}: ${b.count} cards (clique para listar)`}
                  className="flex min-h-[52px] flex-col items-center justify-center gap-1 px-6 py-1.5 text-center transition-opacity hover:opacity-90"
                  style={{
                    width,
                    minWidth: 220,
                    background: fill(b.stage),
                    // Etapas em trapézio; a saída (Selecionado) é um bloco reto, como o "balde" do compromisso
                    clipPath: b.exit ? undefined : "polygon(0 0, 100% 0, 93% 100%, 7% 100%)",
                    borderRadius: b.exit ? 10 : 0,
                    outline: active ? "2px solid var(--ds-color-content-primary)" : undefined,
                    color: ink,
                  }}
                >
                  <span className="max-w-full truncate text-[11px] font-semibold" title={`Ontem ${b.previous} → hoje ${b.count}: entraram ${b.entered}, saíram ${b.left}`}>
                    {b.stage} · {b.count} <span style={{ color: deltaColor(b.delta, dark) }}>(saldo {signed(b.delta)})</span>
                  </span>
                  {dots.length > 0 && (
                    <span className="flex max-w-full flex-wrap justify-center gap-[3px]">
                      {dots.map((c) => (
                        <a
                          key={c.key}
                          href={`${JIRA}${c.key}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          title={`${c.key} · ${c.summary}`}
                          className="block h-2.5 w-2.5 rounded-full border-2 transition-transform hover:scale-125"
                          style={
                            dark
                              ? { borderColor: "#ffffff", background: "rgba(255,255,255,0.85)" }
                              : { borderColor: "var(--ds-color-content-title)", background: "var(--ds-color-container-card-surface, #fff)" }
                          }
                        />
                      ))}
                      {b.cards.length > MAX_DOTS && <span className="text-[10px] font-semibold">+{b.cards.length - MAX_DOTS}</span>}
                    </span>
                  )}
                </button>
                {move && (
                  <p className="py-0.5 text-[10px] t-muted">
                    ↓ {move.forward} {move.forward === 1 ? "avançou" : "avançaram"} · ↑ {move.back} {move.back === 1 ? "voltou" : "voltaram"}
                  </p>
                )}
                {b.exit && day.toSelected.total > 0 && (
                  <p className="pt-1 text-[10px] t-muted">
                    +{day.toSelected.total} {day.toSelected.total === 1 ? "movido" : "movidos"} no dia ({Object.entries(day.toSelected.byOrigin).map(([o, n]) => `${o} ${n}`).join(" · ")})
                  </p>
                )}
              </div>
            );
          })}
        </div>

        {/* Legenda: evolução do dia */}
        <div className="rounded-lg p-3 text-[11px]" style={{ background: "var(--ds-color-feedback-neutral-surface)", color: "var(--ds-color-content-body)" }}>
          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--ds-color-content-caption)" }}>
            {prevLabel} → {fmtDay(day.date)}
          </p>
          {/* Conta de cada etapa: ontem → hoje, com quantos entraram e saíram (ontem + entraram − saíram = hoje) */}
          <ul className="space-y-1.5">
            {blocks.map((b) => (
              <li key={b.stage}>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5 font-semibold" style={{ color: "var(--ds-color-content-title)" }}>
                    <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: fill(b.stage), border: dark ? "1px solid var(--ds-color-primary-7, #846dfe)" : undefined }} />
                    <span className="truncate" title={b.stage}>{short(b.stage)}</span>
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {b.previous} → {b.count} <span style={{ color: deltaColor(b.delta) }}>(saldo {signed(b.delta)})</span>
                  </span>
                </div>
                <p className="pl-4 text-[10px] t-muted">
                  entraram {b.entered} · saíram {b.left}
                </p>
              </li>
            ))}
          </ul>
          <ul className="mt-2 space-y-1 border-t pt-2" style={{ borderColor: "var(--ds-color-container-divider-card)" }}>
            <li className="flex justify-between gap-2"><span>Entraram do Backlog</span><strong>{day.enteredFromBacklog}</strong></li>
            {day.moves.map((m) => (
              <li key={m.from} className="flex justify-between gap-2">
                <span className="min-w-0 truncate" title={`${m.from} → ${m.to}`}>{short(m.from)} → {short(m.to)}</span>
                <span className="shrink-0 tabular-nums">↓{m.forward} ↑{m.back}</span>
              </li>
            ))}
            <li className="flex justify-between gap-2"><span>Movidos para Selecionado</span><strong>{day.toSelected.total}</strong></li>
          </ul>
        </div>
      </div>

      {/* Lista da etapa clicada */}
      {openBlock && (
        <div className="mt-3">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--ds-color-content-caption)" }}>
            {openBlock.stage} · {openBlock.count} cards em {fmtDay(day.date)}
          </p>
          <ul className="max-h-48 overflow-y-auto rounded-lg text-[12px]" style={{ border: "1px solid var(--ds-color-container-divider-card)" }}>
            {openBlock.cards.length === 0 ? (
              <li className="px-3 py-2 t-muted">Nenhum card nesta etapa.</li>
            ) : (
              openBlock.cards.map((c) => (
                <li key={c.key} className="flex items-center gap-3 px-3 py-1.5 first:border-t-0" style={{ borderTop: "1px solid var(--ds-color-container-divider-card)" }}>
                  <a href={`${JIRA}${c.key}`} target="_blank" rel="noopener noreferrer" className="shrink-0 font-semibold hover:underline" style={{ color: "var(--ds-color-content-primary)" }}>
                    {c.key}
                  </a>
                  <span className="min-w-0 flex-1 truncate" title={c.summary}>{c.summary}</span>
                </li>
              ))
            )}
          </ul>
        </div>
      )}
      <p className="mt-2 text-[10px] t-muted">
        Saldo = quantidade de hoje − quantidade de ontem (ontem + entraram − saíram). Os avanços entre etapas incluem os cards que entraram e saíram no mesmo dia. Cada bolinha é um card (mouse mostra, clique abre no Jira). Clique numa etapa para listar os cards.
      </p>
    </div>
  );
}

/** Nome curto na legenda (sem quebrar a linha) */
function short(stage: string): string {
  return stage
    .replace("Refinamento de Negócio", "Ref. Negócio")
    .replace("Refinamento Técnico", "Ref. Técnico")
    .replace("Selecionado para Desenvolvimento", "Selecionado")
    .replace("Business Definition", "Business Def.");
}
