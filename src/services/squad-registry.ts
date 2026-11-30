/**
 * Cadastro de squads e value streams (Central Administrativa, Entrega 2), em config/squads.json no S3.
 * Único ponto de leitura das squads em tempo de execução (substitui SQUADS_CONFIG).
 *
 * - Primeira leitura sem arquivo: grava a semente (as 9 squads de src/config/squads.ts, autor "sistema").
 * - S3 indisponível: usa o cache do config-store; sem cache, a semente em memória (paridade com antes).
 * - Squad desativada: some da navegação e das rotas do dashboard; os dados ficam.
 */

import { SEED_VALUE_STREAMS, SQUADS_CONFIG } from "@/config/squads";
import {
  SEED_ACTOR,
  addSquad,
  addValueStream,
  buildNav,
  buildSeed,
  editSquad,
  removeValueStream,
  renameValueStream,
  reorderValueStreams,
  setSquadActive,
  validateSquadInput,
  type NavGroup,
  type SquadInput,
  type SquadRecord,
  type SquadRegistryData,
  type ValueStream,
} from "@/lib/squad-registry-rules";
import { ConfigConflictError, ConfigUnavailableError, readConfig, updateConfig, writeConfig, type Audited } from "./config-store";

export type { NavGroup, SquadRecord, ValueStream } from "@/lib/squad-registry-rules";

export const REGISTRY_KEY = "config/squads.json";

const seed = () => buildSeed(Object.values(SQUADS_CONFIG), SEED_VALUE_STREAMS, new Date().toISOString());

/** Cadastro atual; cria a semente na primeira leitura. */
export async function loadRegistry(): Promise<SquadRegistryData & Partial<Audited>> {
  try {
    const { data } = await readConfig<SquadRegistryData & Audited>(REGISTRY_KEY);
    if (data) return data;
    try {
      return await writeConfig(REGISTRY_KEY, seed(), { actor: SEED_ACTOR, ifNoneMatch: true });
    } catch (error) {
      // Outra requisição gravou a semente antes: usa a gravada
      if (error instanceof ConfigConflictError) {
        const saved = await readConfig<SquadRegistryData & Audited>(REGISTRY_KEY, { fresh: true });
        if (saved.data) return saved.data;
      }
      throw error;
    }
  } catch (error) {
    if (error instanceof ConfigUnavailableError || error instanceof ConfigConflictError) {
      console.error("[squad-registry] S3 indisponível, usando as squads da semente:", error.message);
      return seed();
    }
    throw error;
  }
}

/** Squad para o app: sem os campos de auditoria (quem cadastrou/alterou fica só na API de administração). */
export type Squad = Omit<SquadRecord, "createdAt" | "createdBy" | "updatedAt" | "updatedBy">;

function withoutAudit(s: SquadRecord): Squad {
  const { createdAt, createdBy, updatedAt, updatedBy, ...rest } = s;
  void createdAt; void createdBy; void updatedAt; void updatedBy;
  return rest;
}

/** Squad pelo slug. Desativada só com `includeInactive` (telas de administração). */
export async function getSquad(slug: string, opts: { includeInactive?: boolean } = {}): Promise<Squad | null> {
  const s = (await loadRegistry()).squads.find((x) => x.slug === slug);
  return s && (s.active || opts.includeInactive) ? withoutAudit(s) : null;
}

/** Squads na ordem do cadastro (a das 9 atuais, as novas no fim). */
export async function listSquads(opts: { includeInactive?: boolean } = {}): Promise<Squad[]> {
  return (await loadRegistry()).squads.filter((s) => s.active || opts.includeInactive).map(withoutAudit);
}

export async function listValueStreams(): Promise<ValueStream[]> {
  return [...(await loadRegistry()).valueStreams].sort((a, b) => a.order - b.order);
}

/** Menu por value stream, só com as squads que o usuário pode ver. */
export async function listNav(canSee: (slug: string) => boolean): Promise<NavGroup[]> {
  return buildNav(await loadRegistry(), canSee);
}

/** Aplica uma alteração no cadastro com controle de concorrência (ETag) e autoria. */
async function mutate<R>(actor: string, change: (data: SquadRegistryData) => { data: SquadRegistryData; result: R }): Promise<R> {
  // Garante a semente antes da primeira alteração
  await loadRegistry();
  let result: R | undefined;
  await updateConfig<SquadRegistryData>(
    REGISTRY_KEY,
    (current) => {
      const out = change(current ?? seed());
      result = out.result;
      return out.data;
    },
    { actor }
  );
  return result as R;
}

/** Valida contra o cadastro atual (pré-checagem antes das consultas ao Jira). */
export async function checkSquadInput(raw: Partial<Record<keyof SquadInput, unknown>>, currentSlug?: string): Promise<SquadInput> {
  return validateSquadInput(raw, await loadRegistry(), currentSlug);
}

// A validação é refeita dentro da gravação, com o cadastro mais recente (concorrência entre administradores)
export const createSquad = (input: SquadInput, actor: string) =>
  mutate(actor, (d) => {
    const r = addSquad(d, validateSquadInput(input, d), actor, new Date().toISOString());
    return { data: r.data, result: r.squad };
  });

export const updateSquad = (slug: string, input: SquadInput, actor: string) =>
  mutate(actor, (d) => {
    const r = editSquad(d, slug, validateSquadInput(input, d, slug), actor, new Date().toISOString());
    return { data: r.data, result: r.squad };
  });

export const changeSquadActive = (slug: string, active: boolean, actor: string) =>
  mutate(actor, (d) => {
    const r = setSquadActive(d, slug, active, actor, new Date().toISOString());
    return { data: r.data, result: r.squad };
  });

export const createValueStream = (name: unknown, actor: string) =>
  mutate(actor, (d) => {
    const r = addValueStream(d, name);
    return { data: r.data, result: r.valueStream };
  });

export const renameValueStreamById = (id: string, name: unknown, actor: string) =>
  mutate(actor, (d) => ({ data: renameValueStream(d, id, name), result: undefined }));

export const reorderValueStreamsByIds = (ids: unknown, actor: string) =>
  mutate(actor, (d) => ({ data: reorderValueStreams(d, ids), result: undefined }));

export const deleteValueStream = (id: string, actor: string) =>
  mutate(actor, (d) => ({ data: removeValueStream(d, id), result: undefined }));
