"use client";
/**
 * Aba "Apuração": consolidado da última release encerrada (ou da escolhida no seletor), com as sprints concluídas da
 * squad dentro dela. Regras em src/metrics/release-assessment.ts.
 */
import { useEffect, useState } from "react";
import type { ReleaseAssessmentResponse } from "@/services/release-assessment";
import FilterDropdown from "@/components/ui/FilterDropdown";
import R2Progress from "./R2Progress";

/** Progresso vazio enquanto a API do Progresso da Release responde */
const EMPTY_PROGRESS = {
  epics: { total: 0, done: 0, inProgress: 0, pending: 0 },
  features: { total: 0, done: 0, inProgress: 0, pending: 0 },
  releaseName: "",
  deadline: "",
};

const TZ = "America/Sao_Paulo";
const fmtIso = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: TZ });
const fmtDay = (ymd: string) => { const [y, m, d] = ymd.split("-"); return `${d}/${m}/${y}`; };
const days = (n: number | null) => (n === null ? "—" : `${n} ${n === 1 ? "dia" : "dias"}`);

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="theme-section min-w-0">
      <p className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--ds-color-content-caption)" }}>{label}</p>
      <p className="mt-1 text-2xl font-medium leading-tight" style={{ color: "var(--ds-color-content-title)" }}>{value}</p>
    </div>
  );
}

export default function ReleaseAssessmentView({ squadSlug, issueType }: { squadSlug: string; issueType?: string }) {
  const [release, setRelease] = useState<string | null>(null);
  const [data, setData] = useState<ReleaseAssessmentResponse | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;
    setState("loading");
    const qs = new URLSearchParams();
    if (release) qs.set("release", release);
    if (issueType) qs.set("issueType", issueType);
    const s = qs.toString();
    fetch(`/api/release-assessment/${squadSlug}${s ? `?${s}` : ""}`, { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.message || "Falha ao buscar a apuração");
        if (!cancelled) { setData(json as ReleaseAssessmentResponse); setState("ok"); }
      })
      .catch((e) => { if (!cancelled) { setMessage(e instanceof Error ? e.message : "Erro ao buscar a apuração"); setState("error"); } });
    return () => { cancelled = true; };
  }, [squadSlug, issueType, release]);

  const a = data?.assessment;
  const rel = data?.release;
  const count = a?.sprints.length ?? 0;

  return (
    <div className="mt-4 flex flex-col gap-4">
      {/* Filtro de Release no mesmo padrão dos filtros da Visão Geral (botão em pílula, escolha única) */}
      <div className="flex flex-wrap items-center gap-2">
        {data && data.releases.length > 0 && (
          <FilterDropdown
            single
            label="Release"
            summary={rel?.name ?? ""}
            groups={[{ id: "releases", options: data.releases.map((r) => ({ value: r.name, label: r.name, hint: `${fmtDay(r.startDate).slice(0, 5)} – ${fmtDay(r.releaseDate).slice(0, 5)}` })) }]}
            selected={[release ?? rel?.name ?? ""]}
            onApply={(values) => values[0] && setRelease(values[0])}
            disabled={state === "loading"}
          />
        )}
        {(state !== "ok" || !rel || count === 0) && (
          <p className="text-[11px] t-muted">
            {state === "loading" && "Consolidando as sprints da release…"}
            {state === "error" && message}
            {state === "ok" && !rel && "Ainda não há release encerrada para apurar."}
            {state === "ok" && rel && count === 0 && `A squad não teve sprints concluídas na ${rel.name.split(" - ")[0]}.`}
          </p>
        )}
      </div>

      {state === "ok" && a && count > 0 && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi label="Cycle Time P85" value={days(a.cycleTimeP85)} />
            <Kpi label="Bugs concluídos" value={String(a.bugs)} />
            <Kpi label="Sub-bugs concluídos" value={String(a.subBugs)} />
            <Kpi label="Tempo de correção" value={days(a.defectsP85)} />
          </div>

          <section className="theme-section">
            <h3 className="mb-3 text-[11px] font-bold uppercase tracking-wide t-secondary">Por sprint</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-[12px] tabular-nums">
                <thead>
                  <tr className="text-left text-[10px] uppercase tracking-wide t-muted">
                    <th className="py-1.5 pr-3 font-semibold">Sprint</th>
                    <th className="py-1.5 pr-3 font-semibold">Período</th>
                    <th className="py-1.5 pr-3 text-right font-semibold">Vazão</th>
                    <th className="py-1.5 pr-3 text-right font-semibold">Cycle Time P85</th>
                    <th className="py-1.5 pr-3 text-right font-semibold">Bugs</th>
                    <th className="py-1.5 pr-3 text-right font-semibold">Sub-bugs</th>
                    <th className="py-1.5 text-right font-semibold">Tempo de correção</th>
                  </tr>
                </thead>
                <tbody>
                  {a.sprints.map((s) => (
                    <tr key={s.id} className="border-t" style={{ borderColor: "var(--ds-color-container-divider-card)", color: "var(--ds-color-content-title)" }}>
                      <td className="py-1.5 pr-3 font-semibold">{s.name}</td>
                      <td className="py-1.5 pr-3 t-secondary">{fmtIso(s.startDate)} – {fmtIso(s.endDate)}</td>
                      <td className="py-1.5 pr-3 text-right">{s.throughput}</td>
                      <td className="py-1.5 pr-3 text-right">{days(s.cycleTimeP85)}</td>
                      <td className="py-1.5 pr-3 text-right">{s.bugs}</td>
                      <td className="py-1.5 pr-3 text-right">{s.subBugs}</td>
                      <td className="py-1.5 text-right">{days(s.defectsP85)}</td>
                    </tr>
                  ))}
                  <tr className="border-t font-semibold" style={{ borderColor: "var(--ds-color-container-divider-card)", color: "var(--ds-color-content-title)" }}>
                    <td className="py-1.5 pr-3">Release</td>
                    <td className="py-1.5 pr-3 t-secondary">{count} sprints</td>
                    <td className="py-1.5 pr-3 text-right">{a.throughput}</td>
                    <td className="py-1.5 pr-3 text-right">{days(a.cycleTimeP85)}</td>
                    <td className="py-1.5 pr-3 text-right">{a.bugs}</td>
                    <td className="py-1.5 pr-3 text-right">{a.subBugs}</td>
                    <td className="py-1.5 text-right">{days(a.defectsP85)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* Progresso da Release (Épicos e Features) da release escolhida no filtro: snapshot do último dia */}
      {rel && <R2Progress r2Progress={EMPTY_PROGRESS} squadSlug={squadSlug} release={rel.name} />}
    </div>
  );
}
