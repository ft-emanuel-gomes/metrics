import { NextRequest } from "next/server";
import { actorOf, requireAdmin } from "@/services/auth-session";
import { cancelScheduledMetricRules, getMetricRuleVersions, scheduleMetricRules } from "@/services/metric-rules";
import { activeSprintStarts } from "@/services/active-sprints";
import { listSquads } from "@/services/squad-registry";
import { invalidateBordo } from "@/services/bordo-cache";
import { brtDate, HoursScheduleError, minEffectiveFrom } from "@/metrics/hours-schedule";
import { DEFAULT_RULES, MetricRulesError, RULE_OPTIONS, rulesAt, WORKFLOW } from "@/metrics/metric-rules";
import { badRequest, errorResponse, json } from "@/services/admin-api";

export const dynamic = "force-dynamic";

async function payload() {
  const [versions, starts] = await Promise.all([getMetricRuleVersions(), activeSprintStarts()]);
  const today = brtDate(new Date());
  return {
    versions,
    /** Regras em vigor hoje */
    current: rulesAt(versions, today),
    defaults: DEFAULT_RULES,
    today,
    minEffectiveFrom: minEffectiveFrom(today, starts),
    options: RULE_OPTIONS,
    workflow: WORKFLOW.filter((s) => s.selectable).map((s) => ({ name: s.name, phase: s.phase })),
  };
}

/** GET /api/admin/metric-rules — regras em vigor, histórico de versões, opções e a menor data aceita. */
export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  try {
    return json(await payload());
  } catch (error) {
    return errorResponse(error);
  }
}

/** O Computador de Bordo guarda o WIP Aging em cache: refaz com as regras novas na próxima leitura de cada squad. */
async function invalidateAllBordo(): Promise<void> {
  for (const s of await listSquads()) invalidateBordo(s.slug);
}

/**
 * PUT /api/admin/metric-rules { rules, effectiveFrom: "AAAA-MM-DD" } — agenda as regras a partir da data. A regra NUNCA
 * altera o passado: a sprint usa a vigente na data de início dela, e a data não pode ser anterior à sprint vigente.
 */
export async function PUT(request: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null);
  if (!body || !body.rules) return badRequest("Informe as regras (rules) e a vigência (effectiveFrom).");
  try {
    await scheduleMetricRules(body.rules, body.effectiveFrom, actorOf(auth.session), await activeSprintStarts());
    await invalidateAllBordo();
    return json(await payload());
  } catch (error) {
    if (error instanceof MetricRulesError || error instanceof HoursScheduleError) return badRequest(error.message);
    return errorResponse(error);
  }
}

/** DELETE /api/admin/metric-rules?effectiveFrom=AAAA-MM-DD — cancela um agendamento que ainda não entrou em vigor. */
export async function DELETE(request: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  try {
    await cancelScheduledMetricRules(request.nextUrl.searchParams.get("effectiveFrom"), actorOf(auth.session), await activeSprintStarts());
    await invalidateAllBordo();
    return json(await payload());
  } catch (error) {
    if (error instanceof MetricRulesError || error instanceof HoursScheduleError) return badRequest(error.message);
    return errorResponse(error);
  }
}
