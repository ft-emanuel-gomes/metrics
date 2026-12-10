"use client";
/**
 * WIP Upstream (Computador de Bordo): cards de Backlog a Selecionado para Desenvolvimento, mesmo fora de sprint,
 * na mesma visão do WIP Aging. Idade = dias corridos desde a última entrada no Upstream. Sem Kaizen e Design.
 * Regras em src/services/upstream-wip.ts.
 */
import { useEffect, useState } from "react";
import WipAgingChart from "./WipAgingChart";
import type { UpstreamWipResponse } from "@/services/upstream-wip";
import { updatedLabel, useBordoVersion } from "@/lib/use-bordo-refresh";

interface UpstreamWipCardProps {
  squadSlug: string;
  issueType?: string;
  /** Percentis do Cycle Time da squad (mesmas faixas do WIP Aging) */
  percentiles?: { p50: number | null; p85: number | null; p95: number | null };
}

const TITLE = "WIP Upstream — Backlog a Selecionado para Desenvolvimento";

export default function UpstreamWipCard({ squadSlug, issueType, percentiles }: UpstreamWipCardProps) {
  const [data, setData] = useState<(UpstreamWipResponse & { updatedAt?: string }) | null>(null);
  const [error, setError] = useState("");
  const bordoVersion = useBordoVersion(squadSlug);

  useEffect(() => {
    let cancelled = false;
    setError("");
    const qs = issueType ? `?issueType=${encodeURIComponent(issueType)}` : "";
    fetch(`/api/upstream-wip/${squadSlug}${qs}`, { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.message || "Falha ao buscar o WIP Upstream");
        if (!cancelled) setData(json as UpstreamWipResponse & { updatedAt?: string });
      })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : "Erro ao buscar o WIP Upstream"); });
    return () => { cancelled = true; };
  }, [squadSlug, issueType, bordoVersion]);

  if (!data) {
    return (
      <div className="theme-section flex flex-col">
        <h3 className="text-[11px] font-bold uppercase tracking-wide t-secondary">{TITLE}</h3>
        <p className="py-10 text-center text-[11px]" style={{ color: error ? "var(--ds-color-content-negative)" : undefined }}>
          {error || <span className="t-muted">Buscando os cards do Upstream…</span>}
        </p>
      </div>
    );
  }

  return (
    <WipAgingChart
      wipAging={data.wip}
      percentiles={percentiles}
      title={TITLE}
      columns={data.columns}
      badge={updatedLabel(data.updatedAt)}
      agePlace="no upstream"
      emptyText="Nenhum card no Upstream."
    />
  );
}
