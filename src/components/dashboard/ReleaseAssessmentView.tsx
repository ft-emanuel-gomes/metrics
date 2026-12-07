"use client";
/**
 * Aba "Apuração": consolidado da última release encerrada (ou da escolhida no seletor), com as sprints concluídas da
 * squad dentro dela. Regras em src/metrics/release-assessment.ts.
 */
import { useEffect, useState } from "react";
import type { ReleaseAssessmentResponse } from "@/services/release-assessment";

const TZ = "America/Sao_Paulo";
const fmtIso = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: TZ });
const fmtDay = (ymd: string) => { const [y, m, d] = ymd.split("-"); return `${d}/${m}/${y}`; };
const days = (n: number | null) => (n === null ? "—" : `${n} ${n === 1 ? "dia" : "dias"}`);

function Kpi({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="theme-section min-w-0">
      <p className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--ds-color-content-caption)" }}>{label}</p>
      <p className="mt-1 text-2xl font-medium leading-tight" style={{ color: "var(--ds-color-content-title)" }}>{value}</p>
      <p className="mt-1 text-[11px] t-muted">{hint}</p>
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
    <div className="mt-5 flex flex-col gap-4">
      <section className="theme-section">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-[11px] font-bold uppercase tracking-wide t-secondary">Apuração da release{rel ? ` — ${rel.name}` : ""}</h3>
          {data && data.releases.length > 0 && (
            <label className="flex items-center gap-1.5 text-[11px] font-semibold t-secondary">
              Release
              <select
                value={release ?? rel?.name ?? ""}
                onChange={(e) => setRelease(e.target.value)}
                className="theme-input rounded-md py-0.5 text-[11px]"
                aria-label="Escolher a release da apuração"
              >
                {data.releases.map((r) => (
                  <option key={r.name} value={r.name}>{r.name} ({fmtDay(r.startDate)} – {fmtDay(r.releaseDate)})</option>
                ))}
              </select>
            </label>
          )}
        </div>
        <p className="mt-2 text-[11px] t-muted">
          {state === "loading" && "Consolidando as sprints da release…"}
          {state === "error" && message}
          {state === "ok" && !rel && "Ainda não há release encerrada para apurar."}
          {state === "ok" && rel && count === 0 && `A squad não teve sprints concluídas na ${rel.name.split(" - ")[0]}.`}
          {state === "ok" && rel && count > 0 && (
            <>
              {count} {count === 1 ? "sprint concluída" : "sprints concluídas"} na release ({fmtDay(rel.startDate)} a {fmtDay(rel.releaseDate)}):{" "}
              {a!.sprints.map((s) => s.name).join(", ")}.
            </>
          )}
        </p>
      </section>

      {state === "ok" && a && count > 0 && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi label="Cycle Time (mediana)" value={days(a.cycleTimeMedian)} hint={`Mediana dos P85 das ${count} sprints · ${a.throughput} cards concluídos`} />
            <Kpi label="Bugs concluídos" value={String(a.bugs)} hint={`Correção (mediana dos P85): ${days(a.bugMedian)}`} />
            <Kpi label="Sub-bugs concluídos" value={String(a.subBugs)} hint={`Correção (mediana dos P85): ${days(a.subBugMedian)}`} />
            <Kpi label="Correção de defeitos (mediana)" value={days(a.defectsMedian)} hint={`Bugs e Sub-bugs juntos · ${a.bugs + a.subBugs} defeitos`} />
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
                    <th className="py-1.5 text-right font-semibold">Correção P85</th>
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
                      <td className="py-1.5 text-right">{days(s.defectsP85 ?? 0)}</td>
                    </tr>
                  ))}
                  <tr className="border-t font-semibold" style={{ borderColor: "var(--ds-color-container-divider-card)", color: "var(--ds-color-content-title)" }}>
                    <td className="py-1.5 pr-3">Release</td>
                    <td className="py-1.5 pr-3 t-secondary">{count} sprints</td>
                    <td className="py-1.5 pr-3 text-right">{a.throughput}</td>
                    <td className="py-1.5 pr-3 text-right">{days(a.cycleTimeMedian)} <span className="text-[10px] font-normal t-muted">mediana</span></td>
                    <td className="py-1.5 pr-3 text-right">{a.bugs}</td>
                    <td className="py-1.5 pr-3 text-right">{a.subBugs}</td>
                    <td className="py-1.5 text-right">{days(a.defectsMedian)} <span className="text-[10px] font-normal t-muted">mediana</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-[11px] leading-relaxed t-muted">
              Cycle Time e correção de defeitos da release = mediana dos P85 das sprints (com número par de sprints, média dos dois do meio, arredondada para cima).
              Sprint sem defeito medido conta como 0 dia na mediana de correção. Os números de cada sprint são os mesmos da Visão Geral; o filtro de Tipos vale para Vazão e Cycle Time.
            </p>
          </section>
        </>
      )}
    </div>
  );
}
