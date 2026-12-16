/**
 * Decisão da capacidade de uma sprint (função pura; o acesso ao Jira e ao S3 fica em capacity-resolver.ts).
 *
 * Ordem (regra de negócio, sem nenhuma ação manual obrigatória):
 * 1. Configuração por integrante já salva para a sprint (ajustada, herdada ou padrão) → usa.
 * 2. Sprint concluída sem configuração por integrante → formato da época: legado salvo (pessoas × 6h × dias)
 *    ou, sem legado, teamSize da squad × 6h × dias (igual a antes desta feature).
 * 3. Sprint editável (vigente ou próxima):
 *    a. existe configuração por integrante numa sprint anterior → herda (integrantes atuais, % e horas configurados);
 *    b. senão, existe legado salvo para esta sprint → continua com o legado (Requisito 6.3);
 *    c. senão, a squad tem integrantes → todos a 100% com as horas padrão (Requisito 6.4);
 *    d. senão → teamSize da squad × horas padrão × dias (igual a hoje).
 * Nos casos 3a e 3c a configuração é materializada (gravada automaticamente), para congelar o histórico quando
 * a sprint for concluída.
 * Horas por dia (16/12/2026): só o valor global; a atuação (função) de cada integrante é herdada junto com o %.
 * Atuação somando as squads (cross-squad-allocation.ts), opção 1 de 09/12/2026: nada é cortado automaticamente.
 * Só o integrante NOVO na herança (3a) entra com o disponível (100% − o que ele tem nas outras squads no mesmo
 * período). Quem passa de 100% é sinalizado no editor; o limite vale ao salvar.
 */

import {
  LEGACY_HOURS_PER_DAY,
  computeCapacity,
  computeLegacyCapacity,
  inheritSprintCapacity,
  type CapacityTotals,
  type SprintMemberCapacity,
} from "./capacity";
import { capToAvailable } from "./cross-squad-allocation";

/** Configuração por integrante gravada para uma sprint. */
export interface SprintCapacityConfig {
  version: 2;
  source: "ajustada" | "herdada" | "padrao";
  /** Sprint de onde veio a configuração (source = herdada) */
  inheritedFromSprintId?: number;
  /** Dias úteis ajustados à mão; ausente = automático pelas datas do Jira */
  businessDays?: number;
  members: SprintMemberCapacity[];
}

/** Formato antigo de config/capacity.json */
export interface LegacyCapacityEntry {
  teamSize: number;
  businessDays?: number;
}

export type CapacitySource = "ajustada" | "herdada" | "padrao" | "legado" | "time-padrao";

export interface CapacityDecisionInput {
  sprintId: number;
  /** Vigente ou próxima (única que aceita ajuste e materialização) */
  editable: boolean;
  /** Dias úteis pelas datas do Jira (fuso de Brasília); undefined = sprint sem datas */
  autoBusinessDays?: number;
  own: SprintCapacityConfig | null;
  /** Configuração por integrante da sprint anterior mais próxima (só para editável) */
  previous: { sprintId: number; config: SprintCapacityConfig } | null;
  legacy: LegacyCapacityEntry | null;
  /** Integrantes ativos da squad, em ordem */
  activeMemberIds: string[];
  /** Horas por dia padrão (squad → global) */
  defaultHoursPerDay: number;
  /** teamSize do cadastro da squad (fallback) */
  squadTeamSize: number;
  /** Disponível de cada integrante (100% − outras squads no mesmo período). Ausente = sem limite. */
  available?: Map<string, number>;
}

export interface CapacityDecision extends CapacityTotals {
  source: CapacitySource;
  inheritedFromSprintId?: number;
  /** Dias úteis ajustados à mão (diferentes do automático) */
  businessDaysManual: boolean;
  /** Configuração por integrante usada (vazia para legado e time-padrão) */
  members: SprintMemberCapacity[];
  /** Pessoas e horas do formato antigo (legado e time-padrão) */
  legacy?: { teamSize: number; hoursPerDay: number };
  /** Configuração a gravar automaticamente (materialização), quando houver */
  materialize?: SprintCapacityConfig;
  /** Integrantes cujo % herdado (ou padrão) foi reduzido ao disponível */
  cappedMemberIds?: string[];
}

/** Sem datas e sem ajuste: mesmo padrão da tela atual (10 dias). */
const FALLBACK_BUSINESS_DAYS = 10;

export function decideSprintCapacity(input: CapacityDecisionInput): CapacityDecision {
  const auto = input.autoBusinessDays;
  const daysOf = (manual?: number) => {
    const days = manual ?? auto ?? FALLBACK_BUSINESS_DAYS;
    return { days, manual: manual !== undefined && manual !== auto };
  };

  // 1. Configuração por integrante salva
  if (input.own) {
    const { days, manual } = daysOf(input.own.businessDays ?? input.legacy?.businessDays);
    // Regra de 16/12/2026: as horas por dia são só o valor global (sem ajuste por integrante). Sprint editável usa o
    // valor vigente na data de início dela; a concluída mantém o que foi gravado na época (histórico).
    const members = input.editable
      ? input.own.members.map((m) => ({ ...m, hoursPerDay: input.defaultHoursPerDay, hoursOverride: false }))
      : input.own.members;
    return {
      ...computeCapacity(members, days),
      source: input.own.source,
      inheritedFromSprintId: input.own.inheritedFromSprintId,
      businessDaysManual: manual,
      members,
    };
  }

  const legacyDecision = (entry: LegacyCapacityEntry | null, hours: number, source: "legado" | "time-padrao"): CapacityDecision => {
    const teamSize = entry?.teamSize ?? input.squadTeamSize;
    const { days, manual } = daysOf(entry?.businessDays);
    return {
      ...computeLegacyCapacity(teamSize, hours, days),
      source,
      businessDaysManual: manual,
      members: [],
      legacy: { teamSize, hoursPerDay: hours },
    };
  };

  // 2. Concluída: formato da época (sempre 6h)
  if (!input.editable) {
    return legacyDecision(input.legacy, LEGACY_HOURS_PER_DAY, input.legacy ? "legado" : "time-padrao");
  }

  // 3a. Herança da sprint anterior
  if (input.previous) {
    // Opção 1 (09/12/2026): quem já estava na squad mantém o % herdado (sem corte automático; acima de 100% só é
    // sinalizado). Só o integrante NOVO (fora da configuração anterior) entra com o disponível.
    const before = new Set(input.previous.config.members.map((m) => m.accountId));
    const newOnly = new Map([...(input.available ?? new Map())].filter(([id]) => !before.has(id)));
    const { members, cappedIds } = capToAvailable(
      inheritSprintCapacity(input.previous.config.members, input.activeMemberIds, input.defaultHoursPerDay),
      newOnly
    );
    const materialize: SprintCapacityConfig = {
      version: 2,
      source: "herdada",
      inheritedFromSprintId: input.previous.sprintId,
      // Dias úteis ajustados à mão no legado desta sprint continuam valendo
      ...(input.legacy?.businessDays ? { businessDays: input.legacy.businessDays } : {}),
      members,
    };
    const { days, manual } = daysOf(materialize.businessDays);
    return {
      ...computeCapacity(members, days),
      source: "herdada",
      inheritedFromSprintId: input.previous.sprintId,
      businessDaysManual: manual,
      members,
      materialize,
      ...(cappedIds.length > 0 ? { cappedMemberIds: cappedIds } : {}),
    };
  }

  // 3b. Legado salvo para esta sprint
  if (input.legacy) return legacyDecision(input.legacy, LEGACY_HOURS_PER_DAY, "legado");

  // 3c. Integrantes a 100%
  if (input.activeMemberIds.length > 0) {
    // Squad sem configuração anterior: todos a 100%, como antes (sem corte automático; acima de 100% só é sinalizado)
    const members = inheritSprintCapacity(null, input.activeMemberIds, input.defaultHoursPerDay);
    const materialize: SprintCapacityConfig = { version: 2, source: "padrao", members };
    const { days, manual } = daysOf(undefined);
    return { ...computeCapacity(members, days), source: "padrao", businessDaysManual: manual, members, materialize };
  }

  // 3d. Sem integrantes: teamSize da squad × horas padrão
  return legacyDecision(null, input.defaultHoursPerDay, "time-padrao");
}
