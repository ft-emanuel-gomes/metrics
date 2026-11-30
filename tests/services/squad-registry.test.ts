import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { ConfigConflictError, setConfigBackend, type ConfigBackend } from "../../src/services/config-store";
import {
  REGISTRY_KEY,
  changeSquadActive,
  createSquad,
  deleteValueStream,
  getSquad,
  listNav,
  listSquads,
} from "../../src/services/squad-registry";

function memoryBackend() {
  const files = new Map<string, { body: string; etag: string }>();
  let n = 0;
  let down = false;
  const backend: ConfigBackend = {
    async get(key) {
      if (down) throw new Error("S3 fora do ar");
      return files.get(key) ?? null;
    },
    async put(key, body, cond) {
      if (down) throw new Error("S3 fora do ar");
      const cur = files.get(key);
      if (cond.ifNoneMatch && cur) throw new ConfigConflictError(key);
      if (cond.ifMatch && cur?.etag !== cond.ifMatch) throw new ConfigConflictError(key);
      const etag = `"e${++n}"`;
      files.set(key, { body, etag });
      return { etag };
    },
  };
  return { backend, files, setDown: (v: boolean) => { down = v; } };
}

const fundos = {
  name: "Squad Fundos",
  code: "18",
  project: "FD",
  methodology: "sprint" as const,
  boardId: 9999,
  teamFieldValue: "Squad Fundos",
  valueStreamId: "oferta",
  teamSize: 5,
};

describe("squad-registry (S3)", () => {
  let mem: ReturnType<typeof memoryBackend>;
  beforeEach(() => {
    mem = memoryBackend();
    setConfigBackend(mem.backend);
  });
  afterAll(() => setConfigBackend(null));

  it("primeira leitura grava a semente com as 9 squads (autor sistema)", async () => {
    expect(await listSquads()).toHaveLength(9);
    const saved = JSON.parse(mem.files.get(REGISTRY_KEY)!.body);
    expect(saved.updatedBy).toBe("sistema");
    expect(saved.squads).toHaveLength(9);
  });

  it("squad cadastrada aparece na hora em getSquad, na lista e no menu", async () => {
    await createSquad(fundos, "admin@mb");
    expect((await getSquad("fundos"))?.project).toBe("FD");
    expect((await listSquads()).map((s) => s.slug)).toContain("fundos");
    const oferta = (await listNav(() => true)).find((g) => g.valueStream.id === "oferta");
    expect(oferta?.squads.map((s) => s.slug)).toContain("fundos");
    expect(JSON.parse(mem.files.get(REGISTRY_KEY)!.body).updatedBy).toBe("admin@mb");
  });

  it("desativada some das leituras do dashboard e continua para a administração", async () => {
    await changeSquadActive("riscos", false, "admin@mb");
    expect(await getSquad("riscos")).toBeNull();
    expect((await getSquad("riscos", { includeInactive: true }))?.active).toBe(false);
    expect((await listSquads()).map((s) => s.slug)).not.toContain("riscos");
    expect(await listSquads({ includeInactive: true })).toHaveLength(9);
  });

  it("validação vale na gravação: value stream com squad ativa não é apagado", async () => {
    await expect(deleteValueStream("oferta", "admin@mb")).rejects.toThrow(/Não é possível apagar/);
  });

  it("S3 fora do ar e sem cache: usa a semente (dashboards continuam iguais)", async () => {
    mem.setDown(true);
    const squads = await listSquads();
    expect(squads).toHaveLength(9);
    expect(squads.map((s) => s.slug)).toContain("custodia");
  });
});
