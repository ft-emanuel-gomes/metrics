/**
 * Configuração das telas (templates Scrum e Kanban e ajustes por squad), guardada no S3 em config/views.json.
 * Regras puras em src/lib/view-config.ts. Gravação com controle de gravação simultânea e autor (config-store).
 */
import { readConfig, updateConfig, type Audited } from "./config-store";
import {
  DEFAULT_TEMPLATES,
  diffView,
  fillConfig,
  mergeView,
  templateKeyOf,
  templateOf,
  validateViewConfig,
  type TemplateKey,
  type ViewConfig,
  type ViewOverride,
} from "@/lib/view-config";

const KEY = "config/views.json";

export interface ViewsFile {
  /** Templates editados (o que não foi editado segue o padrão de fábrica) */
  templates?: Partial<Record<TemplateKey, ViewConfig>>;
  /** Diferenças de cada squad em relação ao template, pelo slug */
  squads?: Record<string, ViewOverride>;
}

/**
 * Lê o arquivo. Se o armazenamento falhar, vale o padrão de fábrica (e o erro vai para o log): a tela da squad não
 * pode cair por causa da configuração.
 */
export async function getViewsFile(): Promise<ViewsFile & Partial<Audited>> {
  try {
    const { data } = await readConfig<ViewsFile & Audited>(KEY);
    return data ?? {};
  } catch (error) {
    console.error("[view-config] Falha ao ler a configuração das telas; usando o padrão:", error);
    return {};
  }
}

/** Template efetivo de um modelo (editado + padrão) */
export function templateFromFile(file: ViewsFile, key: TemplateKey): ViewConfig {
  return templateOf(file.templates, key);
}

/** Configuração efetiva de uma squad: template do modelo dela + diferenças da squad */
export async function resolveViewConfig(squad: { slug: string; methodology: string }): Promise<ViewConfig> {
  const file = await getViewsFile();
  return mergeView(templateFromFile(file, templateKeyOf(squad.methodology)), file.squads?.[squad.slug]);
}

/** Grava o template de um modelo (a configuração completa, já validada). */
export async function saveTemplate(key: TemplateKey, config: unknown, actor: string): Promise<void> {
  const valid = validateViewConfig(config);
  await updateConfig<ViewsFile>(KEY, (cur) => ({ ...(cur ?? {}), templates: { ...(cur?.templates ?? {}), [key]: valid } }), { actor });
}

/**
 * Grava a configuração de uma squad: só as diferenças em relação ao template do modelo dela. Igual ao template =
 * volta a seguir o template (a squad some do arquivo). `config` null restaura o template.
 */
export async function saveSquadView(squad: { slug: string; methodology: string }, config: unknown | null, actor: string): Promise<void> {
  const valid = config === null ? null : validateViewConfig(config);
  await updateConfig<ViewsFile>(
    KEY,
    (cur) => {
      const file = cur ?? {};
      const squads = { ...(file.squads ?? {}) };
      const override = valid ? diffView(templateFromFile(file, templateKeyOf(squad.methodology)), valid) : null;
      if (override) squads[squad.slug] = override;
      else delete squads[squad.slug];
      return { ...file, squads };
    },
    { actor }
  );
}

export { DEFAULT_TEMPLATES, fillConfig };
