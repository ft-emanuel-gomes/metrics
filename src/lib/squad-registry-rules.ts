/**
 * Regras do cadastro de squads e value streams (funções puras; leitura e gravação no S3 ficam em
 * src/services/squad-registry.ts). Requisitos 8 e 9 da Central Administrativa.
 *
 * Regras de negócio:
 * - Slug gerada do nome (minúsculas, sem acento, kebab-case, sem o prefixo "Squad"), única e IMUTÁVEL:
 *   é o endereço /dashboard/<slug> e a chave dos dados no S3 (raw/{slug}, config/team/{slug}...).
 * - Toda squad pertence a exatamente um value stream.
 * - Não há exclusão de squad: desativar esconde da navegação e mantém os dados.
 * - Value stream com squad ativa não pode ser apagado.
 */

import type { Methodology, SquadConfig } from "@/config/squads";

export interface ValueStream {
  id: string;
  name: string;
  order: number;
}

export interface SquadRecord extends SquadConfig {
  valueStreamId: string;
  /** Perfil de fluxo (Entrega 3); até lá, sempre "engenharia" */
  flowProfileId: string;
  active: boolean;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

/** Conteúdo de config/squads.json */
export interface SquadRegistryData {
  version: 1;
  valueStreams: ValueStream[];
  squads: SquadRecord[];
}

/** Campos editáveis de uma squad (o slug não entra: é gerado na criação e não muda). */
export interface SquadInput {
  name: string;
  code: string;
  project: string;
  methodology: Methodology;
  boardId: number;
  teamFieldValue: string;
  valueStreamId: string;
  teamSize: number;
  r2FixVersion?: string;
}

export const DEFAULT_FLOW_PROFILE = "engenharia";
export const SEED_ACTOR = "sistema";

export class RegistryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RegistryValidationError";
  }
}

/** Nome de exibição: sem o prefixo "Squad " (mesma regra do menu e da home). */
export const displayName = (name: string) => name.replace(/^Squad\s+/i, "").trim();

/** "Squad Fundos & Previdência" → "fundos-previdencia" */
export function slugify(text: string): string {
  return displayName(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Código e nome da squad a partir do nome do projeto no Jira, no padrão "<código> |<nome>"
 * (ex.: "12 |Squad Renda Variável" → código "12", nome "Squad Renda Variável"). Fora do padrão: só o nome.
 */
export function parseJiraProjectName(projectName: string): { code?: string; name?: string } {
  const text = projectName.trim();
  const m = text.match(/^(\d{1,3})\s*[|\-–]\s*(.+)$/);
  if (m) return { code: m[1].padStart(2, "0"), name: m[2].trim() };
  return text ? { name: text } : {};
}

/** Slug única: se já existir (ativa ou não), acrescenta -2, -3... */
export function uniqueSlug(name: string, existing: Iterable<string>): string {
  const base = slugify(name);
  if (!base) throw new RegistryValidationError("Informe um nome com letras ou números.");
  const taken = new Set(existing);
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

export function valueStreamIdFrom(name: string, existing: Iterable<string>): string {
  return uniqueSlug(name, existing);
}

/** Cadastro inicial: as squads de hoje com os mesmos valores, nos value streams do menu de hoje. */
export function buildSeed(
  squads: SquadConfig[],
  seedStreams: { id: string; name: string; slugs: string[] }[],
  nowIso: string
): SquadRegistryData {
  const streamOf = new Map(seedStreams.flatMap((v) => v.slugs.map((s) => [s, v.id] as const)));
  const valueStreams = seedStreams.map((v, i) => ({ id: v.id, name: v.name, order: i + 1 }));
  return {
    version: 1,
    valueStreams,
    squads: squads.map((s) => ({
      ...s,
      // Squad fora do menu antigo cai no primeiro value stream (não acontece com as 9 atuais)
      valueStreamId: streamOf.get(s.slug) ?? valueStreams[0].id,
      flowProfileId: DEFAULT_FLOW_PROFILE,
      active: true,
      createdAt: nowIso,
      createdBy: SEED_ACTOR,
      updatedAt: nowIso,
      updatedBy: SEED_ACTOR,
    })),
  };
}

const trimmed = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/**
 * Valida e normaliza os campos de uma squad. `currentSlug` = edição (a própria squad não conta como duplicada).
 * Não consulta o Jira (projeto, board e "Monte Bravo Teams" são conferidos no serviço).
 */
export function validateSquadInput(raw: Partial<Record<keyof SquadInput, unknown>>, data: SquadRegistryData, currentSlug?: string): SquadInput {
  const name = trimmed(raw.name);
  const code = trimmed(raw.code);
  const project = trimmed(raw.project).toUpperCase();
  const teamFieldValue = trimmed(raw.teamFieldValue);
  const valueStreamId = trimmed(raw.valueStreamId);
  const methodology = raw.methodology;
  const boardId = Number(raw.boardId);
  const teamSize = Number(raw.teamSize);
  const r2FixVersion = trimmed(raw.r2FixVersion);

  if (!name) throw new RegistryValidationError("Informe o nome da squad.");
  if (name.length > 60) throw new RegistryValidationError("O nome da squad deve ter até 60 caracteres.");
  if (!/^\d{1,3}$/.test(code)) throw new RegistryValidationError("O código deve ter de 1 a 3 dígitos (ex.: 18).");
  if (!/^[A-Z][A-Z0-9_]{0,19}$/.test(project)) throw new RegistryValidationError("Informe a chave do projeto Jira (ex.: FD).");
  if (methodology !== "sprint" && methodology !== "kanban") throw new RegistryValidationError("Escolha a metodologia: Sprint ou Kanban.");
  if (!Number.isInteger(boardId) || boardId <= 0) throw new RegistryValidationError("Escolha o board do projeto no Jira.");
  if (!teamFieldValue) throw new RegistryValidationError('Informe o valor do campo "Monte Bravo Teams".');
  if (!data.valueStreams.some((v) => v.id === valueStreamId)) throw new RegistryValidationError("Escolha o value stream da squad.");
  if (!Number.isInteger(teamSize) || teamSize < 1 || teamSize > 50) throw new RegistryValidationError("O tamanho padrão do time deve ser de 1 a 50 pessoas.");

  const others = data.squads.filter((s) => s.slug !== currentSlug);
  if (others.some((s) => s.code === code)) throw new RegistryValidationError(`O código ${code} já é de outra squad.`);
  if (others.some((s) => s.name.toLowerCase() === name.toLowerCase())) throw new RegistryValidationError(`Já existe uma squad chamada "${name}".`);

  return { name, code, project, methodology, boardId, teamFieldValue, valueStreamId, teamSize, ...(r2FixVersion ? { r2FixVersion } : {}) };
}

/** Inclui a squad nova (slug gerada aqui e nunca mais alterada). */
export function addSquad(data: SquadRegistryData, input: SquadInput, actor: string, nowIso: string): { data: SquadRegistryData; squad: SquadRecord } {
  const slug = uniqueSlug(input.name, data.squads.map((s) => s.slug));
  // Release do R2 da squad nova: a mesma das demais quando não informada
  const r2FixVersion = input.r2FixVersion ?? data.squads[0]?.r2FixVersion ?? "";
  const squad: SquadRecord = {
    ...input,
    r2FixVersion,
    slug,
    flowProfileId: DEFAULT_FLOW_PROFILE,
    active: true,
    createdAt: nowIso,
    createdBy: actor,
    updatedAt: nowIso,
    updatedBy: actor,
  };
  return { data: { ...data, squads: [...data.squads, squad] }, squad };
}

export function editSquad(data: SquadRegistryData, slug: string, input: SquadInput, actor: string, nowIso: string): { data: SquadRegistryData; squad: SquadRecord } {
  const current = data.squads.find((s) => s.slug === slug);
  if (!current) throw new RegistryValidationError("Squad não encontrada.");
  const squad: SquadRecord = {
    ...current,
    ...input,
    r2FixVersion: input.r2FixVersion ?? current.r2FixVersion,
    slug: current.slug,
    updatedAt: nowIso,
    updatedBy: actor,
  };
  return { data: { ...data, squads: data.squads.map((s) => (s.slug === slug ? squad : s)) }, squad };
}

export function setSquadActive(data: SquadRegistryData, slug: string, active: boolean, actor: string, nowIso: string): { data: SquadRegistryData; squad: SquadRecord } {
  const current = data.squads.find((s) => s.slug === slug);
  if (!current) throw new RegistryValidationError("Squad não encontrada.");
  if (active && !data.valueStreams.some((v) => v.id === current.valueStreamId)) {
    throw new RegistryValidationError("O value stream desta squad não existe mais: edite a squad e escolha outro antes de reativar.");
  }
  const squad: SquadRecord = { ...current, active, updatedAt: nowIso, updatedBy: actor };
  return { data: { ...data, squads: data.squads.map((s) => (s.slug === slug ? squad : s)) }, squad };
}

function validStreamName(raw: unknown, data: SquadRegistryData, currentId?: string): string {
  const name = trimmed(raw);
  if (!name) throw new RegistryValidationError("Informe o nome do value stream.");
  if (name.length > 40) throw new RegistryValidationError("O nome do value stream deve ter até 40 caracteres.");
  if (data.valueStreams.some((v) => v.id !== currentId && v.name.toLowerCase() === name.toLowerCase())) {
    throw new RegistryValidationError(`Já existe o value stream "${name}".`);
  }
  return name;
}

export function addValueStream(data: SquadRegistryData, rawName: unknown): { data: SquadRegistryData; valueStream: ValueStream } {
  const name = validStreamName(rawName, data);
  const valueStream: ValueStream = {
    id: valueStreamIdFrom(name, data.valueStreams.map((v) => v.id)),
    name,
    order: Math.max(0, ...data.valueStreams.map((v) => v.order)) + 1,
  };
  return { data: { ...data, valueStreams: [...data.valueStreams, valueStream] }, valueStream };
}

export function renameValueStream(data: SquadRegistryData, id: string, rawName: unknown): SquadRegistryData {
  if (!data.valueStreams.some((v) => v.id === id)) throw new RegistryValidationError("Value stream não encontrado.");
  const name = validStreamName(rawName, data, id);
  return { ...data, valueStreams: data.valueStreams.map((v) => (v.id === id ? { ...v, name } : v)) };
}

/** Nova ordem: a lista completa de ids, do primeiro ao último. */
export function reorderValueStreams(data: SquadRegistryData, ids: unknown): SquadRegistryData {
  const list = Array.isArray(ids) ? ids.map(String) : [];
  const current = new Set(data.valueStreams.map((v) => v.id));
  if (list.length !== current.size || new Set(list).size !== list.length || list.some((id) => !current.has(id))) {
    throw new RegistryValidationError("A nova ordem precisa ter todos os value streams, uma vez cada.");
  }
  const pos = new Map(list.map((id, i) => [id, i + 1]));
  return { ...data, valueStreams: data.valueStreams.map((v) => ({ ...v, order: pos.get(v.id)! })) };
}

export function removeValueStream(data: SquadRegistryData, id: string): SquadRegistryData {
  if (!data.valueStreams.some((v) => v.id === id)) throw new RegistryValidationError("Value stream não encontrado.");
  const active = data.squads.filter((s) => s.active && s.valueStreamId === id);
  if (active.length > 0) {
    throw new RegistryValidationError(
      `Não é possível apagar: ${active.length === 1 ? "a squad" : "as squads"} ${active.map((s) => displayName(s.name)).join(", ")} ${active.length === 1 ? "está vinculada" : "estão vinculadas"} a ele. Mude o value stream delas antes.`
    );
  }
  return { ...data, valueStreams: data.valueStreams.filter((v) => v.id !== id) };
}

export interface NavGroup {
  valueStream: { id: string; name: string };
  squads: { slug: string; name: string }[];
}

/**
 * Navegação por value stream: só squads ativas que passam no filtro de acesso. Value streams pela ordem do
 * cadastro; squads pelo nome de exibição (mesma ordem do menu antigo). Grupos vazios ficam de fora.
 */
export function buildNav(data: SquadRegistryData, canSee: (slug: string) => boolean): NavGroup[] {
  return [...data.valueStreams]
    .sort((a, b) => a.order - b.order)
    .map((v) => ({
      valueStream: { id: v.id, name: v.name },
      squads: data.squads
        .filter((s) => s.active && s.valueStreamId === v.id && canSee(s.slug))
        .map((s) => ({ slug: s.slug, name: displayName(s.name) }))
        .sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    }))
    .filter((g) => g.squads.length > 0);
}
