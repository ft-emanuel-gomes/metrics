import Link from "next/link";
import type { TabId } from "@/config/widgets";

export type SquadView = "overview" | "bordo" | "resumo" | "design" | "apuracao";

interface SquadViewTabsProps {
  squadSlug: string;
  active: SquadView;
  /** Período selecionado (sprints de squads Sprint ou meses de squads Kanban), mantido ao trocar de visão. */
  sprints?: string;
  months?: string;
  /** Squad sem sprint concluída (com sprint em andamento): só o Computador de Bordo é clicável */
  onlyBordo?: boolean;
  /** Pessoa com acesso só à Apuração (lista "Acesso à Apuração"): as demais abas não aparecem */
  apuracaoOnly?: boolean;
  /** Aba Apuração visível só para administradores e pessoas da lista "Acesso à Apuração" */
  showApuracao?: boolean;
  /** Abas ligadas para a squad (Central Administrativa → Telas e gráficos); ausente = todas. A aba desligada some do menu. */
  enabledTabs?: Record<TabId, boolean>;
}

/**
 * Seletor de visão da squad, abaixo do título (controle segmentado do DS MB):
 * - Visão Geral: métricas de Engenharia (sprints fechadas, com os filtros da tela)
 * - Computador de Bordo: sprint vigente em tempo real (?view=bordo), só Engenharia, com o filtro Fluxo
 * - Resumo Executivo: resumo da sprint vigente, Features priorizadas e Progresso da Release (?view=resumo)
 * - Design: não é mais aba (11/12/2026); é a opção "Design" do filtro de Tipos da Visão Geral (?issueType=Design)
 * - Replanejados: em construção (bloqueado)
 * Ao trocar de visão o período é mantido; o filtro de tipos volta ao padrão da visão.
 */
export default function SquadViewTabs({ squadSlug, active, sprints, months, onlyBordo = false, apuracaoOnly = false, showApuracao = true, enabledTabs }: SquadViewTabsProps) {
  const base = `/dashboard/${encodeURIComponent(squadSlug)}`;
  const href = (view: SquadView) => {
    const qs = new URLSearchParams();
    // Computador de Bordo e Resumo Executivo são sempre a sprint vigente: não levam o período selecionado
    const live = view === "bordo" || view === "resumo";
    if (!live && sprints) qs.set("sprints", sprints);
    if (!live && months) qs.set("months", months);
    if (live) qs.set("view", view);
    // Apuração é sempre a release encerrada (seletor próprio): não leva o período
    if (view === "apuracao") { qs.delete("sprints"); qs.delete("months"); qs.set("view", "apuracao"); }
    if (view === "design") qs.set("issueType", "Design");
    const s = qs.toString();
    return s ? `${base}?${s}` : base;
  };

  const pill = "rounded-full px-4 py-1.5 text-[12px] font-semibold transition-colors";
  const tabs: { view: SquadView; label: string }[] = apuracaoOnly
    ? []
    : [
        { view: "overview" as SquadView, label: "Visão Geral" },
        { view: "bordo" as SquadView, label: "Computador de Bordo" },
        { view: "resumo" as SquadView, label: "Resumo Executivo" },
      ].filter((t) => !enabledTabs || enabledTabs[t.view === "overview" ? "visao-geral" : (t.view as TabId)] !== false);

  return (
    <nav
      aria-label="Visão da squad"
      className="no-print inline-flex items-center gap-1 rounded-full p-1"
      style={{ background: "var(--ds-color-feedback-neutral-surface)" }}
    >
      {tabs.map((tab) => {
        const isActive = tab.view === active;
        // Visão Geral e Design dependem de sprints concluídas: apagadas até a primeira ser concluída
        if (onlyBordo && tab.view !== "bordo" && tab.view !== "resumo") {
          return (
            <span
              key={tab.view}
              role="link"
              aria-disabled="true"
              title="Disponível após a primeira sprint concluída da squad"
              className={`${pill} cursor-not-allowed`}
              style={{ color: "var(--tab-inactive-text)", opacity: 0.45 }}
            >
              {tab.label}
            </span>
          );
        }
        return (
          <Link
            key={tab.view}
            href={href(tab.view)}
            aria-current={isActive ? "page" : undefined}
            className={`${pill} ${isActive ? "" : "hover:opacity-80"}`}
            style={{
              background: isActive ? "var(--tab-active-bg)" : "transparent",
              color: isActive ? "var(--tab-active-text)" : "var(--tab-inactive-text)",
            }}
          >
            {tab.label}
          </Link>
        );
      })}
      {!apuracaoOnly && <span
        role="link"
        aria-disabled="true"
        title="Em construção"
        className={`${pill} inline-flex cursor-not-allowed items-center gap-1.5`}
        style={{ color: "var(--tab-inactive-text)", opacity: 0.55 }}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
          <rect x="4" y="11" width="16" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" strokeLinecap="round" />
        </svg>
        Replanejados
      </span>}
      {/* Apuração: consolidado da última release encerrada (precisa de sprint concluída) */}
      {!showApuracao ? null : onlyBordo ? (
        <span role="link" aria-disabled="true" title="Disponível após a primeira sprint concluída da squad" className={`${pill} cursor-not-allowed`} style={{ color: "var(--tab-inactive-text)", opacity: 0.45 }}>
          Apuração
        </span>
      ) : (
        <Link
          href={href("apuracao")}
          aria-current={active === "apuracao" ? "page" : undefined}
          className={`${pill} ${active === "apuracao" ? "" : "hover:opacity-80"}`}
          style={{ background: active === "apuracao" ? "var(--tab-active-bg)" : "transparent", color: active === "apuracao" ? "var(--tab-active-text)" : "var(--tab-inactive-text)" }}
        >
          Apuração
        </Link>
      )}
    </nav>
  );
}
