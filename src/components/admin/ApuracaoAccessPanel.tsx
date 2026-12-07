"use client";
import { useCallback, useEffect, useState } from "react";
import PersonAvatar from "@/components/ui/PersonAvatar";
import { BORDER, Section, api } from "./admin-ui";
import type { ApuracaoMember } from "@/lib/apuracao-access-rules";

interface JiraPersonView {
  accountId: string;
  name: string;
  avatarUrl?: string;
  active: boolean;
}

/**
 * Acesso à Apuração: pessoas que veem SÓ a aba Apuração, em todas as squads ativas. A lista só soma:
 * administradores e quem já tem squad pelas roles do Jira continuam como estão.
 */
export function ApuracaoAccessPanel() {
  const [members, setMembers] = useState<ApuracaoMember[] | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<JiraPersonView[]>([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setMembers((await api<{ members: ApuracaoMember[] }>("/api/admin/apuracao-access")).members);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // Busca por nome com pequena espera entre as teclas
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    setSearching(true);
    const id = setTimeout(async () => {
      try {
        setResults((await api<{ users: JiraPersonView[] }>(`/api/admin/jira-users?query=${encodeURIComponent(q)}`)).users);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setSearching(false);
      }
    }, 350);
    return () => clearTimeout(id);
  }, [query]);

  const listed = new Set((members ?? []).map((m) => m.accountId));

  async function run(accountId: string, req: () => Promise<{ members: ApuracaoMember[] }>) {
    setBusy(accountId);
    setError("");
    try {
      setMembers((await req()).members);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  const add = (accountId: string) => run(accountId, () => api("/api/admin/apuracao-access", { method: "POST", body: JSON.stringify({ accountId }) }));
  const remove = (accountId: string) => run(accountId, () => api(`/api/admin/apuracao-access?accountId=${encodeURIComponent(accountId)}`, { method: "DELETE" }));

  const row = (p: { accountId: string; name: string; avatarUrl?: string }, right: React.ReactNode) => (
    <li key={p.accountId} className="flex items-center gap-2 px-3 py-1.5 text-[12px] first:border-t-0" style={{ borderTop: BORDER, color: "var(--ds-color-content-title)" }}>
      <PersonAvatar name={p.name} avatarUrl={p.avatarUrl} size={26} />
      <span className="min-w-0 flex-1 leading-snug [overflow-wrap:anywhere] line-clamp-2" title={p.name}>{p.name}</span>
      <span className="shrink-0">{right}</span>
    </li>
  );

  return (
    <Section
      title={`Acesso à Apuração${members && members.length > 0 ? ` (${members.length})` : ""}`}
      description="Quem está nesta lista vê somente a aba Apuração, em todas as squads. As demais abas e o menu Administrador ficam ocultos. Ao entrar, a pessoa vai direto para a Apuração da primeira squad do menu. Quem já tem acesso às squads pelo Jira não muda."
    >
      {error && <p className="mb-2 text-[12px]" style={{ color: "var(--ds-color-content-negative)" }}>{error}</p>}
      {members === null ? (
        <p className="text-[12px] t-muted">Carregando…</p>
      ) : members.length === 0 ? (
        <p className="mb-2 text-[12px] t-muted">Ninguém na lista.</p>
      ) : (
        <ul className="mb-4 max-h-80 overflow-y-auto rounded-lg" style={{ border: BORDER }}>
          {members.map((m) =>
            row(
              m,
              <button className="text-[11px] underline disabled:opacity-40" style={{ color: "var(--ds-color-content-negative)" }} disabled={busy === m.accountId} onClick={() => void remove(m.accountId)}>
                Remover
              </button>
            )
          )}
        </ul>
      )}

      <label htmlFor="apuracao-search" className="mb-1 block text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--ds-color-content-caption)" }}>
        Adicionar pessoa
      </label>
      <input id="apuracao-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar no Jira pelo nome (mín. 2 letras)" className="theme-input mb-2 w-full rounded-md text-[13px]" />
      {query.trim().length >= 2 &&
        (searching ? (
          <p className="text-[12px] t-muted">Buscando…</p>
        ) : results.length === 0 ? (
          <p className="text-[12px] t-muted">Ninguém encontrado.</p>
        ) : (
          <ul className="max-h-64 overflow-y-auto rounded-lg" style={{ border: BORDER }}>
            {results.map((p) =>
              row(
                p,
                listed.has(p.accountId) ? (
                  <span className="text-[11px] t-muted">na lista</span>
                ) : (
                  <button className="btn-primary rounded-md px-2.5 py-1 text-[10px] disabled:opacity-40" disabled={busy === p.accountId} onClick={() => void add(p.accountId)}>
                    Adicionar
                  </button>
                )
              )
            )}
          </ul>
        ))}
    </Section>
  );
}