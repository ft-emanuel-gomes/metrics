import { describe, it, expect, vi, beforeEach } from "vitest";

// Cliente do Jira falso: conta as idas e devolve o histórico "atual" do card
const get = vi.fn();
vi.mock("@/services/jira-client", () => ({ getJiraClient: () => ({ get }) }));

import { fetchChangelog, historyMatchesStatus, statusByKey } from "@/services/jira-changelog";
import { getCacheManager } from "@/cache/cache-manager";
import { findFlowStart } from "@/metrics/wip-aging";

const OLD = [
  { timestamp: "2026-10-28T15:47:00.000-0300", fromStatus: "Backlog", toStatus: "Business Definition" },
  { timestamp: "2026-12-08T15:19:00.000-0300", fromStatus: "Refinamento Técnico", toStatus: "Selected for Development" },
];
const NOW = [
  ...OLD,
  { timestamp: "2026-12-15T07:49:00.000-0300", fromStatus: "Selected for Development", toStatus: "To Do" },
  { timestamp: "2026-12-15T10:06:00.000-0300", fromStatus: "To Do", toStatus: "In Progress" },
];
const page = (t: typeof NOW) => ({
  total: t.length,
  values: t.map((x) => ({ created: x.timestamp, items: [{ field: "status", fromString: x.fromStatus, toString: x.toStatus }] })),
});

describe("Histórico em cache × status atual (AS-1202, regra de 15/12/2026)", () => {
  beforeEach(() => {
    get.mockReset();
    getCacheManager().set("changelog:AS-1202", OLD, 3600); // cache gravado antes das movimentações de hoje
  });

  it("histórico que não termina no status atual é velho", () => {
    expect(historyMatchesStatus(OLD, "In Progress")).toBe(false);
    expect(historyMatchesStatus(NOW, "IN PROGRESS")).toBe(true);
    expect(historyMatchesStatus(OLD, undefined)).toBe(true);
    expect(historyMatchesStatus([], "To Do")).toBe(true);
  });

  it("com o status atual, o cache velho é descartado e o histórico é buscado de novo", async () => {
    get.mockResolvedValue(page(NOW));
    const t = await fetchChangelog("AS-1202", "In Progress");
    expect(get).toHaveBeenCalledTimes(1);
    expect(t).toHaveLength(4);
    // WIP Aging conta da entrada em In Progress de hoje (antes: da criação, 48 dias)
    expect(findFlowStart(t, "2026-10-27T16:26:23.413-0300")).toBe("2026-12-15T10:06:00.000-0300");
  });

  it("cache que bate com o status atual é reaproveitado (sem ida ao Jira)", async () => {
    const t = await fetchChangelog("AS-1202", "Selected for Development");
    expect(get).not.toHaveBeenCalled();
    expect(t).toEqual(OLD);
  });

  it("statusByKey monta o mapa de status atual", () => {
    expect(statusByKey([{ key: "A", status: "To Do" }, { key: "B" }])).toEqual(new Map([["A", "To Do"]]));
  });
});
