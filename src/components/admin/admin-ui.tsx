"use client";

/** Peças comuns das telas da Central Administrativa. */

export const BORDER = "1px solid var(--ds-color-container-divider-card)";

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { message?: string }).message || `Erro ${res.status}`);
  return data as T;
}

export function Section({ title, description, children, className = "", action }: { title: string; description?: string; children: React.ReactNode; className?: string; action?: React.ReactNode }) {
  return (
    <section className={`theme-section min-w-0 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[11px] font-bold uppercase tracking-wide t-secondary">{title}</h2>
          {description && <p className="mt-1 text-[12px] t-muted">{description}</p>}
        </div>
        {action}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function Message({ tone, children }: { tone: "error" | "ok" | "warn"; children: React.ReactNode }) {
  const color = tone === "error" ? "var(--ds-color-content-negative)" : tone === "ok" ? "var(--ds-color-content-positive)" : "var(--ds-color-content-warning, #b7791f)";
  return <p className="text-[12px]" style={{ color }}>{children}</p>;
}
