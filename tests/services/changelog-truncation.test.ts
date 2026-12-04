import { describe, it, expect } from "vitest";
import { isChangelogTruncated } from "../../src/services/jira-changelog";

const h = (n: number) => Array.from({ length: n }, (_, i) => ({ created: `2026-11-${String(i + 1).padStart(2, "0")}`, items: [] }));

describe("changelog inline cortado pela busca do Jira (máx. 40 históricos)", () => {
  it("BK-1212: 40 recebidos de 69 = cortado", () => {
    expect(isChangelogTruncated({ histories: h(40), total: 69, maxResults: 40 })).toBe(true);
  });
  it("completo quando o total bate com o recebido", () => {
    expect(isChangelogTruncated({ histories: h(12), total: 12, maxResults: 40 })).toBe(false);
  });
  it("sem total: cortado se veio a página cheia", () => {
    expect(isChangelogTruncated({ histories: h(40), maxResults: 40 })).toBe(true);
    expect(isChangelogTruncated({ histories: h(10), maxResults: 40 })).toBe(false);
  });
  it("sem changelog não é cortado", () => {
    expect(isChangelogTruncated(undefined)).toBe(false);
    expect(isChangelogTruncated({ histories: [], total: 0 })).toBe(false);
  });
});
