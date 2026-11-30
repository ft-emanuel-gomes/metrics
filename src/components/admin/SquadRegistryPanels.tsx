"use client";

/**
 * Abas Squads e Value streams da Central Administrativa (Entrega 2).
 * - Squads: cadastro com busca do projeto e dos boards no Jira, aviso de "Monte Bravo Teams" sem itens, desativar.
 * - Value streams: criar, renomear, ordenar; apagar só sem squad ativa.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BORDER, Message, Section, api } from "./admin-ui";

interface ValueStreamView {
  id: string;
  name: string;
  order: number;
}

interface SquadView {
  slug: string;
  name: string;
  code: string;
  project: string;
  methodology: "sprint" | "kanban";
  boardId: number;
  teamFieldValue: string;
  valueStreamId: string;
  teamSize: number;
  flowProfileId: string;
  active: boolean;
  updatedAt: string;
  updatedBy: string;
}

interface Registry {
  squads: SquadView[];
  valueStreams: ValueStreamView[];
}

interface JiraLookup {
  project: { key: string; name: string } | null;
  boards: { id: number; name: string; type: string }[];
  suggestedBoardId: number | null;
  teamFieldHasItems: boolean | null;
  suggested?: { code?: string; name?: string };
}

const PROFILE_LABEL: Record<string, string> = { engenharia: "Engenharia" };
const shortName = (name: string) => name.replace(/^Squad\s+/i, "");
/** Valor padrão do "Monte Bravo Teams": "Squad <nome>" */
const teamFrom = (name: string) => (name.trim() ? (/^Squad\s/i.test(name.trim()) ? name.trim() : `Squad ${name.trim()}`) : "");
const fmtDate = (iso: string) => (iso ? new Date(iso).toLocaleDateString("pt-BR") : "");

function useRegistry() {
  const [data, setData] = useState<Registry | null>(null);
  const [error, setError] = useState("");
  const reload = useCallback(async () => {
    try {
      setData(await api<Registry>("/api/admin/squads"));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, reload };
}

const inputCls = "theme-input w-full rounded-md text-[13px]";
const labelCls = "mb-1 block text-[10px] font-semibold uppercase t-secondary";
const btnSecondary = "ds-btn ds-btn-secondary ds-btn-small";
const btnPrimary = "btn-primary rounded-md px-3 py-1.5 text-[12px] font-semibold disabled:opacity-50";

// --- Squads ---

export function SquadsPanel({ onChanged }: { onChanged: () => void }) {
  const { data, error, reload } = useRegistry();
  const [editing, setEditing] = useState<SquadView | "new" | null>(null);
  const [confirmSlug, setConfirmSlug] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error" | "warn"; text: string }[]>([]);

  const streamName = (id: string) => data?.valueStreams.find((v) => v.id === id)?.name ?? "—";

  async function toggleActive(s: SquadView) {
    setBusy(s.slug);
    setNotice([]);
    try {
      await api(`/api/admin/squads/${s.slug}`, { method: "PUT", body: JSON.stringify({ active: !s.active }) });
      setNotice([{ tone: "ok", text: s.active ? `${shortName(s.name)} desativada: saiu do menu e da home. Os dados foram mantidos.` : `${shortName(s.name)} reativada.` }]);
      setConfirmSlug(null);
      await reload();
      onChanged();
    } catch (e) {
      setNotice([{ tone: "error", text: (e as Error).message }]);
    } finally {
      setBusy(null);
    }
  }

  async function onSaved(warnings: string[], name: string, isNew: boolean) {
    setEditing(null);
    setNotice([{ tone: "ok", text: isNew ? `${shortName(name)} cadastrada. Já aparece no menu e na home.` : `${shortName(name)} atualizada.` }, ...warnings.map((w) => ({ tone: "warn" as const, text: w }))]);
    await reload();
    onChanged();
  }

  return (
    <div className="flex flex-col gap-4">
      {editing && data && (
        <SquadForm
          key={editing === "new" ? "new" : editing.slug}
          squad={editing === "new" ? null : editing}
          valueStreams={data.valueStreams}
          onCancel={() => setEditing(null)}
          onSaved={onSaved}
        />
      )}
      <Section
        title="Squads"
        description="Squad nova aparece na hora no menu, na home e para quem tem acesso ao projeto no Jira. Desativar esconde a squad e mantém os dados."
        action={!editing && <button type="button" className={btnPrimary} onClick={() => { setNotice([]); setEditing("new"); }}>Nova squad</button>}
      >
        {notice.length > 0 && <div className="mb-3 space-y-1">{notice.map((n, i) => <Message key={i} tone={n.tone}>{n.text}</Message>)}</div>}
        {error ? (
          <Message tone="error">{error}</Message>
        ) : !data ? (
          <p className="text-[12px] t-muted">Carregando o cadastro…</p>
        ) : (
          <div className="overflow-x-auto rounded-lg" style={{ border: BORDER }}>
            <table className="w-full min-w-[760px] text-left text-[12px]">
              <thead className="text-[10px] font-semibold uppercase t-secondary">
                <tr>
                  <th className="px-3 py-2">Squad</th>
                  <th className="px-2 py-2">Código</th>
                  <th className="px-2 py-2">Projeto</th>
                  <th className="px-2 py-2">Value stream</th>
                  <th className="px-2 py-2">Metodologia</th>
                  <th className="px-2 py-2">Perfil</th>
                  <th className="px-2 py-2">Situação</th>
                  <th className="px-3 py-2 text-right">Ações</th>
                </tr>
              </thead>
              <tbody>
                {data.squads.map((s) => (
                  <tr key={s.slug} style={{ borderTop: BORDER, opacity: s.active ? 1 : 0.6 }}>
                    <td className="px-3 py-2">
                      <p className="font-semibold" style={{ color: "var(--ds-color-content-title)" }}>{shortName(s.name)}</p>
                      <p className="text-[11px] t-muted">/dashboard/{s.slug}</p>
                    </td>
                    <td className="px-2 py-2">{s.code}</td>
                    <td className="px-2 py-2">{s.project}</td>
                    <td className="px-2 py-2">{streamName(s.valueStreamId)}</td>
                    <td className="px-2 py-2">{s.methodology === "kanban" ? "Kanban" : "Sprint"}</td>
                    <td className="px-2 py-2">{PROFILE_LABEL[s.flowProfileId] ?? s.flowProfileId}</td>
                    <td className="px-2 py-2">
                      <span
                        className="ds-badge"
                        title={s.updatedBy ? `Alterada por ${s.updatedBy} em ${fmtDate(s.updatedAt)}` : undefined}
                        style={s.active
                          ? { background: "var(--ds-color-feedback-positive-surface)", color: "var(--ds-color-feedback-positive-label)" }
                          : { background: "var(--ds-color-feedback-neutral-surface)", color: "var(--ds-color-content-body)" }}
                      >
                        {s.active ? "Ativa" : "Desativada"}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-1.5 whitespace-nowrap">
                        {confirmSlug === s.slug ? (
                          <>
                            <span className="self-center text-[11px] t-muted">Desativar {shortName(s.name)}?</span>
                            <button type="button" className={btnSecondary} onClick={() => setConfirmSlug(null)} disabled={busy === s.slug}>Não</button>
                            <button type="button" className={btnPrimary} onClick={() => toggleActive(s)} disabled={busy === s.slug}>Sim, desativar</button>
                          </>
                        ) : (
                          <>
                            <button type="button" className={btnSecondary} onClick={() => { setNotice([]); setEditing(s); }} disabled={!!editing}>Editar</button>
                            {s.active ? (
                              <button type="button" className={btnSecondary} onClick={() => setConfirmSlug(s.slug)} disabled={busy === s.slug}>Desativar</button>
                            ) : (
                              <button type="button" className={btnSecondary} onClick={() => toggleActive(s)} disabled={busy === s.slug}>Reativar</button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}

interface FormState {
  name: string;
  code: string;
  project: string;
  methodology: "sprint" | "kanban";
  boardId: number | null;
  teamFieldValue: string;
  valueStreamId: string;
  teamSize: number;
}

function SquadForm({
  squad,
  valueStreams,
  onCancel,
  onSaved,
}: {
  squad: SquadView | null;
  valueStreams: ValueStreamView[];
  onCancel: () => void;
  onSaved: (warnings: string[], name: string, isNew: boolean) => void;
}) {
  const [f, setF] = useState<FormState>(() =>
    squad
      ? { name: squad.name, code: squad.code, project: squad.project, methodology: squad.methodology, boardId: squad.boardId, teamFieldValue: squad.teamFieldValue, valueStreamId: squad.valueStreamId, teamSize: squad.teamSize }
      : { name: "", code: "", project: "", methodology: "sprint", boardId: null, teamFieldValue: "", valueStreamId: valueStreams[0]?.id ?? "", teamSize: 6 }
  );
  // "Monte Bravo Teams" acompanha o nome até ser editado à mão (o padrão é "Squad <nome>")
  const [teamTouched, setTeamTouchedState] = useState(!!squad);
  const teamTouchedRef = useRef(!!squad);
  const setTeamTouched = (v: boolean) => { teamTouchedRef.current = v; setTeamTouchedState(v); };
  void teamTouched;
  const [lookup, setLookup] = useState<JiraLookup | null>(null);
  const [lookupState, setLookupState] = useState<"idle" | "loading" | "error">("idle");
  const [lookupError, setLookupError] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((p) => ({ ...p, [k]: v }));

  const isNew = !squad;

  function onName(v: string) {
    setF((p) => ({ ...p, name: v, teamFieldValue: teamTouchedRef.current ? p.teamFieldValue : teamFrom(v) }));
  }

  const runLookup = useCallback(async (project: string, methodology: string, teamField: string, keepBoard: number | null) => {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,19}$/.test(project.trim())) return;
    setLookupState("loading");
    setLookupError("");
    try {
      const q = new URLSearchParams({ project: project.trim(), methodology, ...(teamField.trim() ? { teamField: teamField.trim() } : {}) });
      const d = await api<JiraLookup>(`/api/admin/jira-lookup?${q}`);
      setLookup(d);
      setLookupState("idle");
      setF((p) => {
        // Mantém o board escolhido se for do projeto; senão usa o sugerido
        const next = { ...p, boardId: keepBoard && d.boards.some((b) => b.id === keepBoard) ? keepBoard : d.suggestedBoardId };
        // Squad nova: código e nome vêm do nome do projeto no Jira ("12 |Squad Renda Variável"), só se estiverem vazios
        if (isNew) {
          if (!p.code.trim() && d.suggested?.code) next.code = d.suggested.code;
          if (!p.name.trim() && d.suggested?.name) {
            next.name = d.suggested.name;
            if (!teamTouchedRef.current) next.teamFieldValue = teamFrom(d.suggested.name);
          }
        }
        return next;
      });
    } catch (e) {
      setLookupState("error");
      setLookupError((e as Error).message);
    }
  }, [isNew]);

  // Edição: confere o projeto atual ao abrir
  useEffect(() => {
    if (squad) void runLookup(squad.project, squad.methodology, squad.teamFieldValue, squad.boardId);
  }, [squad, runLookup]);

  async function save() {
    setSaving(true);
    setError("");
    try {
      const body = JSON.stringify({ ...f, project: f.project.trim().toUpperCase(), boardId: f.boardId ?? 0 });
      const r = squad
        ? await api<{ squad: SquadView; warnings: string[] }>(`/api/admin/squads/${squad.slug}`, { method: "PUT", body })
        : await api<{ squad: SquadView; warnings: string[] }>("/api/admin/squads", { method: "POST", body });
      onSaved(r.warnings, r.squad.name, !squad);
    } catch (e) {
      // A edição fica na tela (Requisito 12.3)
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const projectMissing = lookup && !lookup.project;
  const noBoards = lookup && lookup.project && lookup.boards.length === 0;

  return (
    <Section
      title={squad ? `Editar ${shortName(squad.name)}` : "Nova squad"}
      description={squad ? `Endereço /dashboard/${squad.slug} (não muda).` : "O endereço da squad é gerado do nome e não muda depois."}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <label className={labelCls} htmlFor="sq-name">Nome</label>
          <input id="sq-name" className={inputCls} value={f.name} onChange={(e) => onName(e.target.value)} placeholder="Squad Fundos" maxLength={60} />
        </div>
        <div>
          <label className={labelCls} htmlFor="sq-code">Código</label>
          <input id="sq-code" className={inputCls} value={f.code} onChange={(e) => set("code", e.target.value.replace(/\D/g, "").slice(0, 3))} placeholder="18" inputMode="numeric" />
        </div>
        <div>
          <label className={labelCls} htmlFor="sq-size">Tamanho padrão do time</label>
          <input id="sq-size" type="number" min={1} max={50} className={inputCls} value={f.teamSize} onChange={(e) => set("teamSize", Number(e.target.value))} />
        </div>

        <div>
          <label className={labelCls} htmlFor="sq-project">Projeto Jira (chave)</label>
          <div className="flex gap-1.5">
            <input
              id="sq-project"
              className={inputCls}
              value={f.project}
              onChange={(e) => { set("project", e.target.value.toUpperCase()); setLookup(null); }}
              onBlur={() => runLookup(f.project, f.methodology, f.teamFieldValue, f.boardId)}
              placeholder="FD"
              maxLength={20}
            />
            <button type="button" className={btnSecondary} onClick={() => runLookup(f.project, f.methodology, f.teamFieldValue, f.boardId)} disabled={!f.project.trim() || lookupState === "loading"}>
              Buscar
            </button>
          </div>
          {lookupState === "loading" && <p className="mt-1 text-[11px] t-muted">Buscando no Jira…</p>}
          {lookupState === "error" && <div className="mt-1"><Message tone="error">{lookupError}</Message></div>}
          {lookup?.project && <p className="mt-1 text-[11px] t-muted">Projeto: {lookup.project.name}</p>}
          {projectMissing && <div className="mt-1"><Message tone="error">Projeto não encontrado no Jira.</Message></div>}
        </div>
        <div>
          <label className={labelCls} htmlFor="sq-method">Metodologia</label>
          <select
            id="sq-method"
            className={inputCls}
            value={f.methodology}
            onChange={(e) => {
              const m = e.target.value as FormState["methodology"];
              set("methodology", m);
              // Board sugerido muda com a metodologia (scrum ou kanban)
              if (lookup?.boards.length) {
                const pick = lookup.boards.find((b) => b.type === (m === "kanban" ? "kanban" : "scrum")) ?? lookup.boards[0];
                set("boardId", pick.id);
              }
            }}
          >
            <option value="sprint">Sprint</option>
            <option value="kanban">Kanban</option>
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className={labelCls} htmlFor="sq-board">Board</label>
          {lookup && lookup.boards.length > 0 ? (
            <select id="sq-board" className={inputCls} value={f.boardId ?? ""} onChange={(e) => set("boardId", Number(e.target.value))}>
              {lookup.boards.map((b) => (
                <option key={b.id} value={b.id}>{b.name} ({b.type}) · {b.id}</option>
              ))}
            </select>
          ) : (
            <div className="py-1.5 text-[12px] t-muted">
              {noBoards ? <Message tone="error">O projeto não tem nenhum board no Jira: não é possível salvar.</Message> : "Informe o projeto e clique em Buscar."}
            </div>
          )}
          {lookup && lookup.boards.length > 1 && <p className="mt-1 text-[11px] t-muted">O projeto tem {lookup.boards.length} boards: confira o escolhido.</p>}
        </div>

        <div className="sm:col-span-2">
          <label className={labelCls} htmlFor="sq-team">Monte Bravo Teams</label>
          <input
            id="sq-team"
            className={inputCls}
            value={f.teamFieldValue}
            onChange={(e) => { setTeamTouched(true); set("teamFieldValue", e.target.value); }}
            onBlur={() => f.project.trim() && runLookup(f.project, f.methodology, f.teamFieldValue, f.boardId)}
            placeholder="Squad Fundos"
          />
          {lookup?.teamFieldHasItems === true && <div className="mt-1"><Message tone="ok">Retorna itens no Jira.</Message></div>}
          {lookup?.teamFieldHasItems === false && <div className="mt-1"><Message tone="warn">Não retornou itens no Jira. Dá para salvar, mas o Progresso da Release fica vazio até haver itens com esse valor.</Message></div>}
        </div>
        <div className="sm:col-span-2">
          <label className={labelCls} htmlFor="sq-vs">Value stream</label>
          <select id="sq-vs" className={inputCls} value={f.valueStreamId} onChange={(e) => set("valueStreamId", e.target.value)}>
            {valueStreams.map((v) => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </select>
        </div>
      </div>

      <p className="mt-3 text-[11px] t-muted">Perfil de fluxo: Engenharia (perfis configuráveis chegam na próxima entrega).</p>
      {error && <div className="mt-2"><Message tone="error">{error}</Message></div>}
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" className={btnSecondary} onClick={onCancel} disabled={saving}>Cancelar</button>
        <button type="button" className={btnPrimary} onClick={save} disabled={saving || !f.boardId || !!projectMissing}>
          {saving ? "Salvando…" : squad ? "Salvar alterações" : "Cadastrar squad"}
        </button>
      </div>
    </Section>
  );
}

// --- Value streams ---

export function ValueStreamsPanel({ onChanged }: { onChanged: () => void }) {
  const { data, error, reload } = useRegistry();
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const streams = data ? [...data.valueStreams].sort((a, b) => a.order - b.order) : [];
  const activeCount = (id: string) => data?.squads.filter((s) => s.active && s.valueStreamId === id).length ?? 0;

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
      setMessage({ tone: "ok", text: ok });
      await reload();
      onChanged();
      return true;
    } catch (e) {
      setMessage({ tone: "error", text: (e as Error).message });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const move = (index: number, delta: number) => {
    const ids = streams.map((v) => v.id);
    const j = index + delta;
    if (j < 0 || j >= ids.length) return;
    [ids[index], ids[j]] = [ids[j], ids[index]];
    void run(() => api("/api/admin/value-streams", { method: "PUT", body: JSON.stringify({ order: ids }) }), "Ordem do menu atualizada.");
  };

  return (
    <Section title="Value streams" description="Agrupam as squads no menu, nesta ordem. Só dá para apagar um value stream sem squads ativas.">
      {message && <div className="mb-3"><Message tone={message.tone}>{message.text}</Message></div>}
      {error ? (
        <Message tone="error">{error}</Message>
      ) : !data ? (
        <p className="text-[12px] t-muted">Carregando…</p>
      ) : (
        <>
          <ul className="overflow-hidden rounded-lg" style={{ border: BORDER }}>
            {streams.map((v, i) => {
              const count = activeCount(v.id);
              return (
                <li key={v.id} className="flex flex-wrap items-center gap-2 px-3 py-2" style={i > 0 ? { borderTop: BORDER } : undefined}>
                  <div className="flex flex-col">
                    <button type="button" aria-label={`Subir ${v.name}`} className="px-1 text-[11px] t-muted disabled:opacity-30" onClick={() => move(i, -1)} disabled={busy || i === 0}>▲</button>
                    <button type="button" aria-label={`Descer ${v.name}`} className="px-1 text-[11px] t-muted disabled:opacity-30" onClick={() => move(i, 1)} disabled={busy || i === streams.length - 1}>▼</button>
                  </div>
                  {renaming?.id === v.id ? (
                    <input
                      autoFocus
                      className="theme-input min-w-0 flex-1 rounded-md text-[13px]"
                      value={renaming.name}
                      maxLength={40}
                      onChange={(e) => setRenaming({ id: v.id, name: e.target.value })}
                      onKeyDown={(e) => { if (e.key === "Escape") setRenaming(null); }}
                    />
                  ) : (
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-semibold" style={{ color: "var(--ds-color-content-title)" }}>{v.name}</p>
                      <p className="text-[11px] t-muted">{count === 0 ? "Nenhuma squad ativa" : `${count} squad${count > 1 ? "s" : ""} ativa${count > 1 ? "s" : ""}`}</p>
                    </div>
                  )}
                  <div className="flex gap-1.5">
                    {renaming?.id === v.id ? (
                      <>
                        <button type="button" className={btnSecondary} onClick={() => setRenaming(null)} disabled={busy}>Cancelar</button>
                        <button
                          type="button"
                          className={btnPrimary}
                          disabled={busy || !renaming.name.trim()}
                          onClick={async () => {
                            if (await run(() => api(`/api/admin/value-streams/${v.id}`, { method: "PUT", body: JSON.stringify({ name: renaming.name }) }), "Value stream renomeado.")) setRenaming(null);
                          }}
                        >
                          Salvar
                        </button>
                      </>
                    ) : (
                      <>
                        <button type="button" className={btnSecondary} onClick={() => setRenaming({ id: v.id, name: v.name })} disabled={busy}>Renomear</button>
                        <button
                          type="button"
                          className={btnSecondary}
                          disabled={busy || count > 0}
                          title={count > 0 ? "Mude o value stream das squads ativas antes de apagar" : undefined}
                          onClick={() => run(() => api(`/api/admin/value-streams/${v.id}`, { method: "DELETE" }), `${v.name} apagado.`)}
                        >
                          Apagar
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex gap-2">
            <input
              className="theme-input min-w-0 flex-1 rounded-md text-[13px] sm:max-w-xs"
              placeholder="Novo value stream"
              value={newName}
              maxLength={40}
              onChange={(e) => setNewName(e.target.value)}
            />
            <button
              type="button"
              className={btnPrimary}
              disabled={busy || !newName.trim()}
              onClick={async () => {
                if (await run(() => api("/api/admin/value-streams", { method: "POST", body: JSON.stringify({ name: newName }) }), `${newName.trim()} criado.`)) setNewName("");
              }}
            >
              Adicionar
            </button>
          </div>
        </>
      )}
    </Section>
  );
}
