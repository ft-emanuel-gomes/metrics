import { describe, expect, it } from "vitest";
import { periodWords } from "../../src/lib/period-words";

describe("palavras do período", () => {
  it("squad de sprint fala em sprint e squad Kanban fala em mês", () => {
    expect(periodWords(false)).toEqual({ per: "sprint", previousAvg: "vs média das sprints anteriores" });
    expect(periodWords(undefined).per).toBe("sprint");
    expect(periodWords(true)).toEqual({ per: "mês", previousAvg: "vs média dos meses anteriores" });
  });
});