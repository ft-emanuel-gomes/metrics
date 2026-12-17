import { NextRequest } from "next/server";
import { actorOf, requireAdmin } from "@/services/auth-session";
import { getViewsFile, saveSquadView, saveTemplate, templateFromFile } from "@/services/view-config";
import { listSquads } from "@/services/squad-registry";
import { DEFAULT_TEMPLATES, TEMPLATE_LABEL, ViewConfigError, mergeView, templateKeyOf, type TemplateKey } from "@/lib/view-config";
import { BOARD_IDS, BOARD_LABEL, DEFAULT_BOARDS, KPI_WIDGET, SPRINT_ONLY_WIDGETS, TAB_BOARDS, TAB_IDS, TAB_LABEL, WIDGET_TITLES } from "@/config/widgets";

/** Big Number que acompanha o gráfico (só nas telas que têm Big Numbers: Visão Geral e Design) */
const kpiOf = (board: string, widgetId: string): string | null =>
  board === "visao-geral" || board === "design" ? Object.entries(KPI_WIDGET).find(([, w]) => w === widgetId)?.[0] ?? null : null;
import { badRequest, errorResponse, json } from "@/services/admin-api";

export const dynamic = "force-dynamic";

async function payload() {
  const [file, squads] = await Promise.all([getViewsFile(), listSquads()]);
  const templates = { sprint: templateFromFile(file, "sprint"), kanban: templateFromFile(file, "kanban") };
  return {
    templates,
    defaults: DEFAULT_TEMPLATES,
    templateLabels: TEMPLATE_LABEL,
    squads: squads
      .map((s) => ({
        slug: s.slug,
        name: s.name,
        methodology: s.methodology,
        template: templateKeyOf(s.methodology),
        /** Configuração efetiva (template + diferenças da squad) e se a squad tem ajustes próprios */
        config: mergeView(templates[templateKeyOf(s.methodology)], file.squads?.[s.slug]),
        customized: !!file.squads?.[s.slug],
      })),
    catalog: {
      tabs: TAB_IDS.map((id) => ({ id, label: TAB_LABEL[id], boards: TAB_BOARDS[id] })),
      boards: BOARD_IDS.map((id) => ({
        id,
        label: BOARD_LABEL[id],
        widgets: DEFAULT_BOARDS[id].map((s) => ({ id: s.id, title: WIDGET_TITLES[s.id] ?? s.id, span: s.span, sprintOnly: SPRINT_ONLY_WIDGETS.has(s.id), kpi: kpiOf(id, s.id) })),
      })),
    },
  };
}

/** GET /api/admin/views — templates Scrum e Kanban, configuração de cada squad e o catálogo de abas e gráficos. */
export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  try {
    return json(await payload());
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * PUT { scope: "template", template: "sprint" | "kanban", config } — edita o template de um modelo.
 * PUT { scope: "squad", slug, config } — ajusta uma squad (guarda só o que difere do template).
 * PUT { scope: "squad", slug, reset: true } — a squad volta a seguir o template.
 */
export async function PUT(request: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null);
  if (!body || (body.scope !== "template" && body.scope !== "squad")) return badRequest("Informe o escopo (template ou squad).");
  try {
    const actor = actorOf(auth.session);
    if (body.scope === "template") {
      if (body.template !== "sprint" && body.template !== "kanban") return badRequest("Informe o template (sprint ou kanban).");
      await saveTemplate(body.template as TemplateKey, body.config, actor);
    } else {
      const squad = (await listSquads()).find((s) => s.slug === body.slug);
      if (!squad) return badRequest("Squad não encontrada.");
      if (!body.reset && !body.config) return badRequest("Informe a configuração (config) ou reset.");
      await saveSquadView(squad, body.reset ? null : body.config, actor);
    }
    return json(await payload());
  } catch (error) {
    if (error instanceof ViewConfigError) return badRequest(error.message);
    return errorResponse(error);
  }
}
