"use client";
/**
 * Regras das métricas (Central Administrativa, só administradores): status de início do Cycle Time, status Ativos e de
 * Espera da Eficiência de Fluxo (perfis Engenharia e Design) e status de início do WIP Aging (Downstream e Upstream).
 * Cada mudança vale a partir de uma data e NUNCA altera o passado. Regras em src/metrics/metric-rules.ts.
 */
import { useEffect, useMemo, useState } from "react";
import { BORDER, Message, Section, api } from "./admin-ui";
import type { EfficiencyLists, MetricRules, RulesVersion } from "@/metrics/metric-rules";

interface Payload {
  versions: RulesVersion[];
  current: MetricRules;
  defaults: MetricRules;
  today: string;
  minEffectiveFrom: string;
  options: { start: string[]; upstreamStart: string[]; efficiency: string[] };
}

type Kind = "active" | "wait" | "out";
const KIND_LABEL: Record<Kind, string> = { active: "Ativo", wait: "Espera", out: "Fora" };
const fmtYmd = (ymd: string) => ymd.split("-").reverse().join("/");
const fmtWhen = (iso?: string) =>
  iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
const BASE_FROM = "2000-01-01";

const kindOf = (lists: EfficiencyLists, status: string): Kind => (lists.active.includes(status) ? "active" : lists.wait.includes(status) ? "wait" : "out");
const withKind = (lists: EfficiencyLists, status: string, kind: Kind, order: string[]): EfficiencyLists => {
  const rest = (xs: string[]) => xs.filter((s) => s !== status);
  const put = (xs: string[]) => [...xs, status].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return { active: kind === "active" ? put(rest(lists.active)) : rest(lists.active), wait: kind === "wait" ? put(rest(lists.wait)) : rest(lists.wait) };
};

/** Resumo de uma versão das regras em uma linha */
function summarize(r: MetricRules): string {
  return [
    `Cycle Time: ${r.cycleTime.startStatus}`,
    `Eficiência (Eng.): ${r.efficiency.engineering.active.length} ativos, ${r.efficiency.engineering.wait.length} em espera`,
    `Eficiência (Design): ${r.efficiency.design.active.length} ativos, ${r.efficiency.design.wait.length} em espera`,
    `WIP Aging: ${r.wipAging.downstreamStartStatus} (Downstream), ${r.wipAging.upstreamStartStatus} (Upstream)`,
  ].join(" · ");
}

function StartSelect({ label, value, options, onChange, hint }: { label: string; value: string; options: string[]; onChange: (v: string) => void; hint: string }) {
  return (
    <div className="mb-3">
      <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--ds-color-content-caption)" }}>{label}</label>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="theme-input w-64 max-w-full rounded-md text-[13px]">
        {options.map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
      </select>
      <p className="mt-1 text-[11px] t-muted">{hint}</p>
    </div>
  );
}

export function MetricRulesPanel() {
  const [data, setData] = useState<Payload | null>(null);
  const [draft, setDraft] = useState<MetricRules | null>(null);
  const [from, setFrom] = useState("");
  const [profile, setProfile] = useState<"engineering" | "design">("engineering");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const apply = (d: Payload, keepDraft = false) => {
    setData(d);
    // O formulário começa na última versão (inclusive a agendada), para editar a partir do que já está definido
    const latest = d.versions[d.versions.length - 1]?.rules ?? d.current;
    if (!keepDraft) setDraft(JSON.parse(JSON.stringify(latest)));
    setFrom((cur) => (cur && cur >= d.minEffectiveFrom ? cur : d.minEffectiveFrom));
  };
  useEffect(() => {
    api<Payload>("/api/admin/metric-rules").then((d) => apply(d)).catch((e) => setMsg({ tone: "error", text: (e as Error).message }));
  }, []);

  const latest = data ? data.versions[data.versions.length - 1]?.rules ?? data.current : null;
  const changed = useMemo(() => !!draft && !!latest && JSON.stringify(draft) !== JSON.stringify(latest), [draft, latest]);
  const invalidDate = !data || !from || from < data.minEffectiveFrom;
  const noActive = !!draft && (draft.efficiency.engineering.active.length === 0 || draft.efficiency.design.active.length === 0);

  async function save() {
    if (!draft || !changed || invalidDate || noActive) return;
    setSaving(true);
    setMsg(null);
    try {
      const d = await api<Payload>("/api/admin/metric-rules", { method: "PUT", body: JSON.stringify({ rules: draft, effectiveFrom: from }) });
      apply(d);
      setMsg({ tone: "ok", text: `Agendado a partir de ${fmtYmd(from)}. Sprints que começam a partir dessa data e o WIP Aging passam a usar as regras novas; a sprint vigente e as anteriores não mudam.` });
    } catch (e) {
      setMsg({ tone: "error", text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  }

  async function cancel(effectiveFrom: string) {
    setSaving(true);
    setMsg(null);
    try {
      apply(await api<Payload>(`/api/admin/metric-rules?effectiveFrom=${effectiveFrom}`, { method: "DELETE" }));
      setMsg({ tone: "ok", text: `Agendamento de ${fmtYmd(effectiveFrom)} cancelado.` });
    } catch (e) {
      setMsg({ tone: "error", text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  }

  if (!data || !draft) {
    return (
      <Section title="Regras das métricas">
        <p className="text-[12px] t-muted">{msg?.text ?? "Carregando…"}</p>
      </Section>
    );
  }

  const lists = draft.efficiency[profile];
  const versions = [...data.versions].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  const inForce = versions.find((v) => v.effectiveFrom <= data.today)?.effectiveFrom;
  const set = (fn: (r: MetricRules) => void) =>
    setDraft((cur) => {
      if (!cur) return cur;
      const next = JSON.parse(JSON.stringify(cur)) as MetricRules;
      fn(next);
      return next;
    });

  return (
    <div className="flex flex-col gap-4">
      <Section
        title="Regras das métricas"
        description="Defina por tela, sem alterar o sistema, a partir de qual status cada métrica passa a contar. Cada mudança vale a partir de uma data e nunca altera o passado: a sprint usa a regra vigente na data de início dela, e o WIP Aging (tempo real) usa a vigente hoje. Vale para todas as squads."
      >
        {/* Cycle Time */}
        <div className="mb-5">
          <h3 className="mb-2 text-[12px] font-bold" style={{ color: "var(--ds-color-content-title)" }}>Cycle Time</h3>
          <StartSelect
            label="Começa a contar em"
            value={draft.cycleTime.startStatus}
            options={data.options.start}
            onChange={(v) => set((r) => { r.cycleTime.startStatus = v; })}
            hint="Conta da primeira entrada neste status ou em qualquer status depois dele (na ordem do fluxo). Voltar para antes dele zera e recomeça. O fim é sempre a última conclusão (Concluído)."
          />
        </div>

        {/* Eficiência de Fluxo */}
        <div className="mb-5">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h3 className="text-[12px] font-bold" style={{ color: "var(--ds-color-content-title)" }}>Eficiência de Fluxo</h3>
            {(["engineering", "design"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setProfile(p)}
                className="rounded-full px-3 py-0.5 text-[11px] font-semibold"
                style={profile === p ? { background: "var(--ds-color-feedback-primary-surface)", color: "var(--ds-color-feedback-primary-label)" } : { background: "var(--ds-color-feedback-neutral-surface)", color: "var(--ds-color-content-body)" }}
              >
                {p === "engineering" ? "Engenharia" : "Design"}
              </button>
            ))}
          </div>
          <p className="mb-2 text-[11px] t-muted">
            Eficiência = tempo em status Ativos ÷ (Ativos + Espera). Status marcados como Fora não entram na conta. O perfil Design vale para os cards do tipo Design.
          </p>
          <div className="overflow-hidden rounded-lg" style={{ border: BORDER }}>
            {data.options.efficiency.map((status, i) => {
              const k = kindOf(lists, status);
              return (
                <div key={status} className="flex items-center justify-between gap-3 px-3 py-1.5 text-[12px]" style={{ borderTop: i === 0 ? undefined : BORDER, color: "var(--ds-color-content-title)" }}>
                  <span>{status}</span>
                  <div className="flex gap-1" role="radiogroup" aria-label={`Classe de ${status}`}>
                    {(["active", "wait", "out"] as const).map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        role="radio"
                        aria-checked={k === kind}
                        onClick={() => set((r) => { r.efficiency[profile] = withKind(r.efficiency[profile], status, kind, data.options.efficiency); })}
                        className="rounded-full px-3 py-0.5 text-[11px] font-semibold"
                        style={
                          k === kind
                            ? kind === "active"
                              ? { background: "var(--ds-color-feedback-positive-surface)", color: "var(--ds-color-feedback-positive-label)" }
                              : kind === "wait"
                                ? { background: "var(--ds-color-feedback-alert-surface)", color: "var(--ds-color-feedback-alert-label)" }
                                : { background: "var(--ds-color-feedback-neutral-surface)", color: "var(--ds-color-content-title)" }
                            : { color: "var(--ds-color-content-subdued)" }
                        }
                      >
                        {KIND_LABEL[kind]}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          {noActive && <p className="mt-1 text-[11px]" style={{ color: "var(--ds-color-content-negative)" }}>Marque pelo menos um status como Ativo em cada perfil.</p>}
        </div>

        {/* WIP Aging */}
        <div className="mb-5">
          <h3 className="mb-2 text-[12px] font-bold" style={{ color: "var(--ds-color-content-title)" }}>WIP Aging</h3>
          <div className="grid grid-cols-1 gap-x-6 md:grid-cols-2">
            <StartSelect
              label="Downstream: começa a contar em"
              value={draft.wipAging.downstreamStartStatus}
              options={data.options.start}
              onChange={(v) => set((r) => { r.wipAging.downstreamStartStatus = v; })}
              hint="Cards em status antes deste ficam na base do gráfico (espera), sem contar dias."
            />
            <StartSelect
              label="Upstream: começa a contar em"
              value={draft.wipAging.upstreamStartStatus}
              options={data.options.upstreamStart}
              onChange={(v) => set((r) => { r.wipAging.upstreamStartStatus = v; })}
              hint="Conta da última entrada deste status até Selecionado para Desenvolvimento. Status antes dele ficam na base (espera)."
            />
          </div>
        </div>

        {/* Vigência e salvar */}
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="rules-from" className="mb-1 block text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--ds-color-content-caption)" }}>Vale a partir de</label>
            <input id="rules-from" type="date" min={data.minEffectiveFrom} value={from} onChange={(e) => setFrom(e.target.value)} className="theme-input rounded-md text-[13px]" />
          </div>
          <button className="btn-primary rounded-md px-4 py-1.5 text-[11px] disabled:opacity-40" disabled={!changed || invalidDate || noActive || saving} onClick={() => void save()}>
            {saving ? "Salvando..." : "Salvar regras"}
          </button>
          {changed && (
            <button className="text-[11px] underline t-muted" disabled={saving} onClick={() => latest && setDraft(JSON.parse(JSON.stringify(latest)))}>
              desfazer alterações
            </button>
          )}
        </div>
        <p className="mt-2 text-[11px] t-muted">
          A data mínima é {fmtYmd(data.minEffectiveFrom)}: a sprint vigente e as concluídas mantêm a regra da época. As regras novas valem para as sprints que começam a partir da data escolhida e para o WIP Aging em tempo real.
        </p>
        {invalidDate && <Message tone="error">A data não pode ser anterior a {fmtYmd(data.minEffectiveFrom)}.</Message>}
        {msg && <Message tone={msg.tone}>{msg.text}</Message>}
      </Section>

      <Section title="Histórico das regras" description="Quem alterou, quando e a partir de que data cada regra vale.">
        <ul className="overflow-hidden rounded-lg" style={{ border: BORDER }}>
          {versions.map((v, i) => {
            const scheduled = v.effectiveFrom > data.today;
            return (
              <li key={v.effectiveFrom} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-[12px]" style={{ borderTop: i === 0 ? undefined : BORDER, color: "var(--ds-color-content-body)" }}>
                <div className="min-w-0">
                  <p className="font-semibold" style={{ color: "var(--ds-color-content-title)" }}>
                    {v.effectiveFrom === BASE_FROM ? "Regras iniciais (todo o histórico)" : `A partir de ${fmtYmd(v.effectiveFrom)}`}
                    {v.effectiveFrom === inForce && <span className="ds-badge ds-badge-positive ml-2">em vigor</span>}
                    {scheduled && <span className="ds-badge ds-badge-alert ml-2">agendada</span>}
                  </p>
                  <p className="text-[11px] t-muted">{summarize(v.rules)}</p>
                  {v.createdBy && <p className="text-[10px] t-muted">por {v.createdBy} em {fmtWhen(v.createdAt)}</p>}
                </div>
                {scheduled && (
                  <button className="text-[11px] underline t-muted" disabled={saving} onClick={() => void cancel(v.effectiveFrom)}>
                    cancelar agendamento
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </Section>
    </div>
  );
}
