/**
 * Regras das métricas (Central Administrativa → Regras das métricas), guardadas no S3 em config/metric-rules.json.
 * Cada mudança é uma VERSÃO com data de vigência, com quem alterou e quando. A regra nunca altera o passado: a sprint
 * usa a versão vigente na data de início dela; o WIP Aging (tempo real) usa a vigente hoje. Funções puras em
 * src/metrics/metric-rules.ts.
 */
import { readConfig, updateConfig, type Audited } from "./config-store";
import { brtDate, validateEffectiveFrom } from "@/metrics/hours-schedule";
import {
  DEFAULT_RULES,
  normalizeRuleVersions,
  removeRulesVersion,
  rulesAt,
  scheduleRulesVersion,
  validateRules,
  type MetricRules,
  type RulesVersion,
} from "@/metrics/metric-rules";

const KEY = "config/metric-rules.json";

interface RulesFile {
  versions: RulesVersion[];
}

/**
 * Versões das regras, em ordem. Se o armazenamento falhar, vale o padrão (e o erro vai para o log): o cálculo das
 * métricas não pode cair por causa da leitura das regras.
 */
export async function getMetricRuleVersions(): Promise<RulesVersion[]> {
  try {
    const { data } = await readConfig<RulesFile & Audited>(KEY);
    return normalizeRuleVersions(data);
  } catch (error) {
    console.error("[metric-rules] Falha ao ler as regras; usando o padrão:", error);
    return normalizeRuleVersions(null);
  }
}

/** Regras vigentes numa data (início da sprint; sem data, hoje). */
export async function getMetricRulesAt(date?: string | Date | null): Promise<MetricRules> {
  return rulesAt(await getMetricRuleVersions(), date ?? new Date());
}

/**
 * Agenda novas regras a partir de uma data. A data não pode ser anterior a hoje nem ao início de qualquer sprint
 * vigente (mesma regra das horas por dia): assim o passado e a sprint em andamento não mudam.
 */
export async function scheduleMetricRules(rules: unknown, effectiveFrom: unknown, actor: string, activeSprintStarts: string[]): Promise<RulesVersion[]> {
  const valid = validateRules(rules);
  const from = validateEffectiveFrom(effectiveFrom, brtDate(new Date()), activeSprintStarts);
  const version: RulesVersion = { effectiveFrom: from, rules: valid, createdAt: new Date().toISOString(), createdBy: actor };
  const saved = await updateConfig<RulesFile>(KEY, (cur) => ({ versions: scheduleRulesVersion(normalizeRuleVersions(cur), version) }), { actor });
  return normalizeRuleVersions(saved as RulesFile | null);
}

/** Cancela um agendamento que ainda não entrou em vigor (mesma regra de data mínima). */
export async function cancelScheduledMetricRules(effectiveFrom: unknown, actor: string, activeSprintStarts: string[]): Promise<RulesVersion[]> {
  const from = validateEffectiveFrom(effectiveFrom, brtDate(new Date()), activeSprintStarts);
  const saved = await updateConfig<RulesFile>(KEY, (cur) => ({ versions: removeRulesVersion(normalizeRuleVersions(cur), from) }), { actor });
  return normalizeRuleVersions(saved as RulesFile | null);
}

export { DEFAULT_RULES };
