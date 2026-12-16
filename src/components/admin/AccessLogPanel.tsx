"use client";
/**
 * Logs e acessos (Central Administrativa, só administradores): Usuários e Acessos (login, login negado, logout)
 * dos últimos 90 dias. Só nome, e-mail e accountId. Regras em src/lib/access-log-rules.ts.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { BORDER, Message, Section, api } from "./admin-ui";
import {
  ACCESS_RETENTION_DAYS,
  LEVEL_LABEL,
  REASON_LABEL,
  TYPE_LABEL,
  toCsv,
  type AccessEvent,
  type AccessEventType,
  type AccessUserRow,
} from "@/lib/access-log-rules";

const TZ = "America/Sao_Paulo";
const fmtDateTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
const PERIODS = [7, 30, 90] as const;

function download(name: string, csv: string) {
  // BOM para o Excel abrir os acentos certos
  const url = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const chip = (active: boolean) =>
  active
    ? { background: "var(--ds-color-feedback-primary-surface)", color: "var(--ds-color-feedback-primary-label)" }
    : { background: "var(--ds-color-feedback-neutral-surface)", color: "var(--ds-color-content-body)" };

const TYPE_BADGE: Record<AccessEventType, string> = { login: "ds-badge-positive", login_negado: "ds-badge-negative", logout: "" };

export function AccessLogPanel() {
  const [data, setData] = useState<{ events: AccessEvent[]; users: AccessUserRow[]; asOf: string } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<"usuarios" | "acessos">("usuarios");
  const [days, setDays] = useState<(typeof PERIODS)[number]>(30);
  const [query, setQuery] = useState("");
  const [type, setType] = useState<AccessEventType | "todos">("todos");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await api("/api/admin/access-log"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const q = query.trim().toLowerCase();
  const matches = (p: { name: string; email: string }) => !q || p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q);
  const minMs = (data ? new Date(data.asOf).getTime() : Date.now()) - days * 86_400_000;

  const events = useMemo(
    () => (data?.events ?? []).filter((e) => new Date(e.at).getTime() >= minMs && (type === "todos" || e.type === type) && matches(e)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, minMs, type, q]
  );
  const users = useMemo(
    // Usuários com alguma atividade (login, negado ou logout) no período
    () => (data?.users ?? []).filter((u) => matches(u) && new Date(u.lastSeenAt).getTime() >= minMs),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, minMs, q]
  );

  function exportCsv() {
    if (view === "usuarios") {
      download(
        `usuarios-${days}d.csv`,
        toCsv(
          ["Nome", "E-mail", "accountId", "Nível", "Squads", "Primeiro acesso", "Último acesso", "Último logout", "Logins 30 dias", "Logins 90 dias", "Logins negados 90 dias"],
          users.map((u) => [u.name, u.email, u.accountId, u.level ? LEVEL_LABEL[u.level] : "", u.squads, fmtDateTime(u.firstAt), fmtDateTime(u.lastAt), fmtDateTime(u.lastLogoutAt), u.logins30d, u.logins90d, u.denied90d])
        )
      );
    } else {
      download(
        `acessos-${days}d.csv`,
        toCsv(
          ["Data e hora", "Evento", "Nome", "E-mail", "accountId", "Como", "Nível", "Motivo"],
          events.map((e) => [fmtDateTime(e.at), TYPE_LABEL[e.type], e.name, e.email, e.accountId, e.method === "aparelho" ? "Aparelho lembrado" : e.method === "atlassian" ? "Atlassian" : "", e.level ? LEVEL_LABEL[e.level] : "", e.reason ? REASON_LABEL[e.reason] ?? e.reason : ""])
        )
      );
    }
  }

  const th = "px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wide t-muted";
  const td = "px-3 py-2 align-top";

  return (
    <Section
      title="Logs e acessos"
      description={`Logins (inclusive os negados) e logouts dos últimos ${ACCESS_RETENTION_DAYS} dias. Guarda só nome, e-mail e accountId da conta Atlassian; o que passa de ${ACCESS_RETENTION_DAYS} dias é apagado.`}
      action={
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => void load()} disabled={loading} className="ds-btn ds-btn-small" style={chip(false)}>
            {loading ? "Atualizando…" : "Atualizar"}
          </button>
          <button type="button" onClick={exportCsv} disabled={!data} className="ds-btn ds-btn-primary ds-btn-small">
            Exportar CSV
          </button>
        </div>
      }
    >
      {/* Filtros: visão, período, busca e (em Acessos) tipo de evento */}
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px]">
        {(["usuarios", "acessos"] as const).map((v) => (
          <button key={v} type="button" onClick={() => setView(v)} className="rounded-full px-3 py-1 font-semibold" style={chip(view === v)}>
            {v === "usuarios" ? `Usuários${data ? ` (${users.length})` : ""}` : `Acessos${data ? ` (${events.length})` : ""}`}
          </button>
        ))}
        <span className="mx-1 h-4 w-px" style={{ background: "var(--ds-color-container-divider-card)" }} />
        {PERIODS.map((d) => (
          <button key={d} type="button" onClick={() => setDays(d)} className="rounded-full px-3 py-1 font-semibold" style={chip(days === d)}>
            {d} dias
          </button>
        ))}
        {view === "acessos" && (
          <select value={type} onChange={(e) => setType(e.target.value as typeof type)} className="theme-input rounded-md py-1 text-[12px]" aria-label="Tipo de evento">
            <option value="todos">Todos os eventos</option>
            <option value="login">Login</option>
            <option value="login_negado">Login negado</option>
            <option value="logout">Logout</option>
          </select>
        )}
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar por nome ou e-mail"
          className="theme-input min-w-[220px] flex-1 rounded-md py-1 text-[12px] sm:flex-none"
        />
      </div>

      {error && <Message tone="error">{error}</Message>}
      {!data && !error && <p className="text-[12px] t-muted">Carregando os acessos…</p>}

      {data && view === "usuarios" && (
        <div className="overflow-x-auto rounded-lg" style={{ border: BORDER }}>
          <table className="w-full text-[12px]" style={{ color: "var(--ds-color-content-body)" }}>
            <thead>
              <tr>
                <th className={th}>Usuário</th>
                <th className={th}>Nível</th>
                <th className={th}>Primeiro acesso</th>
                <th className={th}>Último acesso</th>
                <th className={th}>Último logout</th>
                <th className={`${th} text-right`}>Logins 30d</th>
                <th className={`${th} text-right`}>Negados 90d</th>
              </tr>
            </thead>
            <tbody>
              {users.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center t-muted" style={{ borderTop: BORDER }}>
                    Nenhum acesso no período. Os registros começam a partir da publicação desta tela.
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.accountId} style={{ borderTop: BORDER }}>
                    <td className={td}>
                      <p className="font-semibold" style={{ color: "var(--ds-color-content-title)" }}>{u.name || u.email}</p>
                      <p className="text-[11px] t-muted">{u.email}</p>
                      <p className="text-[10px] t-muted" title="accountId da conta Atlassian">{u.accountId}</p>
                    </td>
                    <td className={td}>
                      {u.level ? <span className="ds-badge">{LEVEL_LABEL[u.level]}</span> : <span className="t-muted">—</span>}
                      {u.level === "squad" && u.squads !== null && <p className="mt-0.5 text-[11px] t-muted">{u.squads} {u.squads === 1 ? "squad" : "squads"}</p>}
                    </td>
                    <td className={`${td} tabular-nums`}>{fmtDateTime(u.firstAt)}</td>
                    <td className={`${td} tabular-nums`}>{fmtDateTime(u.lastAt)}</td>
                    <td className={`${td} tabular-nums`}>{fmtDateTime(u.lastLogoutAt)}</td>
                    <td className={`${td} text-right tabular-nums`}>{u.logins30d}</td>
                    <td className={`${td} text-right tabular-nums`} style={u.denied90d > 0 ? { color: "var(--ds-color-content-negative)" } : undefined}>{u.denied90d}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {data && view === "acessos" && (
        <div className="max-h-[560px] overflow-auto rounded-lg" style={{ border: BORDER }}>
          <table className="w-full text-[12px]" style={{ color: "var(--ds-color-content-body)" }}>
            <thead className="sticky top-0" style={{ background: "var(--ds-color-container-card-surface)" }}>
              <tr>
                <th className={th}>Data e hora</th>
                <th className={th}>Evento</th>
                <th className={th}>Usuário</th>
                <th className={th}>Detalhe</th>
              </tr>
            </thead>
            <tbody>
              {events.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center t-muted" style={{ borderTop: BORDER }}>
                    Nenhum acesso no período com esses filtros.
                  </td>
                </tr>
              ) : (
                events.map((e, i) => (
                  <tr key={`${e.at}-${e.accountId}-${i}`} style={{ borderTop: BORDER }}>
                    <td className={`${td} whitespace-nowrap tabular-nums`}>{fmtDateTime(e.at)}</td>
                    <td className={td}>
                      <span className={`ds-badge ${TYPE_BADGE[e.type]}`}>{TYPE_LABEL[e.type]}</span>
                    </td>
                    <td className={td}>
                      <p className="font-semibold" style={{ color: "var(--ds-color-content-title)" }}>{e.name || e.email}</p>
                      <p className="text-[11px] t-muted">{e.email}</p>
                    </td>
                    <td className={td}>
                      {e.type === "login_negado"
                        ? REASON_LABEL[e.reason ?? ""] ?? e.reason ?? "—"
                        : e.type === "login"
                          ? [e.method === "aparelho" ? "Aparelho lembrado" : "Atlassian", e.level ? LEVEL_LABEL[e.level] : null].filter(Boolean).join(" · ")
                          : "Saiu do app"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
