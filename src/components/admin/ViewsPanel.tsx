"use client";
/**
 * Telas e gráficos (Central Administrativa, só administradores): liga e desliga abas e gráficos por template (Scrum e
 * Kanban) e por squad. A squad segue o template do modelo dela e só guarda o que mudou. Os gráficos desligados somem e a
 * tela se reorganiza sem buracos (motor de layout). Regras em src/lib/view-config.ts.
 */
import { useEffect, useMemo, useState } from "react";
import { BORDER, Message, Section, api } from "./admin-ui";
import { planBoardRows } from "@/lib/board-layout";
import { diffView, type TemplateKey, type ViewConfig } from "@/lib/view-config";
import type { BoardId, TabId } from "@/config/widgets";

interface CatalogBoard {
  id: BoardId;
  label: string;
  widgets: { id: string; title: string; span: "half" | "full"; sprintOnly: boolean; kpi: string | null }[];
}
interface Payload {
  templates: Record<TemplateKey, ViewConfig>;
  defaults: Record<TemplateKey, ViewConfig>;
  templateLabels: Record<TemplateKey, string>;
  squads: { slug: string; name: string; methodology: string; template: TemplateKey; config: ViewConfig; customized: boolean }[];
  catalog: { tabs: { id: TabId; label: string; boards: BoardId[] }[]; boards: CatalogBoard[] };
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
      style={{ background: on ? "var(--ds-color-action-primary-surface)" : "var(--ds-color-input-border)" }}
    >
      <span className="absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all" style={{ left: on ? 18 : 2 }} />
    </button>
  );
}

/** Prévia da disposição: como os gráficos ligados ficam arrumados na tela (mesma regra da tela real) */
function LayoutPreview({ board, cfg }: { board: CatalogBoard; cfg: ViewConfig }) {
  const rows = planBoardRows(board.widgets.map((w) => ({ id: w.id, span: w.span, node: cfg.widgets[board.id]?.[w.id] ? w.title : null })));
  if (rows.length === 0) return <p className="text-[11px] t-muted">Nenhum gráfico ligado: a tela mostra um aviso.</p>;
  return (
    <div className="flex flex-col gap-1">
      {rows.map((r) => (
        <div key={r.items.map((i) => i.id).join("+")} className="grid gap-1" style={{ gridTemplateColumns: r.kind === "pair" ? "1fr 1fr" : "1fr" }}>
          {r.items.map((i) => (
            <div key={i.id} className="truncate rounded px-2 py-1 text-[10px]" style={{ background: "var(--ds-color-feedback-neutral-surface)", color: "var(--ds-color-content-body)" }} title={String(i.node)}>
              {String(i.node)}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function ViewsPanel() {
  const [data, setData] = useState<Payload | null>(null);
  const [scope, setScope] = useState<string>("template:sprint");
  const [draft, setDraft] = useState<ViewConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const load = (d: Payload, nextScope: string) => {
    setData(d);
    setScope(nextScope);
    setDraft(clone(configOf(d, nextScope)));
  };
  useEffect(() => {
    api<Payload>("/api/admin/views").then((d) => load(d, "template:sprint")).catch((e) => setMsg({ tone: "error", text: (e as Error).message }));
  }, []);

  const squad = scope.startsWith("squad:") ? data?.squads.find((s) => s.slug === scope.slice(6)) : undefined;
  const templateKey: TemplateKey | null = scope.startsWith("template:") ? (scope.slice(9) as TemplateKey) : squad?.template ?? null;
  const saved = data ? configOf(data, scope) : null;
  const changed = useMemo(() => !!draft && !!saved && JSON.stringify(draft) !== JSON.stringify(saved), [draft, saved]);
  const base = data && templateKey ? data.templates[templateKey] : null;
  const differences = draft && base && squad ? diffView(base, draft) : null;
  const noTab = !!draft && !Object.values(draft.tabs).some(Boolean);

  function changeScope(next: string) {
    if (changed && !window.confirm("Há alterações não salvas. Trocar de escopo e descartá-las?")) return;
    if (data) load(data, next);
  }

  async function save() {
    if (!draft || !data || noTab) return;
    setSaving(true);
    setMsg(null);
    try {
      const body = squad ? { scope: "squad", slug: squad.slug, config: draft } : { scope: "template", template: templateKey, config: draft };
      load(await api<Payload>("/api/admin/views", { method: "PUT", body: JSON.stringify(body) }), scope);
      setMsg({ tone: "ok", text: "Salvo. As telas já usam a nova configuração." });
    } catch (e) {
      setMsg({ tone: "error", text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  }

  async function resetSquad() {
    if (!squad || !window.confirm(`Voltar a ${squad.name} ao template ${data?.templateLabels[squad.template]}? Os ajustes da squad serão descartados.`)) return;
    setSaving(true);
    setMsg(null);
    try {
      load(await api<Payload>("/api/admin/views", { method: "PUT", body: JSON.stringify({ scope: "squad", slug: squad.slug, reset: true }) }), scope);
      setMsg({ tone: "ok", text: "A squad voltou a seguir o template." });
    } catch (e) {
      setMsg({ tone: "error", text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  }

  if (!data || !draft) {
    return (
      <Section title="Telas e gráficos">
        <p className="text-[12px] t-muted">{msg?.text ?? "Carregando…"}</p>
      </Section>
    );
  }

  const chip = (active: boolean) =>
    active
      ? { background: "var(--ds-color-feedback-primary-surface)", color: "var(--ds-color-feedback-primary-label)" }
      : { background: "var(--ds-color-feedback-neutral-surface)", color: "var(--ds-color-content-body)" };
  const setTab = (id: TabId, on: boolean) => setDraft((d) => (d ? { ...d, tabs: { ...d.tabs, [id]: on } } : d));
  const setWidget = (board: BoardId, id: string, on: boolean) => setDraft((d) => (d ? { ...d, widgets: { ...d.widgets, [board]: { ...d.widgets[board], [id]: on } } } : d));
  const isDiff = (kind: "tab" | "widget", board: BoardId | null, id: string): boolean => {
    if (!base || !squad || !draft) return false;
    return kind === "tab" ? draft.tabs[id as TabId] !== base.tabs[id as TabId] : draft.widgets[board as BoardId]?.[id] !== base.widgets[board as BoardId]?.[id];
  };
  const diffCount = differences ? Object.keys(differences.tabs ?? {}).length + Object.values(differences.widgets ?? {}).reduce((n, w) => n + Object.keys(w ?? {}).length, 0) : 0;

  return (
    <div className="flex flex-col gap-4">
      <Section
        title="Telas e gráficos"
        description="Escolha quais abas e gráficos cada modelo de squad mostra. O template Scrum e o template Kanban valem para todas as squads do modelo (squad nova já entra com o template dela); cada squad ainda pode ter ajustes próprios. Gráfico desligado some e os demais se reorganizam sem deixar espaço vazio. Gráfico ligado sem dados aparece com um aviso."
      >
        <div className="flex flex-wrap items-center gap-2">
          {(["sprint", "kanban"] as const).map((k) => (
            <button key={k} type="button" onClick={() => changeScope(`template:${k}`)} className="rounded-full px-3 py-1 text-[12px] font-semibold" style={chip(scope === `template:${k}`)}>
              Template {data.templateLabels[k]}
            </button>
          ))}
          <span className="mx-1 h-4 w-px" style={{ background: "var(--ds-color-container-divider-card)" }} />
          <label htmlFor="views-squad" className="text-[11px] font-semibold uppercase t-secondary">Squad</label>
          <select id="views-squad" value={squad ? squad.slug : ""} onChange={(e) => e.target.value && changeScope(`squad:${e.target.value}`)} className="theme-input rounded-md text-[12px]">
            <option value="">Escolher…</option>
            {data.squads.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.name.replace(/^Squad\s+/i, "")} · {data.templateLabels[s.template]}
                {s.customized ? " (ajustada)" : ""}
              </option>
            ))}
          </select>
        </div>
        <p className="mt-3 text-[12px] t-muted">
          {squad
            ? differences
              ? `${squad.name} segue o template ${data.templateLabels[squad.template]} com ${diffCount} ${diffCount === 1 ? "ajuste próprio" : "ajustes próprios"} (marcados em amarelo). Mudanças no template continuam valendo para o que não foi ajustado.`
              : `${squad.name} segue o template ${data.templateLabels[squad.template]}, sem ajustes próprios.`
            : `Template ${data.templateLabels[templateKey as TemplateKey]}: vale para todas as squads ${templateKey === "kanban" ? "Kanban" : "Scrum"} que não têm ajuste próprio.`}
        </p>
      </Section>

      <Section title="Abas" description="Aba desligada some do menu da squad e a URL dela leva à primeira aba ligada. Replanejados segue bloqueada; Design é uma opção do filtro de Tipos da Visão Geral.">
        <div className="overflow-hidden rounded-lg" style={{ border: BORDER }}>
          {data.catalog.tabs.map((t, i) => (
            <div key={t.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]" style={{ borderTop: i === 0 ? undefined : BORDER, color: "var(--ds-color-content-title)" }}>
              <span>
                {t.label}
                {isDiff("tab", null, t.id) && <span className="ds-badge ds-badge-alert ml-2">ajuste da squad</span>}
              </span>
              <Switch on={draft.tabs[t.id]} onChange={(v) => setTab(t.id, v)} label={`Aba ${t.label}`} />
            </div>
          ))}
        </div>
        {noTab && <Message tone="error">Deixe pelo menos uma aba ligada.</Message>}
      </Section>

      {data.catalog.boards.map((b) => {
        const tab = data.catalog.tabs.find((t) => t.boards.includes(b.id));
        const tabOff = !!tab && !draft.tabs[tab.id];
        return (
          <Section key={b.id} title={b.label} description={tabOff ? `A aba ${tab?.label} está desligada: estes gráficos não aparecem.` : undefined}>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,320px)]" style={{ opacity: tabOff ? 0.5 : 1 }}>
              <div className="overflow-hidden rounded-lg" style={{ border: BORDER }}>
                {b.widgets.map((w, i) => (
                  <div
                    key={w.id}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]"
                    style={{
                      borderTop: i === 0 ? undefined : BORDER,
                      color: "var(--ds-color-content-title)",
                      background: isDiff("widget", b.id, w.id) ? "var(--ds-color-feedback-alert-surface)" : undefined,
                    }}
                  >
                    <span className="min-w-0">
                      {w.title}
                      {w.kpi && (
                        <span className="ds-badge ds-badge-primary ml-2" title={`O Big Number "${w.kpi}" acompanha este gráfico: ocultando o gráfico, o número some junto`}>
                          com Big Number
                        </span>
                      )}
                      {w.sprintOnly && (
                        <span className="ds-badge ml-2" title="Depende de sprint: em squad Kanban aparece com aviso de que não há dados">depende de sprint</span>
                      )}
                    </span>
                    <Switch on={draft.widgets[b.id]?.[w.id] ?? false} onChange={(v) => setWidget(b.id, w.id, v)} label={`${b.label}: ${w.title}`} />
                  </div>
                ))}
              </div>
              <div>
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--ds-color-content-caption)" }}>Como fica na tela</p>
                <LayoutPreview board={b} cfg={draft} />
              </div>
            </div>
          </Section>
        );
      })}

      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary rounded-md px-4 py-1.5 text-[11px] disabled:opacity-40" disabled={!changed || noTab || saving} onClick={() => void save()}>
          {saving ? "Salvando..." : "Salvar"}
        </button>
        {changed && (
          <button className="text-[11px] underline t-muted" disabled={saving} onClick={() => saved && setDraft(clone(saved))}>
            desfazer alterações
          </button>
        )}
        {squad?.customized && (
          <button className="text-[11px] underline t-muted" disabled={saving} onClick={() => void resetSquad()}>
            voltar ao template {data.templateLabels[squad.template]}
          </button>
        )}
        {msg && <Message tone={msg.tone}>{msg.text}</Message>}
      </div>
    </div>
  );
}

function configOf(d: Payload, scope: string): ViewConfig {
  if (scope.startsWith("squad:")) {
    const s = d.squads.find((x) => x.slug === scope.slice(6));
    if (s) return s.config;
  }
  return d.templates[(scope.startsWith("template:") ? scope.slice(9) : "sprint") as TemplateKey];
}
