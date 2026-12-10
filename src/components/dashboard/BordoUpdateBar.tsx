"use client";
/**
 * Barra de atualização do Computador de Bordo (transparência): quando os dados da squad foram atualizados e quando
 * será a próxima atualização automática (a cada 10 min). "Update" busca agora no Jira SÓ a squad aberta e recarrega
 * os gráficos.
 */
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BORDO_REFRESHED_EVENT } from "@/lib/use-bordo-refresh";

interface Status {
  enabled: boolean;
  lastCycleAt?: string;
  nextCycleAt?: string;
  squad: { updatedAt?: string; durationMs?: number; error?: string; running?: boolean };
}

const hhmm = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() - 3 * 3_600_000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};

export default function BordoUpdateBar({ squadSlug }: { squadSlug: string }) {
  const router = useRouter();
  const [status, setStatus] = useState<Status | null>(null);
  const [state, setState] = useState<"idle" | "running" | "done" | "error">("idle");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/bordo-refresh/${squadSlug}`, { cache: "no-store" });
      if (res.ok) setStatus((await res.json()) as Status);
    } catch {
      // Sem a situação, a barra só mostra o botão
    }
  }, [squadSlug]);

  useEffect(() => {
    void load();
    const id = setInterval(load, 60_000);
    return () => clearInterval(id);
  }, [load]);

  async function update() {
    setState("running");
    setMessage("");
    const t0 = Date.now();
    try {
      const res = await fetch(`/api/bordo-refresh/${squadSlug}`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Falha ao atualizar");
      setStatus(data as Status);
      setState("done");
      setMessage(`Atualizado (${Math.round((Date.now() - t0) / 1000)}s)`);
      // Gráficos da squad recarregam (o servidor já tem o dado novo) e a parte da página montada no servidor também
      window.dispatchEvent(new CustomEvent(BORDO_REFRESHED_EVENT, { detail: { squad: squadSlug } }));
      router.refresh();
    } catch (e) {
      setState("error");
      setMessage(e instanceof Error ? e.message : "Falha ao atualizar");
    }
  }

  const updatedAt = status?.squad.updatedAt;
  return (
    <div className="no-print flex flex-wrap items-center gap-3 rounded-lg px-3 py-2 text-[11px]" style={{ background: "var(--ds-color-feedback-neutral-surface)", color: "var(--ds-color-content-body)" }}>
      <span>
        {updatedAt ? <>Dados da squad atualizados às <strong>{hhmm(updatedAt)}</strong></> : "Dados da squad buscados na abertura"}
        {status?.enabled && status.nextCycleAt ? <> · próxima atualização automática às <strong>{hhmm(status.nextCycleAt)}</strong></> : null}
        {status && !status.enabled ? " · atualização automática desligada neste ambiente" : ""}
      </span>
      <button
        type="button"
        onClick={() => void update()}
        disabled={state === "running"}
        className={`ds-btn ds-btn-primary ds-btn-small ${state === "running" ? "cursor-wait" : ""}`}
        title="Busca agora no Jira os dados desta squad"
      >
        {state === "running" ? (
          <>
            <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
            Atualizando...
          </>
        ) : (
          <>
            <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            Update
          </>
        )}
      </button>
      {message && (
        <span style={{ color: state === "error" ? "var(--ds-color-content-negative)" : "var(--ds-color-content-positive)" }}>{message}</span>
      )}
      {status?.squad.error && state !== "running" && (
        <span title={status.squad.error} style={{ color: "var(--ds-color-content-alert)" }}>
          Parte dos dados não atualizou na última vez (Jira)
        </span>
      )}
    </div>
  );
}
