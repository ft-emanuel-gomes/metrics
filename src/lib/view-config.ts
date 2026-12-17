/**
 * Configuração das telas por template e por squad (regra de 17/12/2026). Funções puras (servidor, tela e testes).
 *
 * - Cada modelo de squad tem o seu TEMPLATE: Scrum (squads de sprint) e Kanban. Squad nova entra com o template do
 *   modelo dela. O template pode ser editado pelo administrador.
 * - A squad pode se desviar do template (ligar ou desligar abas e gráficos). Só as diferenças são guardadas
 *   (override): o que a squad não mexeu continua seguindo o template.
 * - Aba desligada some do menu e a URL dela volta para a primeira aba ligada. Gráfico desligado não ocupa espaço
 *   (o motor de layout reorganiza a tela). Gráfico ligado sem dados mostra um aviso, nunca quebra a tela.
 * - Replanejados continua bloqueada; Design é uma opção do filtro de Tipos da Visão Geral.
 */
import { BOARD_IDS, DEFAULT_BOARDS, SPRINT_ONLY_WIDGETS, TAB_BOARDS, TAB_IDS, TAB_LABEL, type BoardId, type TabId } from "@/config/widgets";

export type TemplateKey = "sprint" | "kanban";
export const TEMPLATE_LABEL: Record<TemplateKey, string> = { sprint: "Scrum", kanban: "Kanban" };

export interface ViewConfig {
  tabs: Record<TabId, boolean>;
  /** Por tela, cada gráfico ligado (true) ou desligado (false) */
  widgets: Record<BoardId, Record<string, boolean>>;
}

/** Só as diferenças em relação ao template */
export interface ViewOverride {
  tabs?: Partial<Record<TabId, boolean>>;
  widgets?: Partial<Record<BoardId, Record<string, boolean>>>;
}

export class ViewConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ViewConfigError";
  }
}

const allOn = (): ViewConfig => ({
  tabs: Object.fromEntries(TAB_IDS.map((t) => [t, true])) as Record<TabId, boolean>,
  widgets: Object.fromEntries(BOARD_IDS.map((b) => [b, Object.fromEntries(DEFAULT_BOARDS[b].map((s) => [s.id, true]))])) as Record<BoardId, Record<string, boolean>>,
});

function buildDefaults(): Record<TemplateKey, ViewConfig> {
  // Scrum: tudo ligado (a tela que já existia)
  const sprint = allOn();
  // Kanban: sem Resumo Executivo (organizado por sprint) e sem os gráficos que dependem de sprint
  const kanban = allOn();
  kanban.tabs.resumo = false;
  for (const b of BOARD_IDS) for (const id of Object.keys(kanban.widgets[b])) if (SPRINT_ONLY_WIDGETS.has(id)) kanban.widgets[b][id] = false;
  return { sprint, kanban };
}

/** Templates de fábrica; valem enquanto o administrador não editar */
export const DEFAULT_TEMPLATES: Record<TemplateKey, ViewConfig> = buildDefaults();

export const templateKeyOf = (methodology: string): TemplateKey => (methodology === "kanban" ? "kanban" : "sprint");

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/**
 * Completa uma configuração guardada com o padrão: aba ou gráfico que não existia quando ela foi gravada (gráfico novo
 * no sistema) entra com o valor do padrão. Ids desconhecidos são ignorados.
 */
export function fillConfig(stored: Partial<ViewConfig> | null | undefined, base: ViewConfig): ViewConfig {
  const out = clone(base);
  for (const t of TAB_IDS) if (typeof stored?.tabs?.[t] === "boolean") out.tabs[t] = stored.tabs[t] as boolean;
  for (const b of BOARD_IDS) {
    for (const id of Object.keys(out.widgets[b])) {
      const v = stored?.widgets?.[b]?.[id];
      if (typeof v === "boolean") out.widgets[b][id] = v;
    }
  }
  return out;
}

/** Template efetivo do modelo (o editado, completado com o padrão) */
export function templateOf(stored: Partial<Record<TemplateKey, Partial<ViewConfig>>> | null | undefined, key: TemplateKey): ViewConfig {
  return fillConfig(stored?.[key], DEFAULT_TEMPLATES[key]);
}

/** Configuração efetiva da squad: template + diferenças da squad */
export function mergeView(template: ViewConfig, override?: ViewOverride | null): ViewConfig {
  const cfg = clone(template);
  if (!override) return cfg;
  for (const t of TAB_IDS) if (typeof override.tabs?.[t] === "boolean") cfg.tabs[t] = override.tabs[t] as boolean;
  for (const b of BOARD_IDS) {
    for (const id of Object.keys(cfg.widgets[b])) {
      const v = override.widgets?.[b]?.[id];
      if (typeof v === "boolean") cfg.widgets[b][id] = v;
    }
  }
  return cfg;
}

/** Só o que a squad mudou em relação ao template; null = igual ao template (segue o template). */
export function diffView(template: ViewConfig, effective: ViewConfig): ViewOverride | null {
  const override: ViewOverride = {};
  for (const t of TAB_IDS) {
    if (effective.tabs[t] !== template.tabs[t]) (override.tabs ??= {})[t] = effective.tabs[t];
  }
  for (const b of BOARD_IDS) {
    for (const id of Object.keys(template.widgets[b])) {
      if (effective.widgets[b]?.[id] !== undefined && effective.widgets[b][id] !== template.widgets[b][id]) {
        ((override.widgets ??= {})[b] ??= {})[id] = effective.widgets[b][id];
      }
    }
  }
  return override.tabs || override.widgets ? override : null;
}

/** Valida e normaliza uma configuração vinda da tela. Lança ViewConfigError com mensagem em português. */
export function validateViewConfig(input: unknown): ViewConfig {
  const v = input as Partial<ViewConfig> | null;
  if (!v || typeof v !== "object" || !v.tabs || !v.widgets) throw new ViewConfigError("Informe as abas e os gráficos.");
  const cfg = fillConfig(v, allOn());
  for (const t of TAB_IDS) if (typeof v.tabs[t] !== "boolean") throw new ViewConfigError(`Aba "${TAB_LABEL[t]}": informe ligada ou desligada.`);
  for (const b of BOARD_IDS) {
    for (const id of Object.keys(cfg.widgets[b])) {
      if (typeof v.widgets[b]?.[id] !== "boolean") throw new ViewConfigError(`Gráfico "${id}" (${b}): informe ligado ou desligado.`);
    }
  }
  if (!TAB_IDS.some((t) => cfg.tabs[t])) throw new ViewConfigError("Deixe pelo menos uma aba ligada.");
  return cfg;
}

/** Ids dos gráficos desligados de uma tela */
export function hiddenWidgetsOf(cfg: ViewConfig, board: BoardId): Set<string> {
  return new Set(Object.entries(cfg.widgets[board] ?? {}).filter(([, on]) => !on).map(([id]) => id));
}

/** Abas ligadas, na ordem das abas */
export function enabledTabs(cfg: ViewConfig): TabId[] {
  return TAB_IDS.filter((t) => cfg.tabs[t]);
}

/** Aba para onde mandar quem abre uma aba desligada: a primeira ligada (Apuração só se a pessoa pode vê-la). */
export function firstEnabledTab(cfg: ViewConfig, canSeeApuracao: boolean): TabId | null {
  return enabledTabs(cfg).find((t) => t !== "apuracao" || canSeeApuracao) ?? null;
}

/** Quantos gráficos a tela tem ligados (para avisar quando não sobrou nenhum) */
export function enabledWidgetCount(cfg: ViewConfig, board: BoardId): number {
  return Object.values(cfg.widgets[board] ?? {}).filter(Boolean).length;
}

/** Abas de uma aba: telas que ela mostra (útil nas telas de configuração) */
export const boardsOfTab = (tab: TabId): BoardId[] => TAB_BOARDS[tab];
