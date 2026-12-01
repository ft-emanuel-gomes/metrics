"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { BurndownSprintOption, SprintBurndownResponse as SprintBurndownResult } from "@/services/jira-burndown";
import { useChartTheme } from "@/lib/use-chart-theme";
import FilterDropdown, { type FilterGroup } from "@/components/ui/FilterDropdown";

interface SprintBurndownProps {
  squadSlug: string;
  /** Mesmo filtro de tipos do dashboard (query ?issueType=...). */
  issueType?: string;
  /** Dentro de outro card (sem moldura própria). */
  embedded?: boolean;
}

const REFRESH_MS = 5 * 60 * 1000;

/** dd/mm no fuso de Brasília. */
function fmtDate(iso: string): string {
  const d = new Date(new Date(iso).getTime() - 3 * 3_600_000);
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
function fmtDateTime(iso: string): string {
  const d = new Date(new Date(iso).getTime() - 3 * 3_600_000);
  return `${fmtDate(iso)} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** "Sprint 2 - R4" → "Release 4" (agrupamento do seletor, como no filtro de Sprints da Visão Geral) */
const releaseOf = (name: string) => {
  const m = name.match(/-\s*R(\d+)\s*$/i);
  return m ? `Release ${m[1]}` : "Outras";
};

/**
 * Burndown, SEMPRE em tempo real na sprint vigente. Chave no cabeçalho:
 * desligada = standard issues (cards); ligada = Sub-task e Sub-bug em horas (Original Estimate).
 * Seletor de sprints (caixinhas): vigente e as 2 últimas encerradas. Mais de uma marcada = linhas sobrepostas
 * no eixo "dia da sprint", com a linha ideal só da sprint mais recente marcada.
 * Filtro por colaborador (administradores e Tech Leadership) vale para todas as sprints marcadas.
 */
export default function SprintBurndown({ squadSlug, issueType, embedded = false }: SprintBurndownProps) {
  const t = useChartTheme();
  const [results, setResults] = useState<SprintBurndownResult[]>([]);
  const [state, setState] = useState<"loading" | "ok" | "empty" | "error">("loading");
  const [message, setMessage] = useState("");
  const [hoursMode, setHoursMode] = useState(false);
  // Filtro por colaborador: só para administradores e Tech Leadership (a API informa em canFilterPeople)
  const [canFilterPeople, setCanFilterPeople] = useState(false);
  /** null = time todo; "none" = sem responsável; senão o accountId */
  const [person, setPerson] = useState<string | null>(null);
  /** Sprints marcadas; null = padrão (vigente; sem vigente, a encerrada mais recente) */
  const [selected, setSelected] = useState<number[] | null>(null);
  const [options, setOptions] = useState<BurndownSprintOption[]>([]);

  const load = useCallback(async () => {
    try {
      const base = new URLSearchParams();
      if (issueType) base.set("issueType", issueType);
      if (hoursMode) base.set("mode", "hours");
      if (person !== null) base.set("person", person);
      const ids: (number | undefined)[] = selected ?? [undefined];
      const responses = await Promise.all(
        ids.map(async (id) => {
          const qs = new URLSearchParams(base);
          if (id !== undefined) qs.set("sprint", String(id));
          const s = qs.toString();
          const res = await fetch(`/api/burndown/${squadSlug}${s ? `?${s}` : ""}`, { cache: "no-store" });
          return { ok: res.ok, json: await res.json() };
        })
      );
      // Sprint marcada que saiu da lista (virou a 3ª encerrada): volta ao padrão
      if (responses.some((r) => !r.ok && r.json?.error === "SPRINT_NOT_ALLOWED")) {
        setSelected(null);
        return;
      }
      const failed = responses.find((r) => !r.ok);
      if (failed) throw new Error(failed.json?.message || "Falha ao buscar a sprint");
      setCanFilterPeople(responses[0]?.json.canFilterPeople === true);
      const list = responses.map((r) => r.json.burndown as SprintBurndownResult | null).filter((b): b is SprintBurndownResult => !!b);
      if (list.length === 0) { setResults([]); setState("empty"); return; }
      setOptions(list[0].availableSprints ?? []);
      // Mais recente primeiro (define a cor principal e a linha ideal)
      list.sort((a, b) => new Date(b.sprint.startDate).getTime() - new Date(a.sprint.startDate).getTime());
      setResults(list);
      setState("ok");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Erro ao buscar o burndown");
      setState("error");
    }
  }, [squadSlug, issueType, hoursMode, person, selected]);

  useEffect(() => {
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);

  // Pessoas de todas as sprints marcadas (sem repetir), "Sem responsável" por último
  const people = useMemo(() => {
    const byId = new Map<string, { accountId: string; name: string }>();
    for (const r of results) for (const p of r.people ?? []) if (!byId.has(p.accountId)) byId.set(p.accountId, p);
    return [...byId.values()].sort((a, b) => (a.accountId === "") !== (b.accountId === "") ? (a.accountId === "" ? 1 : -1) : a.name.localeCompare(b.name, "pt-BR"));
  }, [results]);
  const selectedPerson = results.find((r) => r.person)?.person ?? null;

  const sprintGroups: FilterGroup[] = useMemo(() => {
    const groups: FilterGroup[] = [];
    for (const s of options) {
      const label = releaseOf(s.name);
      let g = groups.find((x) => x.id === label);
      if (!g) { g = { id: label, label, options: [] }; groups.push(g); }
      g.options.push({ value: String(s.id), label: s.state === "active" ? `${s.name} · vigente` : s.name, hint: `${fmtDate(s.startDate)} – ${fmtDate(s.endDate)}` });
    }
    return groups;
  }, [options]);
  const selectedValues = (selected ?? results.map((r) => r.sprint.id)).map(String);
  const sprintSummary = results.map((r) => r.sprint.name).join(", ") || "—";

  const wrap = embedded ? "flex flex-1 flex-col justify-center" : "theme-section flex flex-col";
  const multi = results.length > 1;
  const single = results.length === 1 ? results[0] : null;

  const badge = single
    ? single.sprintState === "closed"
      ? `Encerrada em ${fmtDate(single.sprint.endDate)}`
      : "Tempo real"
    : multi
    ? `Comparando ${results.length} sprints`
    : "Tempo real";

  const header = (
    <div className="mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
      <h3 className="text-[11px] font-bold uppercase tracking-wide t-secondary">
        Burndown{single ? ` — ${single.sprint.name}` : multi ? " — comparação de sprints" : " da sprint"}
        {selectedPerson && <span className="normal-case" style={{ color: "var(--ds-color-content-title)" }}> · {selectedPerson.name}</span>}
      </h3>
      <div className="flex shrink-0 flex-wrap items-center gap-3">
        {options.length > 1 && (
          <FilterDropdown
            compact
            align="right"
            label="Sprints"
            summary={sprintSummary}
            groups={sprintGroups}
            selected={selectedValues}
            onApply={(values) => {
              setState("loading");
              const ids = values.map(Number).filter(Number.isFinite);
              // Nenhuma marcada (Limpar filtro) = volta ao padrão
              setSelected(ids.length > 0 ? ids : null);
            }}
          />
        )}
        {canFilterPeople && (
          <label className="flex items-center gap-1.5 text-[11px] font-semibold t-secondary">
            Colaborador
            <select
              value={person ?? ""}
              onChange={(e) => { setState("loading"); setPerson(e.target.value === "" ? null : e.target.value); }}
              className="theme-input max-w-[190px] rounded-md py-0.5 text-[11px]"
              aria-label="Filtrar o Burndown por colaborador"
            >
              <option value="">Time todo</option>
              {people.map((p) => (
                <option key={p.accountId || "none"} value={p.accountId || "none"}>{p.name}</option>
              ))}
              {/* Pessoa escolhida que saiu das sprints continua selecionável até trocar */}
              {person !== null && selectedPerson && !people.some((p) => (p.accountId || "none") === person) && (
                <option value={person}>{selectedPerson.name}</option>
              )}
            </select>
          </label>
        )}
        {/* Chave: desligada = quantidade de cards; ligada = horas alocadas (mesma base do Resumo executivo) */}
        <button
          type="button"
          role="switch"
          aria-checked={hoursMode}
          onClick={() => { setState("loading"); setHoursMode((v) => !v); }}
          className="flex items-center gap-2 text-[11px] font-semibold"
          style={{ color: hoursMode ? "var(--ds-color-content-title)" : "var(--ds-color-content-caption)" }}
        >
          <span
            className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
            style={{ background: hoursMode ? "var(--ds-color-action-primary-surface)" : "var(--ds-color-container-divider-card)" }}
            aria-hidden="true"
          >
            <span
              className="absolute h-4 w-4 rounded-full shadow transition-transform"
              style={{ left: 2, background: "#ffffff", transform: hoursMode ? "translateX(16px)" : "translateX(0)" }}
            />
          </span>
          Em horas
        </button>
        <span className="rounded-full px-2.5 py-1 text-[10px] font-semibold" style={{ background: "var(--ds-color-feedback-primary-surface)", color: "var(--ds-color-feedback-primary-label)" }}>
          {badge}
        </span>
      </div>
    </div>
  );
  if (state !== "ok" || results.length === 0) {
    return (
      <div className={wrap}>
        {header}
        <p className="py-6 text-center text-[11px] t-muted">
          {state === "loading" && "Buscando a sprint no Jira…"}
          {state === "empty" && "Nenhuma sprint vigente ou encerrada recente."}
          {state === "error" && (
            <>
              {message}{" "}
              <button onClick={() => { setState("loading"); load(); }} className="underline" style={{ color: "var(--ds-color-content-primary)" }}>Tentar de novo</button>
            </>
          )}
        </p>
      </div>
    );
  }

  // Unidade: cards (inteiros) ou horas (até 1 casa)
  const isHours = results[0].unit === "hours";
  const fmtV = (v: number) => (isHours ? `${Number.isInteger(v) ? v : v.toFixed(1).replace(".", ",")}h` : String(v));
  const unitWord = (v: number) => (isHours ? "" : v === 1 ? " card" : " cards");

  return (
    <div className={wrap}>
      {header}
      {single ? (
        <SingleSprint data={single} t={t} fmtV={fmtV} unitWord={unitWord} isHours={isHours} />
      ) : (
        <ComparedSprints results={results} t={t} fmtV={fmtV} unitWord={unitWord} isHours={isHours} />
      )}
    </div>
  );
}

type Theme = ReturnType<typeof useChartTheme>;
interface ViewProps {
  t: Theme;
  fmtV: (v: number) => string;
  unitWord: (v: number) => string;
  isHours: boolean;
}

/** Uma sprint: o Burndown de sempre (vigente em tempo real ou encerrada completa). */
function SingleSprint({ data, t, fmtV, unitWord, isHours }: ViewProps & { data: SprintBurndownResult }) {
  const closed = data.sprintState === "closed";
  const unestimated = isHours ? data.unestimated ?? [] : [];
  const lastRealIdx = data.rows.reduce((acc, r, i) => (r.remaining !== null ? i : acc), 0);
  // Sprint recém-iniciada: o ponto atual quase coincide com o início; mostra só o rótulo/ponto do início
  const showLast = lastRealIdx > 0 && data.rows[lastRealIdx].x - data.rows[0].x > 0.4;
  const isMarked = (i?: number) => i === 0 || (showLast && i === lastRealIdx);
  const maxY = Math.max(data.committed + data.added, ...data.rows.map((r) => r.remaining ?? 0), 1);
  // Ticks muito próximos do início/fim saem do eixo para não sobrepor os rótulos "Início" e "Fim"
  const ticks = [0, ...data.dayTicks.filter((d) => d.x > 2 && d.x < data.totalDays - 1.6).map((d) => d.x), data.totalDays];
  const tickLabel = (x: number) => {
    if (x === 0) return `Início ${fmtDate(data.sprint.startDate)}`;
    // Fim exatamente como cadastrado no Jira (encerrada: data do encerramento)
    if (Math.abs(x - data.totalDays) < 0.001) return `Fim ${fmtDate(data.sprint.endDate)}`;
    return data.dayTicks.find((d) => Math.abs(d.x - x) < 0.001)?.label ?? "";
  };
  const diff = data.remaining - data.idealNow;
  const overdue = new Date(data.asOf).getTime() > new Date(data.sprint.endDate).getTime();
  const reading = closed
    ? data.remaining > 0
      ? `Sprint encerrada com ${fmtV(data.remaining)}${unitWord(data.remaining)} sem concluir (transbordo).`
      : "Sprint encerrada com tudo concluído."
    : diff <= 0.5
    ? "No ritmo ou à frente da linha ideal."
    : overdue
    ? `Prazo da sprint encerrado e ainda aberta no Jira: restam ${fmtV(data.remaining)}${unitWord(data.remaining)}.`
    : `${fmtV(Math.round(diff))}${unitWord(Math.round(diff))} acima da linha ideal: ritmo abaixo do necessário para fechar a sprint.`;

  return (
    <>
      <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] t-muted">
        <span>Comprometido <strong style={{ color: "var(--ds-color-content-title)" }}>{fmtV(data.committed)}</strong></span>
        {data.added > 0 && <span>Adicionados <strong style={{ color: "var(--ds-color-content-title)" }}>+{fmtV(data.added)}</strong></span>}
        <span>Concluídos <strong style={{ color: "var(--ds-color-content-title)" }}>{fmtV(data.completed)}</strong></span>
        <span>{closed ? "Sem concluir" : "Restam"} <strong style={{ color: "var(--ds-color-content-title)" }}>{fmtV(data.remaining)}</strong></span>
        {isHours && (
          <span
            className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
            title={unestimated.length > 0 ? `Sem Original Estimate: ${unestimated.join(", ")}` : undefined}
            style={{
              background: unestimated.length > 0 ? "var(--ds-color-feedback-alert-surface)" : "var(--ds-color-feedback-positive-surface)",
              color: unestimated.length > 0 ? "var(--ds-color-feedback-alert-label)" : "var(--ds-color-feedback-positive-label)",
            }}
          >
            {unestimated.length > 0
              ? `${unestimated.length} ${unestimated.length === 1 ? "subtask sem estimativa" : "subtasks sem estimativa"}`
              : "Todas as subtasks estimadas"}
          </span>
        )}
      </div>
      {/* Subtasks sem estimativa (todas precisam estar estimadas): links para corrigir no Jira */}
      {unestimated.length > 0 && (
        <p className="-mt-1 mb-2 text-[11px] leading-relaxed" style={{ color: "var(--ds-color-content-body)" }}>
          Sem Original Estimate:{" "}
          {unestimated.slice(0, 8).map((k, i) => (
            <span key={k}>
              {i > 0 && ", "}
              <a href={`https://montebravo.atlassian.net/browse/${k}`} target="_blank" rel="noopener noreferrer" className="underline" style={{ color: "var(--ds-color-content-primary)" }}>{k}</a>
            </span>
          ))}
          {unestimated.length > 8 && ` e mais ${unestimated.length - 8}`}
        </p>
      )}
      <div style={{ position: "relative", width: "100%", flex: "1 1 auto", minHeight: 230, maxHeight: 400 }}>
        <div style={{ position: "absolute", inset: 0 }}>
        <ResponsiveContainer>
          <ComposedChart data={data.rows} margin={{ top: 22, right: 12, left: -6, bottom: 0 }}>
            <defs>
              <linearGradient id="bd-ideal" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={t.series[0]} stopOpacity={0.42} />
                <stop offset="100%" stopColor={t.series[0]} stopOpacity={0.04} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical stroke={t.grid} strokeOpacity={0.55} />
            <XAxis
              type="number"
              dataKey="x"
              domain={[0, data.totalDays]}
              ticks={ticks}
              interval={0}
              tick={(p: { x?: number; y?: number; payload?: { value: number } }) => {
                const v = p.payload?.value ?? 0;
                const isEnd = Math.abs(v - data.totalDays) < 0.001;
                const strong = v === 0 || isEnd;
                return (
                  <text key={`xt-${v}`} x={p.x} y={(p.y ?? 0) + 12} textAnchor={v === 0 ? "start" : isEnd ? "end" : "middle"} fill={strong ? t.body : t.muted} fontSize={10} fontWeight={strong ? 600 : 400}>
                    {tickLabel(v)}
                  </text>
                );
              }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis domain={[0, Math.ceil(maxY * 1.1)]} allowDecimals={false} tickFormatter={(v) => (isHours ? `${v}h` : String(v))} tick={{ fill: t.muted, fontSize: 10 }} axisLine={false} tickLine={false} width={isHours ? 46 : 34} />
            <Tooltip
              cursor={{ stroke: t.muted, strokeDasharray: "3 3" }}
              content={({ active, payload }) => {
                if (!active || !payload || payload.length === 0) return null;
                const row = payload[0].payload as { at: string; ideal: number; remaining: number | null };
                return (
                  <div style={{ background: t.surface, border: `1px solid ${t.grid}`, borderRadius: 12, padding: "8px 12px", fontSize: 12, color: t.title }}>
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>{fmtDateTime(row.at)}</div>
                    {row.remaining !== null && <div>Restam: <strong>{fmtV(row.remaining)}</strong>{unitWord(row.remaining)}</div>}
                    <div style={{ color: t.muted }}>Ideal: {fmtV(Math.round(row.ideal * 10) / 10)}</div>
                  </div>
                );
              }}
            />
            <Area isAnimationActive={false} type="linear" dataKey="ideal" stroke="none" fill="url(#bd-ideal)" activeDot={false} />
            <Line
              isAnimationActive={false}
              type="monotone"
              dataKey="remaining"
              stroke={t.title}
              strokeWidth={2.5}
              connectNulls={false}
              dot={(p: { cx?: number; cy?: number; index?: number }) =>
                isMarked(p.index) ? (
                  <circle key={`d-${p.index}`} cx={p.cx} cy={p.cy} r={5} fill={t.surface} stroke={t.title} strokeWidth={2.5} />
                ) : (
                  <g key={`d-${p.index}`} />
                )
              }
              label={(p: { x?: number; y?: number; value?: number | null; index?: number }) =>
                isMarked(p.index) ? (
                  <text key={`l-${p.index}`} x={p.x} y={(p.y ?? 0) - 12} textAnchor={p.index === 0 ? "start" : "middle"} fill={t.title} fontSize={13} fontWeight={600}>
                    {p.value === null || p.value === undefined ? "" : fmtV(p.value)}
                  </text>
                ) : (
                  <g key={`l-${p.index}`} />
                )
              }
            />
          </ComposedChart>
        </ResponsiveContainer>
        </div>
      </div>
      <p className="mt-1 text-[11px] t-muted leading-relaxed">
        {reading} Linha ideal em dias corridos;{" "}
        {closed ? `sprint encerrada em ${fmtDate(data.sprint.endDate)}.` : `atualizado às ${fmtDateTime(data.asOf).slice(-5)}.`}
      </p>
    </>
  );
}

/**
 * Várias sprints sobrepostas no eixo "dia da sprint" (dias corridos desde o início de cada uma), para comparar o
 * ritmo. Linha ideal só da sprint mais recente marcada.
 */
function ComparedSprints({ results, t, fmtV, unitWord, isHours }: ViewProps & { results: SprintBurndownResult[] }) {
  const colors = [t.title, t.series[1], t.series[2], t.series[3], t.series[4]];
  const latest = results[0];
  // Pontos de todas as sprints num eixo só: r{i} = restante da sprint i; ideal = da mais recente
  const byX = new Map<number, Record<string, number>>();
  const point = (x: number) => {
    let p = byX.get(x);
    if (!p) { p = { x }; byX.set(x, p); }
    return p;
  };
  results.forEach((r, i) => {
    for (const row of r.rows) {
      if (row.remaining !== null) point(row.x)[`r${i}`] = row.remaining;
      if (i === 0) point(row.x).ideal = row.ideal;
    }
  });
  const data = [...byX.values()].sort((a, b) => a.x - b.x);
  const maxX = Math.max(...results.map((r) => r.totalDays), 1);
  const maxY = Math.max(...results.map((r) => r.committed + r.added), ...data.flatMap((d) => Object.entries(d).filter(([k]) => k.startsWith("r")).map(([, v]) => v)), 1);
  const step = maxX > 16 ? 3 : 2;
  const ticks = Array.from({ length: Math.floor(maxX / step) + 1 }, (_, k) => k * step);
  const dayLabel = (x: number) => `Dia ${Math.floor(x) + 1}`;

  return (
    <>
      {/* Uma linha por sprint: cor, situação e totais */}
      <div className="mb-2 space-y-1">
        {results.map((r, i) => {
          const closed = r.sprintState === "closed";
          return (
            <div key={r.sprint.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] t-muted">
              <span className="flex items-center gap-1.5 font-semibold" style={{ color: "var(--ds-color-content-title)" }}>
                <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: colors[i % colors.length] }} aria-hidden="true" />
                {r.sprint.name}
                <span className="font-normal t-muted">{closed ? `· encerrada em ${fmtDate(r.sprint.endDate)}` : "· vigente"}</span>
              </span>
              <span>Comprometido <strong style={{ color: "var(--ds-color-content-title)" }}>{fmtV(r.committed)}</strong></span>
              {r.added > 0 && <span>Adicionados <strong style={{ color: "var(--ds-color-content-title)" }}>+{fmtV(r.added)}</strong></span>}
              <span>Concluídos <strong style={{ color: "var(--ds-color-content-title)" }}>{fmtV(r.completed)}</strong></span>
              <span>{closed ? "Sem concluir" : "Restam"} <strong style={{ color: "var(--ds-color-content-title)" }}>{fmtV(r.remaining)}</strong></span>
            </div>
          );
        })}
      </div>
      <div style={{ position: "relative", width: "100%", flex: "1 1 auto", minHeight: 230, maxHeight: 400 }}>
        <div style={{ position: "absolute", inset: 0 }}>
          <ResponsiveContainer>
            <ComposedChart data={data} margin={{ top: 16, right: 12, left: -6, bottom: 0 }}>
              <defs>
                <linearGradient id="bd-ideal-cmp" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={t.series[0]} stopOpacity={0.32} />
                  <stop offset="100%" stopColor={t.series[0]} stopOpacity={0.03} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical stroke={t.grid} strokeOpacity={0.55} />
              <XAxis type="number" dataKey="x" domain={[0, maxX]} ticks={ticks} interval={0} tickFormatter={dayLabel} tick={{ fill: t.muted, fontSize: 10 }} axisLine={false} tickLine={false} />
              <YAxis domain={[0, Math.ceil(maxY * 1.1)]} allowDecimals={false} tickFormatter={(v) => (isHours ? `${v}h` : String(v))} tick={{ fill: t.muted, fontSize: 10 }} axisLine={false} tickLine={false} width={isHours ? 46 : 34} />
              <Tooltip
                cursor={{ stroke: t.muted, strokeDasharray: "3 3" }}
                content={({ active, payload, label }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const x = Number(label);
                  return (
                    <div style={{ background: t.surface, border: `1px solid ${t.grid}`, borderRadius: 12, padding: "8px 12px", fontSize: 12, color: t.title }}>
                      <div style={{ fontWeight: 600, marginBottom: 4 }}>{dayLabel(x)} da sprint</div>
                      {results.map((r, i) => {
                        const v = payload.find((p) => p.dataKey === `r${i}`)?.value as number | undefined;
                        return v === undefined ? null : (
                          <div key={r.sprint.id} className="flex items-center gap-1.5">
                            <span className="inline-block h-2 w-2 rounded-full" style={{ background: colors[i % colors.length] }} />
                            {r.sprint.name}: <strong>{fmtV(v)}</strong>{unitWord(v)}
                          </div>
                        );
                      })}
                    </div>
                  );
                }}
              />
              <Area isAnimationActive={false} type="linear" dataKey="ideal" stroke="none" fill="url(#bd-ideal-cmp)" connectNulls activeDot={false} />
              {results.map((r, i) => (
                <Line
                  key={r.sprint.id}
                  isAnimationActive={false}
                  type="monotone"
                  dataKey={`r${i}`}
                  stroke={colors[i % colors.length]}
                  strokeWidth={i === 0 ? 2.5 : 2}
                  connectNulls
                  dot={false}
                  activeDot={{ r: 4 }}
                />
              ))}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
      <p className="mt-1 text-[11px] t-muted leading-relaxed">
        Eixo em dias corridos desde o início de cada sprint. Linha ideal: {latest.sprint.name}.
      </p>
    </>
  );
}
