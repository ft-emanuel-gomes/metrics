"use client";
/**
 * CFD e Funil do Upstream (Computador de Bordo): busca os dados uma vez (/api/flow) e mostra o CFD na largura toda
 * e o Funil abaixo. Trocar o período refaz só o CFD (o Funil é sempre dos últimos 14 dias).
 */
import { useEffect, useState } from "react";
import FlowCfdChart from "./FlowCfdChart";
import UpstreamFunnel from "./UpstreamFunnel";
import type { FlowResponse } from "@/services/flow-cfd";
import { updatedLabel, useBordoVersion } from "@/lib/use-bordo-refresh";

/**
 * `flow` (filtro Fluxo do Computador de Bordo): "upstream" = CFD com os status do Upstream selecionados + Funil;
 * "downstream" = CFD com os status do Downstream selecionados, sem o Funil. Sem `flow`: todos os status + Funil.
 */
export default function FlowBoard({ squadSlug, issueType, flow }: { squadSlug: string; issueType?: string; flow?: "upstream" | "downstream" }) {
  const [period, setPeriod] = useState("sprints");
  const [data, setData] = useState<(FlowResponse & { updatedAt?: string }) | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const bordoVersion = useBordoVersion(squadSlug);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const qs = new URLSearchParams({ period });
    if (issueType) qs.set("issueType", issueType);
    fetch(`/api/flow/${squadSlug}?${qs.toString()}`, { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.message || "Falha ao buscar o CFD e o Funil");
        if (!cancelled) {
          setData(json as FlowResponse & { updatedAt?: string });
          setError("");
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Erro ao buscar o CFD e o Funil");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [squadSlug, issueType, period, bordoVersion]);

  if (!data) {
    return (
      <div className="theme-section">
        <h3 className="text-[11px] font-bold uppercase tracking-wide t-secondary">{flow === "downstream" ? "CFD — fluxo acumulado" : "CFD e Funil do Upstream"}</h3>
        <p className="py-10 text-center text-[11px]" style={{ color: error ? "var(--ds-color-content-negative)" : undefined }}>
          {error || <span className="t-muted">Montando o fluxo pelo histórico dos cards… (a primeira leitura pode levar alguns segundos)</span>}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <FlowCfdChart cfd={data.cfd} period={data.period} periodLabel={data.periodLabel} onPeriod={setPeriod} loading={loading} updated={updatedLabel(data.updatedAt)} initialFlow={flow} />
      {flow !== "downstream" && <UpstreamFunnel funnel={data.funnel} />}
    </div>
  );
}
