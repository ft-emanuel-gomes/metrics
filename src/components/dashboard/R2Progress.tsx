"use client";

import { useEffect, useState } from "react";
import type { R2ProgressResult, R2ItemCount } from "@/metrics/r2-progress";
import ScopeDonut from "./ScopeDonut";

interface ReleaseOptionDto {
  name: string;
  state: "active" | "closed";
  startDate: string;
  releaseDate: string;
}

interface ReleaseProgressDto extends R2ProgressResult {
  state: "active" | "closed";
  releaseEndDate: string;
  snapshotDate?: string;
}

interface R2ProgressProps {
  /** Progresso da release vigente já carregado pela página (mostrado enquanto a API responde) */
  r2Progress: R2ProgressResult;
  /** Dentro de outro card (Resumo executivo): sem moldura própria e donuts menores */
  embedded?: boolean;
  /** Com o slug, aparece o filtro de Release (vigente em tempo real, anteriores por snapshot) */
  squadSlug?: string;
  /** Avisa quem usa o componente se a release exibida é a vigente ou uma encerrada (ex.: esconder o selo de bloqueio da sprint) */
  onReleaseStateChange?: (state: "active" | "closed") => void;
}

function plural(n: number, one: string, many: string) {
  return n === 1 ? one : many;
}

function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function ScopeBlock({ title, item, size = 128 }: { title: string; item: R2ItemCount; size?: number }) {
  const replanned = item.replanned ?? 0;
  const canceled = item.canceled ?? 0;
  const rows = [
    { label: "Concluído", value: item.done, badge: "ds-badge-positive", dot: "var(--ds-color-content-positive)" },
    { label: "Em andamento", value: item.inProgress, badge: "ds-badge-primary", dot: "var(--ds-color-content-primary)" },
    { label: "Pendente", value: item.pending, badge: "", dot: "var(--ds-color-content-disabled)" },
    { label: "Replanejado", value: replanned, badge: "ds-badge-alert", dot: "var(--ds-color-container-border-alert)" },
    { label: "Cancelado/Rejeitado", value: canceled, badge: "ds-badge-negative", dot: "var(--ds-color-content-negative)" },
  ];

  return (
    <div className="flex flex-col items-center">
      <p className="mb-3 text-[11px] font-semibold t-accent">
        {title} <span className="t-muted font-normal">({item.total})</span>
      </p>
      <div className="flex flex-col items-center gap-3">
        <ScopeDonut done={item.done} inProgress={item.inProgress} pending={item.pending} replanned={replanned} canceled={canceled} size={size} />
        <ul className="space-y-1.5">
          {rows.map((r) => (
            <li key={r.label} className="flex items-center gap-2 text-[12px]">
              <span className="w-14 text-right tabular-nums t-secondary">
                {r.value} {plural(r.value, "item", "itens")}
              </span>
              <span className={`ds-badge ${r.badge}`}>
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: r.dot }} />
                {r.label}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * Progresso da Release em donuts: Épicos e Features separados (não misturados), com o % concluído no cabeçalho.
 * Filtro de Release: a vigente é tempo real; as anteriores vêm do snapshot do último dia da release.
 */
export default function R2Progress({ r2Progress, embedded = false, squadSlug, onReleaseStateChange }: R2ProgressProps) {
  const [releases, setReleases] = useState<ReleaseOptionDto[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [fetched, setFetched] = useState<ReleaseProgressDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!squadSlug) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    const qs = selected ? `?release=${encodeURIComponent(selected)}` : "";
    fetch(`/api/release-progress/${squadSlug}${qs}`, { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.message || "Falha ao buscar o progresso da release");
        if (cancelled) return;
        setReleases(json.releases as ReleaseOptionDto[]);
        setFetched(json.progress as ReleaseProgressDto);
      })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : "Erro ao buscar o progresso da release"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [squadSlug, selected, tick]);

  // Release vigente: atualiza a cada 2 min (tempo real). Encerrada é snapshot e não muda.
  const activeState = fetched?.state === "active";
  const releaseState = fetched?.state;
  useEffect(() => {
    if (releaseState) onReleaseStateChange?.(releaseState);
  }, [releaseState, onReleaseStateChange]);
  useEffect(() => {
    if (!squadSlug || !activeState) return;
    const id = setInterval(() => setTick((n) => n + 1), 120_000);
    return () => clearInterval(id);
  }, [squadSlug, activeState]);

  const view: R2ProgressResult = fetched ?? r2Progress;
  const { epics, features, riskInsight } = view;
  const total = epics.total + features.total;
  const done = epics.done + features.done;
  const donePct = total > 0 ? Math.round((done / total) * 100) : 0;
  const donutSize = embedded ? 112 : 128;
  const closed = fetched?.state === "closed";
  const current = selected ?? fetched?.releaseName ?? "";

  const selectCls = "theme-input min-w-0 max-w-full truncate rounded-md py-0.5 text-[11px]";

  return (
    <div className={embedded ? "" : "theme-section"}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: "var(--ds-color-content-caption)" }}>
          Progresso da Release — Épicos e Features
        </p>
        <span className="ds-badge ds-badge-positive shrink-0">{donePct}% concluído</span>
      </div>

      {squadSlug && releases.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
          <label className="flex min-w-0 max-w-full items-center gap-1.5 text-[11px] font-semibold t-secondary">
            Release
            <select
              value={current}
              onChange={(e) => setSelected(e.target.value)}
              className={selectCls}
              aria-label="Escolher a release do Progresso da Release"
            >
              {releases.map((r) => (
                <option key={r.name} value={r.name}>
                  {r.name}{r.state === "active" ? " · vigente" : ""} ({fmtDate(r.startDate)} – {fmtDate(r.releaseDate)})
                </option>
              ))}
            </select>
          </label>
          {fetched && (
            <span className="text-[11px] t-muted">
              {closed ? `Snapshot de ${fmtDate(fetched.snapshotDate ?? fetched.releaseEndDate)}` : "Tempo real"}
            </span>
          )}
        </div>
      )}

      <div className={loading ? "opacity-60 transition-opacity" : "transition-opacity"} aria-busy={loading}>
        <div className="grid grid-cols-[1fr_auto_1fr] gap-4">
          <ScopeBlock title="Épicos" item={epics} size={donutSize} />
          {/* Divisor vertical entre Épicos e Features */}
          <div
            className="w-px self-stretch"
            style={{ background: "var(--ds-color-container-divider-card)" }}
            aria-hidden="true"
          />
          <ScopeBlock title="Features" item={features} size={donutSize} />
        </div>
      </div>

      {error && (
        <p className="mt-3 text-center text-[11px]" style={{ color: "var(--ds-color-content-negative)" }}>{error}</p>
      )}

      {riskInsight && !closed && (
        <p className="mt-4 text-center text-[10px] font-medium text-[color:var(--ds-color-content-alert)]">
          {riskInsight}
        </p>
      )}
      {closed && fetched && (
        <p className="mt-4 text-center text-[10px] font-medium t-muted">
          Release encerrada em {fmtDate(fetched.releaseEndDate)}. Replanejado = esteve na release e saiu.
        </p>
      )}
    </div>
  );
}

