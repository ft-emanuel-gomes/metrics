"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import ThemedLogo from "@/components/ui/ThemedLogo";
import LogoutButton from "@/components/home/LogoutButton";
import type { NavGroup } from "@/lib/squad-registry-rules";

/**
 * Menu lateral por value stream. A navegação vem pronta do servidor (cadastro de squads + permissões do usuário),
 * montada em src/app/dashboard/layout.tsx.
 */
export default function Sidebar({ nav }: { nav: NavGroup[] }) {
  const pathname = usePathname();

  const verticals = nav.map((g) => ({ id: g.valueStream.id, name: g.valueStream.name, squads: g.squads }));

  // Determinar qual vertical está ativa (para abrir automaticamente)
  const activeVertical = verticals.find((v) => v.squads.some((s) => pathname === `/dashboard/${s.slug}`));

  const [expanded, setExpanded] = useState<Record<string, boolean>>(
    Object.fromEntries(verticals.map((v) => [v.id, v.id === activeVertical?.id]))
  );
  function toggleVertical(id: string) {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <aside className="ds-rail no-print fixed left-0 top-0 z-40 h-screen w-52 p-3 overflow-y-auto">
      <div className="mb-6 px-3">
        <ThemedLogo src="/images/logo-montebravo.svg" alt="Monte Bravo" width={140} height={28} className="h-7 w-auto" />
      </div>

      <nav className="space-y-1">
        {verticals.map((vertical) => {
          const isExpanded = expanded[vertical.id];
          const hasActive = vertical.squads.some((s) => pathname === `/dashboard/${s.slug}`);

          return (
            <div key={vertical.id}>
              <button
                onClick={() => toggleVertical(vertical.id)}
                className="ds-nav-group"
                data-active={hasActive}
                aria-expanded={isExpanded}
              >
                <span>{vertical.name}</span>
                <span className={`text-[10px] transition-transform ${isExpanded ? "rotate-180" : ""}`}>
                  ▾
                </span>
              </button>

              {isExpanded && (
                <div className="ml-2 space-y-0.5 mt-0.5">
                  {vertical.squads.map((squad) => {
                    const href = `/dashboard/${squad.slug}`;
                    const isActive = pathname === href;

                    return (
                      <Link
                        key={squad.slug}
                        href={href}
                        className="ds-nav-item"
                        aria-current={isActive ? "page" : undefined}
                      >
                        <span>{squad.name}</span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      <div className="mt-6 pt-4" style={{ borderTop: "1px solid var(--ds-color-container-divider-section)" }}>
        <Link href="/" className="ds-nav-item">
          ← Voltar ao início
        </Link>
        {/* Sair em toda visão da squad (quem só vê a Apuração não tem outra saída) */}
        <div className="mt-2 px-1">
          <LogoutButton />
        </div>
      </div>
    </aside>
  );
}
