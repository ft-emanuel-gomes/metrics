import { describe, it, expect } from "vitest";
import {
  DEFAULT_TEMPLATES,
  ViewConfigError,
  diffView,
  enabledWidgetCount,
  fillConfig,
  firstEnabledTab,
  hiddenWidgetsOf,
  mergeView,
  templateKeyOf,
  templateOf,
  validateViewConfig,
} from "../../src/lib/view-config";
import { BOARD_IDS, DEFAULT_BOARDS, SPRINT_ONLY_WIDGETS, TAB_IDS } from "../../src/config/widgets";
import { planBoardRows } from "../../src/lib/board-layout";

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const sprint = DEFAULT_TEMPLATES.sprint;
const kanban = DEFAULT_TEMPLATES.kanban;

describe("templates de fábrica", () => {
  it("Scrum: todas as abas e todos os gráficos ligados (a tela que já existia)", () => {
    expect(TAB_IDS.every((t) => sprint.tabs[t])).toBe(true);
    for (const b of BOARD_IDS) expect(Object.values(sprint.widgets[b]).every(Boolean), b).toBe(true);
  });

  it("Kanban: sem Resumo Executivo e sem os gráficos que dependem de sprint (como o Burndown)", () => {
    expect(kanban.tabs.resumo).toBe(false);
    expect(kanban.tabs["visao-geral"] && kanban.tabs.bordo && kanban.tabs.apuracao).toBe(true);
    expect(kanban.widgets["bordo-downstream"].burndown).toBe(false);
    for (const b of BOARD_IDS) for (const [id, on] of Object.entries(kanban.widgets[b])) if (SPRINT_ONLY_WIDGETS.has(id)) expect(on, `${b}/${id}`).toBe(false);
    // Os que não dependem de sprint seguem ligados
    expect(kanban.widgets["bordo-downstream"]["wip-aging"]).toBe(true);
    expect(kanban.widgets["visao-geral"]["cycle-time"]).toBe(true);
  });

  it("Cycle Time e Vazão NÃO dependem de sprint: os blocos que os trazem ficam ligados no Kanban (valem para o mês vigente)", () => {
    expect(SPRINT_ONLY_WIDGETS.has("sprint-metrics")).toBe(false);
    expect(SPRINT_ONLY_WIDGETS.has("upstream-metrics")).toBe(false);
    expect(kanban.widgets["bordo-downstream"]["sprint-metrics"]).toBe(true);
    expect(kanban.widgets["bordo-upstream"]["upstream-metrics"]).toBe(true);
    // O que é de sprint mesmo (escopo, capacidade e burndown) segue desligado
    expect([...SPRINT_ONLY_WIDGETS].sort()).toEqual(["burndown", "spillover", "sprint-capacity"]);
    // Arrival & Throughput também vale no Kanban (meses, arrival = cards que entram no fluxo)
    expect(kanban.widgets["bordo-upstream"]["arrival-throughput"]).toBe(true);
  });

  it("o modelo da squad escolhe o template", () => {
    expect(templateKeyOf("sprint")).toBe("sprint");
    expect(templateKeyOf("kanban")).toBe("kanban");
  });
});

describe("herança: template + ajustes da squad", () => {
  it("squad sem ajustes = o template; ajuste só muda o que foi mexido", () => {
    expect(mergeView(kanban, null)).toEqual(kanban);
    const cfg = mergeView(kanban, { tabs: { resumo: true }, widgets: { "bordo-downstream": { burndown: true } } });
    expect(cfg.tabs.resumo).toBe(true);
    expect(cfg.widgets["bordo-downstream"].burndown).toBe(true);
    // O resto continua seguindo o template
    expect(cfg.widgets["bordo-downstream"]["sprint-capacity"]).toBe(false);
    expect(cfg.tabs.bordo).toBe(true);
  });

  it("diffView guarda só as diferenças; igual ao template = nenhum ajuste", () => {
    expect(diffView(sprint, clone(sprint))).toBeNull();
    const cfg = clone(sprint);
    cfg.tabs.resumo = false;
    cfg.widgets["visao-geral"].forecast = false;
    expect(diffView(sprint, cfg)).toEqual({ tabs: { resumo: false }, widgets: { "visao-geral": { forecast: false } } });
  });

  it("mudar o template vale para o que a squad não ajustou", () => {
    const override = { widgets: { "visao-geral": { forecast: false } } };
    const editedTemplate = clone(sprint);
    editedTemplate.widgets["visao-geral"].occupation = false;
    const cfg = mergeView(editedTemplate, override);
    expect(cfg.widgets["visao-geral"].occupation).toBe(false); // veio do template
    expect(cfg.widgets["visao-geral"].forecast).toBe(false); // ajuste da squad
  });

  it("template editado e guardado é completado com o padrão (gráfico novo no sistema entra com o valor de fábrica)", () => {
    const stored = { tabs: { resumo: false }, widgets: { "visao-geral": { forecast: false } } };
    const t = fillConfig(stored as never, sprint);
    expect(t.tabs.resumo).toBe(false);
    expect(t.widgets["visao-geral"].forecast).toBe(false);
    expect(t.widgets["visao-geral"].occupation).toBe(true);
    expect(templateOf(undefined, "kanban")).toEqual(kanban);
    // id desconhecido é ignorado
    expect(fillConfig({ widgets: { "visao-geral": { naoExiste: false } } } as never, sprint)).toEqual(sprint);
  });
});

describe("validação", () => {
  it("aceita uma configuração completa", () => {
    expect(validateViewConfig(clone(kanban))).toEqual(kanban);
  });
  it("recusa tudo desligado, valor que não é ligado/desligado e estrutura vazia", () => {
    const off = clone(sprint);
    for (const t of TAB_IDS) off.tabs[t] = false;
    expect(() => validateViewConfig(off)).toThrow(/pelo menos uma aba/);
    const bad = clone(sprint) as unknown as { tabs: Record<string, unknown> };
    bad.tabs.bordo = "sim";
    expect(() => validateViewConfig(bad)).toThrow(ViewConfigError);
    expect(() => validateViewConfig(null)).toThrow(ViewConfigError);
  });
});

describe("leitura pela tela", () => {
  it("gráficos desligados, abas ligadas e primeira aba de destino", () => {
    expect([...hiddenWidgetsOf(kanban, "bordo-downstream")].sort()).toEqual(["burndown", "sprint-capacity"]);
    // Aba aberta está desligada: vai para a primeira ligada; Apuração só se a pessoa pode vê-la
    expect(firstEnabledTab(kanban, true)).toBe("visao-geral");
    const soApuracao = clone(sprint);
    soApuracao.tabs = { "visao-geral": false, bordo: false, resumo: false, apuracao: true };
    expect(firstEnabledTab(soApuracao, true)).toBe("apuracao");
    expect(firstEnabledTab(soApuracao, false)).toBeNull();
    expect(enabledWidgetCount(kanban, "bordo-downstream")).toBe(3);
  });

  it("Bordo Downstream no Kanban: o que sobra se arruma sem buraco; Burndown ligado à mão entra no lugar", () => {
    const shape = (cfg: typeof kanban) =>
      planBoardRows(DEFAULT_BOARDS["bordo-downstream"].map((s) => ({ id: s.id, span: s.span, node: cfg.widgets["bordo-downstream"][s.id] ? s.id : null }))).map((r) => `${r.kind}:${r.items.map((i) => i.id).join("+")}`);
    // WIP Aging sozinho ocupa a linha toda (sem coluna vazia ao lado)
    expect(shape(kanban)).toEqual(["single:sprint-metrics", "single:wip-aging", "single:cfd"]);
    const comBurndown = mergeView(kanban, { widgets: { "bordo-downstream": { burndown: true } } });
    expect(shape(comBurndown)).toEqual(["single:sprint-metrics", "pair:wip-aging+burndown", "single:cfd"]);
  });
});
