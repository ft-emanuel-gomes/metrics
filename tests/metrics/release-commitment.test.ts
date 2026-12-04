import { describe, it, expect } from "vitest";
import { ancestorOfType, buildDomainCommitments, hierarchyTypeOf, type HierarchyNode } from "../../src/metrics/release-commitment";

const node = (key: string, type: HierarchyNode["type"], parentKey: string | null, status = "In Progress"): HierarchyNode => ({ key, type, title: key, status, parentKey });
const nodes = new Map<string, HierarchyNode>(
  [
    node("DM-142", "domain", null),
    node("IN-329", "initiative", "DM-142"),
    node("IN-330", "initiative", "DM-142"),
    node("EP-1", "epic", "IN-329"),
    node("EP-2", "epic", "IN-330"),
    node("FT-1", "feature", "EP-1"),
    node("FT-2", "feature", "EP-1"),
    node("FT-3", "feature", "EP-2"),
    node("DM-144", "domain", null),
    node("IN-322", "initiative", "DM-144"),
    node("EP-9", "epic", "IN-322"),
    node("FT-9", "feature", "EP-9"),
  ].map((n) => [n.key, n])
);

describe("Compromisso da Release por domínio", () => {
  it("conta só o que está na release; Iniciativa concluída só com todos os itens dela concluídos", () => {
    const c = buildDomainCommitments(
      [
        { key: "EP-1", type: "epic", status: "In Progress" },
        { key: "FT-1", type: "feature", status: "Concluído" },
        { key: "FT-2", type: "feature", status: "Concluído" },
        { key: "FT-3", type: "feature", status: "Concluído" }, // EP-2 fora da release; IN-330 entra pela FT-3
      ],
      nodes
    ).get("DM-142")!;
    expect(c.byType).toEqual({ initiative: { total: 2, done: 1 }, epic: { total: 1, done: 0 }, feature: { total: 3, done: 3 } });
    // Percentual só pelas Features da release: 3 de 3 concluídas
    expect([c.total, c.done, c.pct]).toEqual([3, 3, 100]);
  });

  it("cancelado/rejeitado fica fora; domínio sem item na release não aparece", () => {
    const m = buildDomainCommitments([{ key: "FT-9", type: "feature", status: "Cancelado" }, { key: "FT-1", type: "feature", status: "To Do" }], nodes);
    expect(m.has("DM-144")).toBe(false);
    expect(m.get("DM-142")!.byType.feature).toEqual({ total: 1, done: 0 });
  });

  it("sobe a hierarquia até o domínio; tipos em inglês ou português", () => {
    expect(ancestorOfType("FT-3", "domain", nodes)?.key).toBe("DM-142");
    expect(ancestorOfType("FT-3", "initiative", nodes)?.key).toBe("IN-330");
    expect([hierarchyTypeOf("Domain"), hierarchyTypeOf("Iniciativa"), hierarchyTypeOf("Épico"), hierarchyTypeOf("Story")]).toEqual(["domain", "initiative", "epic", "other"]);
  });
});
