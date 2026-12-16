import { describe, it, expect } from "vitest";
import {
  DEFAULT_RULES,
  MetricRulesError,
  canonicalStatus,
  efficiencyClassOf,
  isBeforeStart,
  isCommitted,
  isDownstreamWaiting,
  isUpstreamCounted,
  isUpstreamWaiting,
  normalizeRuleVersions,
  removeRulesVersion,
  rulesAt,
  scheduleRulesVersion,
  validateRules,
  type MetricRules,
} from "../../src/metrics/metric-rules";
import { ACTIVE_STATES, WAIT_STATES, isCommittedStatus, isPreFlowStatus, isTodoStatus, isUpstreamStatus } from "../../src/config/status-mapping";
import { calculateIssueCycleTime } from "../../src/metrics/cycle-time";
import { calculateIssueFlowEfficiency } from "../../src/metrics/flow-efficiency";
import { calculateWipAging, findFlowStart, findUpstreamStart } from "../../src/metrics/wip-aging";

const tr = (timestamp: string, fromStatus: string, toStatus: string) => ({ timestamp, fromStatus, toStatus });
const withRules = (patch: (r: MetricRules) => void): MetricRules => {
  const r = JSON.parse(JSON.stringify(DEFAULT_RULES)) as MetricRules;
  patch(r);
  return r;
};

// Todos os nomes que já apareceram nos mapeamentos antigos, mais grafias de squads e nomes fora do catálogo
const ALL_NAMES = [
  ...ACTIVE_STATES,
  ...WAIT_STATES,
  "Backlog", "Lista de Pendências", "Business Definition", "Refinamento de Negócio", "Refinamento de Negócios", "Refinamento Técnico",
  "REFINAMENTO TÉCNICO", "Selected for Development", "Selecionado para Desenvolvimento", "Concluído", "Done", "Closed", "Finalizado",
  "Cancelado", "CANCELADO", "Rejeitado", "Em Revisão Customizada", "UAT",
];

describe("regras padrão = comportamento que era fixo no código", () => {
  it("compromisso (início do Cycle Time e do WIP Aging) igual ao isCommittedStatus antigo", () => {
    for (const s of ALL_NAMES) {
      expect(isCommitted(s, DEFAULT_RULES.cycleTime.startStatus), s).toBe(isCommittedStatus(s));
      // antes do início = antes do fluxo ou To Do (o que zerava a contagem)
      expect(isBeforeStart(s, DEFAULT_RULES.cycleTime.startStatus), s).toBe(isPreFlowStatus(s) || isTodoStatus(s));
    }
  });

  it("Upstream contado e em espera iguais às regras antigas (Backlog era a espera)", () => {
    for (const s of ALL_NAMES) {
      expect(isUpstreamCounted(s, DEFAULT_RULES.wipAging.upstreamStartStatus), s).toBe(isUpstreamStatus(s));
      expect(isUpstreamWaiting(s, DEFAULT_RULES.wipAging.upstreamStartStatus), s).toBe(s === "Backlog");
    }
    // Downstream: só To Do ficava na espera
    for (const s of ALL_NAMES) expect(isDownstreamWaiting(s, DEFAULT_RULES.wipAging.downstreamStartStatus), s).toBe(isTodoStatus(s));
  });

  it("eficiência: Ativo e Espera iguais às listas antigas, nas duas grafias", () => {
    for (const s of ALL_NAMES) {
      const k = efficiencyClassOf(s, DEFAULT_RULES.efficiency.engineering);
      expect(k === "active", s).toBe(ACTIVE_STATES.has(s));
      expect(k === "wait", s).toBe(WAIT_STATES.has(s));
    }
    // Perfil Design: In Progress é o único ativo; Design Review e Test são espera
    expect(efficiencyClassOf("In Progress", DEFAULT_RULES.efficiency.design)).toBe("active");
    expect(efficiencyClassOf("Design Review", DEFAULT_RULES.efficiency.design)).toBe("wait");
    expect(efficiencyClassOf("Em Teste", DEFAULT_RULES.efficiency.design)).toBe("wait");
    expect(efficiencyClassOf("Design Review", DEFAULT_RULES.efficiency.engineering)).toBe("active");
  });

  it("nomes em qualquer grafia viram o nome do catálogo", () => {
    expect(canonicalStatus("Em Progresso")).toBe("In Progress");
    expect(canonicalStatus("selected for development")).toBe("Selecionado para Desenvolvimento");
    expect(canonicalStatus("UAT")).toBeNull();
  });
});

describe("Cycle Time com o status de início configurável", () => {
  // To Do 02/12 → In Progress 05/12 → Code Review 07/12 → Concluído 10/12
  const t = [
    tr("2026-12-01T12:00:00Z", "Backlog", "To Do"),
    tr("2026-12-05T12:00:00Z", "To Do", "In Progress"),
    tr("2026-12-07T12:00:00Z", "In Progress", "Code Review"),
    tr("2026-12-10T12:00:00Z", "Code Review", "Concluído"),
  ];
  const ct = (rules?: MetricRules) => calculateIssueCycleTime("X-1", t, "2026-11-20T12:00:00Z", rules);

  it("padrão: conta de Em Progresso", () => {
    expect(ct()?.startDate).toBe("2026-12-05T12:00:00Z");
    expect(ct()?.days).toBe(5);
  });

  it("início em To Do: conta da entrada em To Do", () => {
    const r = withRules((x) => { x.cycleTime.startStatus = "To Do"; });
    expect(ct(r)?.startDate).toBe("2026-12-01T12:00:00Z");
    expect(ct(r)?.days).toBe(9);
  });

  it("início em Code Review: conta da entrada em Code Review", () => {
    const r = withRules((x) => { x.cycleTime.startStatus = "Code Review"; });
    expect(ct(r)?.days).toBe(3);
  });

  it("voltar para antes do status de início zera e recomeça na próxima entrada", () => {
    const back = [
      tr("2026-12-01T12:00:00Z", "Backlog", "In Progress"),
      tr("2026-12-03T12:00:00Z", "In Progress", "To Do"),
      tr("2026-12-06T12:00:00Z", "To Do", "In Progress"),
      tr("2026-12-08T12:00:00Z", "In Progress", "Concluído"),
    ];
    expect(calculateIssueCycleTime("X-2", back, "2026-11-20T12:00:00Z")?.days).toBe(2); // recomeça em 06/12
    // Com o início em To Do, voltar para To Do não zera mais: a contagem segue da primeira entrada (01/12 → 08/12)
    const todo = withRules((x) => { x.cycleTime.startStatus = "To Do"; });
    expect(calculateIssueCycleTime("X-2", back, "2026-11-20T12:00:00Z", todo)?.startDate).toBe("2026-12-01T12:00:00Z");
    expect(calculateIssueCycleTime("X-2", back, "2026-11-20T12:00:00Z", todo)?.days).toBe(7);
  });
});

describe("Eficiência com as listas configuráveis", () => {
  // In Progress 1 dia, Design Review 1 dia, Code Review 2 dias → Concluído
  const t = [
    tr("2026-12-01T12:00:00Z", "To Do", "In Progress"),
    tr("2026-12-02T12:00:00Z", "In Progress", "Design Review"),
    tr("2026-12-03T12:00:00Z", "Design Review", "Code Review"),
    tr("2026-12-05T12:00:00Z", "Code Review", "Concluído"),
  ];
  it("padrão Engenharia: Design Review ativo, Code Review espera (2 de 4 dias)", () => {
    expect(calculateIssueFlowEfficiency("X", t, false)?.efficiency).toBe(50);
  });
  it("trocar Design Review para espera muda o resultado", () => {
    const r = withRules((x) => {
      x.efficiency.engineering.active = ["In Progress", "Test"];
      x.efficiency.engineering.wait = ["To Do", "Design Review", "Code Review", "Waiting for Test", "Waiting for Delivery"];
    });
    expect(calculateIssueFlowEfficiency("X", t, false, r)?.efficiency).toBe(25);
  });
  it("o perfil Design usa a própria lista", () => {
    expect(calculateIssueFlowEfficiency("X", t, true)?.efficiency).toBe(25); // padrão do Design: só In Progress é ativo
  });
});

describe("WIP Aging com o status de início configurável", () => {
  const ref = new Date("2026-12-15T12:00:00Z");
  const t = [
    tr("2026-12-01T12:00:00Z", "Backlog", "To Do"),
    tr("2026-12-05T12:00:00Z", "To Do", "In Progress"),
  ];
  it("Downstream padrão: conta de Em Progresso e To Do fica na espera", () => {
    expect(findFlowStart(t, "2026-11-20T12:00:00Z")).toBe("2026-12-05T12:00:00Z");
    const w = calculateWipAging([{ key: "A-1", summary: "", status: "To Do", transitions: t.slice(0, 1) }], ref);
    expect(w.waiting).toHaveLength(1);
  });
  it("Downstream com início em To Do: To Do conta tempo e sai da espera", () => {
    const r = withRules((x) => { x.wipAging.downstreamStartStatus = "To Do"; });
    expect(findFlowStart(t, "2026-11-20T12:00:00Z", r)).toBe("2026-12-01T12:00:00Z");
    const w = calculateWipAging([{ key: "A-1", summary: "", status: "To Do", created: "2026-11-20T12:00:00Z", transitions: t.slice(0, 1) }], ref, undefined, { rules: r });
    expect(w.waiting).toHaveLength(0);
    expect(w.issues[0].agingDays).toBe(14);
  });
  it("Upstream: início em Refinamento de Negócio deixa Business Definition na espera", () => {
    const r = withRules((x) => { x.wipAging.upstreamStartStatus = "Refinamento de Negócio"; });
    const up = [
      tr("2026-12-01T12:00:00Z", "Backlog", "Business Definition"),
      tr("2026-12-04T12:00:00Z", "Business Definition", "Refinamento de Negócio"),
    ];
    expect(findUpstreamStart(up, "2026-11-20T12:00:00Z")).toBe("2026-12-01T12:00:00Z");
    expect(findUpstreamStart(up, "2026-11-20T12:00:00Z", r)).toBe("2026-12-04T12:00:00Z");
    expect(isUpstreamWaiting("Business Definition", r.wipAging.upstreamStartStatus)).toBe(true);
    expect(isUpstreamWaiting("Backlog", r.wipAging.upstreamStartStatus)).toBe(true);
  });
});

describe("versões com data de vigência: a regra nunca altera o passado", () => {
  const toDo = withRules((x) => { x.cycleTime.startStatus = "To Do"; });
  const versions = scheduleRulesVersion(normalizeRuleVersions(null), { effectiveFrom: "2026-12-20", rules: toDo, createdBy: "ana" });

  it("antes da vigência vale a regra anterior; a partir dela, a nova", () => {
    expect(rulesAt(versions, "2026-12-19").cycleTime.startStatus).toBe("In Progress");
    expect(rulesAt(versions, "2026-12-20").cycleTime.startStatus).toBe("To Do");
    expect(rulesAt(versions, "2027-02-01").cycleTime.startStatus).toBe("To Do");
    // sprint que começou antes da vigência continua com a regra da época
    expect(rulesAt(versions, "2026-12-01T12:00:00Z").cycleTime.startStatus).toBe("In Progress");
  });

  it("sem histórico salvo vale o padrão para todo o passado; nova versão na mesma data substitui", () => {
    expect(rulesAt([], "2020-01-01")).toEqual(DEFAULT_RULES);
    const code = withRules((x) => { x.cycleTime.startStatus = "Code Review"; });
    const again = scheduleRulesVersion(versions, { effectiveFrom: "2026-12-20", rules: code });
    expect(again).toHaveLength(2);
    expect(rulesAt(again, "2026-12-21").cycleTime.startStatus).toBe("Code Review");
  });

  it("cancelar um agendamento volta ao anterior; a versão base não pode ser removida", () => {
    expect(rulesAt(removeRulesVersion(versions, "2026-12-20"), "2027-01-01").cycleTime.startStatus).toBe("In Progress");
    expect(() => removeRulesVersion(versions, "2000-01-01")).toThrow(MetricRulesError);
  });
});

describe("validação das regras", () => {
  it("aceita o padrão e normaliza as grafias", () => {
    const r = validateRules(withRules((x) => { x.cycleTime.startStatus = "Em Progresso"; }));
    expect(r.cycleTime.startStatus).toBe("In Progress");
  });
  it("recusa status fora da lista, início em Concluído e eficiência inconsistente", () => {
    expect(() => validateRules(withRules((x) => { x.cycleTime.startStatus = "UAT"; }))).toThrow(/Cycle Time/);
    expect(() => validateRules(withRules((x) => { x.cycleTime.startStatus = "Concluído"; }))).toThrow(/Cycle Time/);
    expect(() => validateRules(withRules((x) => { x.efficiency.engineering.active = []; }))).toThrow(/pelo menos um status como Ativo/);
    expect(() => validateRules(withRules((x) => { x.efficiency.engineering.wait.push("In Progress"); }))).toThrow(/ativo e de espera/);
    expect(() => validateRules(withRules((x) => { x.wipAging.upstreamStartStatus = "To Do"; }))).toThrow(/Upstream/);
    expect(() => validateRules(null)).toThrow(MetricRulesError);
  });
});
