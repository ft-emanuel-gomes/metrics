import { describe, it, expect } from "vitest";
import { peopleAllocation } from "../../src/metrics/sprint-executive";
import { toIssueTypeRef } from "../../src/lib/issuetype-icon";

const ana = { accountId: "ana", name: "Ana" };
const bia = { accountId: "bia", name: "Bia" };
const story = { name: "Story", iconUrl: "/api/issuetype-icon/10315" };
const subBug = { name: "Sub-bug", iconUrl: "/api/issuetype-icon/10303" };
const subTask = { name: "Sub-task", iconUrl: "/api/issuetype-icon/10681" };
const never = () => false;

describe("tipos de issue por pessoa (coluna Issue dos Engenheiros)", () => {
  it("só os tipos que carregam horas da pessoa, sem repetir", () => {
    const people = peopleAllocation(
      [{ key: "LC-1", estimateHours: 10, doneAtMs: null, assignee: ana, issueType: story }],
      [
        { key: "LC-2", parentKey: "LC-1", hours: 3, doneAtMs: null, assignee: ana, issueType: subBug },
        { key: "LC-3", parentKey: "LC-1", hours: 2, doneAtMs: null, assignee: ana, issueType: subBug },
        { key: "LC-4", parentKey: "LC-1", hours: 4, doneAtMs: null, assignee: bia, issueType: subTask },
      ],
      never
    );
    const byId = new Map(people.map((p) => [p.accountId, p]));
    // Ana: 5h nos Sub-bugs + 1h que o card passa das subtasks (10 - 9) → Sub-bug e Story
    expect(byId.get("ana")!.issueTypes.map((t) => t.name).sort()).toEqual(["Story", "Sub-bug"]);
    expect(byId.get("bia")!.issueTypes.map((t) => t.name)).toEqual(["Sub-task"]);
  });

  it("card coberto pelas subtasks não entra como tipo do dono", () => {
    const people = peopleAllocation(
      [{ key: "LC-1", estimateHours: 4, doneAtMs: null, assignee: ana, issueType: story }],
      [{ key: "LC-2", parentKey: "LC-1", hours: 4, doneAtMs: null, assignee: bia, issueType: subTask }],
      never
    );
    expect(people.find((p) => p.accountId === "ana")).toBeUndefined();
    expect(people.find((p) => p.accountId === "bia")!.issueTypes.map((t) => t.name)).toEqual(["Sub-task"]);
  });

  it("ícone servido pelo app a partir do número do avatar do Jira", () => {
    expect(toIssueTypeRef({ name: "Task", iconUrl: "https://x.atlassian.net/rest/api/2/universal_avatar/view/type/issuetype/avatar/10680?size=medium" })).toEqual({
      name: "Task",
      iconUrl: "/api/issuetype-icon/10680",
    });
    expect(toIssueTypeRef({ name: "Outro", iconUrl: "https://evil.example/x.png" })).toEqual({ name: "Outro" });
  });
});
