"use client";
/**
 * Peças visuais do tamanho de camiseta (T-Shirt Size), usadas na Vazão por tamanho (Visão Geral) e na Capacidade
 * da Sprint (Computador de Bordo). Regra em src/metrics/tshirt-size.ts.
 */
import { useState } from "react";
import { TSHIRT_SIZES, type SizeComparisonRow, type SizeReading, type SizedCard, type TShirtCounts, type TShirtSize } from "@/metrics/tshirt-size";

/** Cores do DS: P, M e G em tons de roxo (do claro ao escuro); GG no vermelho (ideal quebrar). */
export const SIZE_STYLE: Record<TShirtSize, { bg: string; fg: string }> = {
  P: { bg: "var(--ds-color-brand-purple-8)", fg: "var(--ds-color-brand-purple-2)" },
  M: { bg: "var(--ds-color-brand-purple-6)", fg: "#ffffff" },
  G: { bg: "var(--ds-color-brand-purple-4)", fg: "#ffffff" },
  GG: { bg: "var(--ds-color-brand-red-6)", fg: "#ffffff" },
};

export const SIZE_RULE_TEXT =
  "As horas de cada card (o maior entre a estimativa do card e a soma das subtasks, sem as canceladas) viram tamanho pela faixa, com 8h por dia: até 32h (4 dias) é P, até 56h (7 dias) é M, até 80h (10 dias) é G e acima disso é GG. GG acima de 120h (mais de 15 dias) recebe o selo \"acima de 15 dias\". Card sem estimativa fica à parte.";

export const SIZE_HINT: Record<TShirtSize, string> = {
  P: "até 4 dias (até 32h): cabe com folga e tem caminho conhecido",
  M: "5 a 7 dias (até 56h): trabalho de uma semana, com algumas decisões no caminho",
  G: "8 a 10 dias (até 80h): ocupa quase a sprint inteira de uma pessoa",
  GG: "11 a 15 dias (acima de 80h): ideal quebrar antes de entrar na sprint",
};

export function SizeBadge({ size, overMax }: { size: TShirtSize | null; overMax?: boolean }) {
  if (size === null) {
    return (
      <span className="inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ background: "var(--ds-color-feedback-alert-surface)", color: "var(--ds-color-feedback-alert-label)" }}>
        Sem estimativa
      </span>
    );
  }
  const s = SIZE_STYLE[size];
  return (
    <span className="inline-flex items-center gap-1">
      <span className="inline-flex min-w-[24px] justify-center rounded-full px-2 py-0.5 text-[10px] font-bold" style={{ background: s.bg, color: s.fg }} title={SIZE_HINT[size]}>
        {size}
      </span>
      {overMax && (
        <span className="rounded-full px-1.5 py-0.5 text-[9px] font-semibold" style={{ background: "var(--ds-color-feedback-negative-surface)", color: "var(--ds-color-feedback-negative-label)" }}>
          acima de 15 dias
        </span>
      )}
    </span>
  );
}

const JIRA_BROWSE = "https://montebravo.atlassian.net/browse/";

/** Tabela Card · Horas · Tamanho (também usada na Capacidade da Sprint). */
export function SizedCardTable({ cards }: { cards: { key: string; summary?: string; hours: number; size: TShirtSize | null; overMax?: boolean }[] }) {
  if (cards.length === 0) return <p className="text-[11px] t-muted">Nenhum card.</p>;
  return (
    <table className="w-full text-[11px]">
      <thead>
        <tr className="text-left text-[10px] uppercase tracking-wide t-muted">
          <th className="py-1 pr-2 font-semibold">Card</th>
          <th className="py-1 pr-2 font-semibold">Horas</th>
          <th className="py-1 font-semibold">Tamanho</th>
        </tr>
      </thead>
      <tbody>
        {[...cards].sort((a, b) => b.hours - a.hours).map((c) => (
          <tr key={c.key} className="border-t" style={{ borderColor: "var(--ds-color-container-divider-card)" }}>
            <td className="py-1 pr-2">
              <a href={`${JIRA_BROWSE}${c.key}`} target="_blank" rel="noopener noreferrer" className="font-semibold hover:underline" style={{ color: "var(--ds-color-content-primary)" }}>{c.key}</a>
              {c.summary && <span className="ml-1.5 t-secondary">{c.summary}</span>}
            </td>
            <td className="py-1 pr-2 whitespace-nowrap" style={{ color: "var(--ds-color-content-title)" }}>{c.hours > 0 ? `${Math.round(c.hours * 10) / 10}h` : "—"}</td>
            <td className="py-1"><SizeBadge size={c.size} overMax={c.overMax} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Comprometido por tamanho (Capacidade da Sprint e Backlog estimado): contadores P, M, G e GG, alerta de GG e a
 * lista de cards (Card · Horas · Tamanho) sob demanda. O tamanho aparece assim que a estimativa entra no Jira.
 */
export function CommittedSizes({
  sizes,
  title = "Comprometido nesta sprint",
}: {
  sizes: { counts: TShirtCounts; cards: SizedCard[] };
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const c = sizes.counts;
  if (sizes.cards.length === 0) return null;
  return (
    <div className="mt-4 border-t pt-3" style={{ borderColor: "var(--ds-color-container-divider-card)" }}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[10px] uppercase tracking-wide" style={{ color: "var(--ds-color-content-caption)" }}>
          {title} · por tamanho
        </p>
        <button type="button" onClick={() => setOpen((v) => !v)} className="text-[11px] font-semibold hover:underline" style={{ color: "var(--ds-color-content-primary)" }} aria-expanded={open}>
          {open ? "Ocultar cards" : `Ver os ${sizes.cards.length} cards`}
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {TSHIRT_SIZES.map((s) => {
          const alert = s === "GG" && c.GG > 0;
          return (
            <div
              key={s}
              className="rounded-lg border px-3 py-2"
              title={SIZE_HINT[s]}
              style={{ borderColor: alert ? "var(--ds-color-feedback-negative-label)" : "var(--ds-color-container-divider-card)" }}
            >
              <SizeBadge size={s} />
              <p className="mt-1 text-2xl font-medium leading-none" style={{ color: alert ? "var(--ds-color-feedback-negative-label)" : "var(--ds-color-content-title)" }}>{c[s]}</p>
            </div>
          );
        })}
        <div className="rounded-lg border px-3 py-2" style={{ borderColor: c.none > 0 ? "var(--ds-color-feedback-alert-label)" : "var(--ds-color-container-divider-card)" }}>
          <SizeBadge size={null} />
          <p className="mt-1 text-2xl font-medium leading-none" style={{ color: c.none > 0 ? "var(--ds-color-feedback-alert-label)" : "var(--ds-color-content-title)" }}>{c.none}</p>
        </div>
      </div>
      {(c.GG > 0 || c.none > 0) && (
        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] t-secondary">
          <span className="rounded-full border px-2 py-0.5 text-[10px] font-semibold" style={{ borderColor: "var(--ds-color-feedback-negative-label)", color: "var(--ds-color-feedback-negative-label)" }}>Atenção</span>
          {c.GG > 0 && (
            <span>
              Há {c.GG} GG comprometido{c.GG > 1 ? "s" : ""}{c.overMax > 0 ? ` (${c.overMax} acima de 15 dias)` : ""}. Vale quebrar antes de começar.
            </span>
          )}
          {c.none > 0 && <span>{c.none} card{c.none > 1 ? "s" : ""} sem estimativa: estimar antes de comprometer.</span>}
        </p>
      )}
      {open && (
        <div className="mt-3 max-h-[360px] overflow-y-auto">
          <SizedCardTable cards={sizes.cards} />
        </div>
      )}
    </div>
  );
}

const READING: Record<SizeReading, { text: string; color: string }> = {
  dentro: { text: "Dentro do histórico", color: "var(--ds-color-feedback-positive-label)" },
  atencao: { text: "Atenção, no limite", color: "var(--ds-color-feedback-alert-label)" },
  acima: { text: "Acima do histórico", color: "var(--ds-color-feedback-negative-label)" },
  quebrar: { text: "Quebrar antes", color: "var(--ds-color-feedback-negative-label)" },
};

/**
 * Histórico × compromisso (Backlog estimado): mediana e P85 das 3 últimas sprints concluídas × próxima sprint, por
 * tamanho, com a leitura em 3 faixas. Sinaliza antes de o time se comprometer com algo muito fora do que costuma entregar.
 */
export function SizeComparisonTable({
  comparison,
}: {
  comparison: {
    sprints: string[];
    rows: SizeComparisonRow[];
    current?: { name: string; included: boolean; elapsedPct: number; counts?: TShirtCounts };
  };
}) {
  const flagged = comparison.rows.filter((r) => r.reading !== "dentro");
  const cur = comparison.current;
  // Vigente no histórico (depois de 50% dos dias corridos): "3 últimas sprints + vigente"
  const closedCount = comparison.sprints.length - (cur?.included ? 1 : 0);
  const header = cur?.included ? `${closedCount} últimas sprints + vigente` : `${closedCount} últimas sprints`;
  const th = "py-1 pr-2 font-semibold";
  return (
    <div className="mt-4">
      <p className="mb-2 text-[10px] uppercase tracking-wide" style={{ color: "var(--ds-color-content-caption)" }}>
        Histórico × próxima sprint
      </p>
      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-left text-[10px] uppercase tracking-wide t-muted">
            <th rowSpan={2} className={`${th} align-bottom`}>Tamanho</th>
            <th colSpan={2} className={`${th} border-b pb-1`} style={{ borderColor: "var(--ds-color-container-divider-card)" }} title={comparison.sprints.join(", ")}>{header}</th>
            <th rowSpan={2} className={`${th} align-bottom`}>Próxima sprint</th>
            <th rowSpan={2} className="py-1 align-bottom font-semibold">Leitura</th>
          </tr>
          <tr className="text-left text-[10px] uppercase tracking-wide t-muted">
            <th className={th} title="O que a squad costuma entregar (valor do meio)">Mediana</th>
            <th className={th} title="O limite do que a squad já entregou (85% das sprints ficaram até aqui)">P85</th>
          </tr>
        </thead>
        <tbody>
          {comparison.rows.map((r) => (
            <tr key={r.size} className="border-t" style={{ borderColor: "var(--ds-color-container-divider-card)" }}>
              <td className="py-1.5 pr-2"><SizeBadge size={r.size} /></td>
              <td className="py-1.5 pr-2" style={{ color: "var(--ds-color-content-title)" }}>{r.median}</td>
              <td className="py-1.5 pr-2" style={{ color: "var(--ds-color-content-title)" }}>{r.p85}</td>
              <td className="py-1.5 pr-2" style={{ color: "var(--ds-color-content-title)" }}>{r.next}</td>
              <td className="py-1.5">
                <span className="inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold" style={{ borderColor: READING[r.reading].color, color: READING[r.reading].color }}>
                  {READING[r.reading].text}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-[11px] leading-relaxed t-muted">
        {flagged.length === 0
          ? `O backlog está dentro do que a squad entregou em ${comparison.sprints.join(", ")}. `
          : ""}
        Mediana e P85 dos cards concluídos por sprint em {comparison.sprints.join(", ")}
        {cur?.included ? ` (${cur.name} com o concluído até agora)` : ""}. Até a mediana: dentro do histórico. Entre a mediana e o P85: atenção, no limite do que a squad já entregou. Acima do P85: acima do histórico. GG: ideal quebrar antes de entrar na sprint.
      </p>
      {cur && (
        <p className="mt-1 text-[11px] leading-relaxed t-muted">
          {cur.included
            ? `${cur.name} (vigente, ${cur.elapsedPct}% dos dias): concluído até agora ${TSHIRT_SIZES.map((s) => `${s} ${cur.counts?.[s] ?? 0}`).join(" · ")}.`
            : `${cur.name} (vigente) entra no histórico a partir de 50% dos dias corridos (hoje ${cur.elapsedPct}%).`}
        </p>
      )}
    </div>
  );
}