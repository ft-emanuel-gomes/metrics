import { describe, it, expect } from "vitest";
import { SEED_VALUE_STREAMS, SQUADS_CONFIG } from "../../src/config/squads";
import {
  RegistryValidationError,
  addSquad,
  addValueStream,
  buildNav,
  buildSeed,
  editSquad,
  removeValueStream,
  reorderValueStreams,
  setSquadActive,
  parseJiraProjectName,
  slugify,
  uniqueSlug,
  validateSquadInput,
  type SquadInput,
} from "../../src/lib/squad-registry-rules";

const NOW = "2026-11-27T12:00:00.000Z";
const seed = () => buildSeed(Object.values(SQUADS_CONFIG), SEED_VALUE_STREAMS, NOW);
const fundos: SquadInput = {
  name: "Squad Fundos",
  code: "18",
  project: "FD",
  methodology: "sprint",
  boardId: 9999,
  teamFieldValue: "Squad Fundos",
  valueStreamId: "oferta",
  teamSize: 5,
};

describe("slug", () => {
  it("minúsculas, sem acento, kebab-case e sem o prefixo Squad", () => {
    expect(slugify("Squad Fundos & Previdência")).toBe("fundos-previdencia");
    expect(slugify("Squad Renda Variável")).toBe("renda-variavel");
    expect(slugify("  Experiência   Digital ")).toBe("experiencia-digital");
  });

  it("é única: acrescenta -2, -3 quando já existe", () => {
    expect(uniqueSlug("Fundos", ["fundos"])).toBe("fundos-2");
    expect(uniqueSlug("Fundos", ["fundos", "fundos-2"])).toBe("fundos-3");
    expect(uniqueSlug("Fundos", [])).toBe("fundos");
  });

  it("recusa nome sem letras nem números", () => {
    expect(() => uniqueSlug("Squad !!!", [])).toThrow(RegistryValidationError);
  });

  it("não muda ao editar o nome (endereço e chaves no S3 preservados)", () => {
    const { data, squad } = addSquad(seed(), fundos, "admin@mb", NOW);
    const edited = editSquad(data, squad.slug, { ...fundos, name: "Squad Fundos e Previdência" }, "admin@mb", NOW).squad;
    expect(edited.slug).toBe("fundos");
    expect(edited.name).toBe("Squad Fundos e Previdência");
  });
});

describe("semente (paridade com antes do cadastro)", () => {
  it("tem as 9 squads com os mesmos valores, ativas, no perfil Engenharia", () => {
    const d = seed();
    expect(d.squads).toHaveLength(9);
    for (const s of d.squads) {
      const old = SQUADS_CONFIG[s.slug];
      expect({ ...s }).toMatchObject({ ...old, active: true, flowProfileId: "engenharia", createdBy: "sistema" });
    }
    // teamFieldValue diferente do nome continua igual
    expect(d.squads.find((s) => s.slug === "renda-fixa")?.teamFieldValue).toBe("Squad Renda Fixa e Híbridos");
  });

  it("monta o mesmo menu de antes (value streams e squads na mesma ordem)", () => {
    const nav = buildNav(seed(), () => true);
    expect(nav.map((g) => g.valueStream.name)).toEqual(["Relacionamento", "Crescimento", "Oferta", "Operação"]);
    expect(nav.map((g) => g.squads.map((s) => s.slug))).toEqual(SEED_VALUE_STREAMS.map((v) => v.slugs));
  });

  it("menu respeita o acesso e esconde grupos vazios", () => {
    const nav = buildNav(seed(), (slug) => slug === "riscos");
    expect(nav).toEqual([{ valueStream: { id: "oferta", name: "Oferta" }, squads: [{ slug: "riscos", name: "Riscos" }] }]);
  });
});

describe("cadastro de squad", () => {
  it("valida e normaliza os campos", () => {
    const input = validateSquadInput({ ...fundos, project: " fd ", name: " Squad Fundos " }, seed());
    expect(input.project).toBe("FD");
    expect(input.name).toBe("Squad Fundos");
  });

  it.each([
    [{ name: "" }, "nome"],
    [{ code: "abc" }, "código"],
    [{ project: "1X" }, "projeto"],
    [{ methodology: "scrum" }, "metodologia"],
    [{ boardId: 0 }, "board"],
    [{ teamFieldValue: " " }, "Monte Bravo Teams"],
    [{ valueStreamId: "nao-existe" }, "value stream"],
    [{ teamSize: 0 }, "tamanho"],
  ])("recusa %o", (patch, expected) => {
    expect(() => validateSquadInput({ ...fundos, ...patch }, seed())).toThrow(new RegExp(expected, "i"));
  });

  it("recusa código ou nome já usados por outra squad, mas não pela própria", () => {
    expect(() => validateSquadInput({ ...fundos, code: "09" }, seed())).toThrow(/código 09/);
    expect(() => validateSquadInput({ ...fundos, name: "Squad Riscos" }, seed())).toThrow(/Já existe/);
    const riscos = seed().squads.find((s) => s.slug === "riscos")!;
    expect(() => validateSquadInput({ ...riscos }, seed(), "riscos")).not.toThrow();
  });

  it("squad nova entra ativa, com autoria, e aparece no menu do value stream dela", () => {
    const { data, squad } = addSquad(seed(), fundos, "admin@mb", NOW);
    expect(squad).toMatchObject({ slug: "fundos", active: true, createdBy: "admin@mb", r2FixVersion: SQUADS_CONFIG.riscos.r2FixVersion });
    const oferta = buildNav(data, () => true).find((g) => g.valueStream.id === "oferta")!;
    expect(oferta.squads.map((s) => s.slug)).toEqual(["fundos", "renda-fixa", "renda-variavel", "riscos"]);
  });

  it("desativar esconde do menu e mantém o registro", () => {
    const { data } = setSquadActive(seed(), "riscos", false, "admin@mb", NOW);
    expect(data.squads.find((s) => s.slug === "riscos")?.active).toBe(false);
    expect(buildNav(data, () => true).flatMap((g) => g.squads.map((s) => s.slug))).not.toContain("riscos");
  });
});

describe("value streams", () => {
  it("cria no fim da ordem", () => {
    const { data, valueStream } = addValueStream(seed(), "Plataforma");
    expect(valueStream).toEqual({ id: "plataforma", name: "Plataforma", order: 5 });
    expect(data.valueStreams).toHaveLength(5);
  });

  it("recusa nome repetido", () => {
    expect(() => addValueStream(seed(), "oferta")).toThrow(/Já existe/);
  });

  it("não apaga com squad ativa vinculada; apaga quando só há desativadas", () => {
    expect(() => removeValueStream(seed(), "operacao")).toThrow(/Banking, Consolidação/);
    let d = setSquadActive(seed(), "custodia", false, "a", NOW).data;
    d = setSquadActive(d, "consolidacao", false, "a", NOW).data;
    expect(removeValueStream(d, "operacao").valueStreams.map((v) => v.id)).not.toContain("operacao");
  });

  it("reativar squad cujo value stream foi apagado é recusado", () => {
    let d = setSquadActive(seed(), "custodia", false, "a", NOW).data;
    d = setSquadActive(d, "consolidacao", false, "a", NOW).data;
    d = removeValueStream(d, "operacao");
    expect(() => setSquadActive(d, "custodia", true, "a", NOW)).toThrow(/value stream/);
  });

  it("reordena com a lista completa e recusa lista incompleta ou repetida", () => {
    const d = reorderValueStreams(seed(), ["operacao", "oferta", "crescimento", "relacionamento"]);
    expect(buildNav(d, () => true).map((g) => g.valueStream.id)).toEqual(["operacao", "oferta", "crescimento", "relacionamento"]);
    expect(() => reorderValueStreams(seed(), ["oferta", "operacao"])).toThrow(RegistryValidationError);
    expect(() => reorderValueStreams(seed(), ["oferta", "oferta", "crescimento", "relacionamento"])).toThrow(RegistryValidationError);
  });
});

describe("código e nome a partir do projeto no Jira", () => {
  it('lê o padrão "<código> |<nome>" dos projetos das squads', () => {
    expect(parseJiraProjectName("12 |Squad Renda Variável")).toEqual({ code: "12", name: "Squad Renda Variável" });
    expect(parseJiraProjectName("09 |Squad Banking")).toEqual({ code: "09", name: "Squad Banking" });
    expect(parseJiraProjectName("7 - Squad Assessoria")).toEqual({ code: "07", name: "Squad Assessoria" });
  });

  it("fora do padrão: só o nome, sem código", () => {
    expect(parseJiraProjectName("Épicos")).toEqual({ name: "Épicos" });
    expect(parseJiraProjectName("  ")).toEqual({});
  });
});
