export type Methodology = "sprint" | "kanban";

export interface SquadConfig {
  code: string;
  project: string;
  name: string;
  slug: string;
  methodology: Methodology;
  boardId: number;
  teamSize: number;
  r2FixVersion: string;
  teamFieldValue: string;
}

/**
 * SEMENTE do cadastro de squads: as 9 squads com os valores de antes do cadastro (Entrega 2).
 * Não é lida em tempo de execução: use getSquad/listSquads (src/services/squad-registry.ts).
 * Também é o fallback quando o S3 está indisponível e não há cache.
 */
export const SQUADS_CONFIG: Record<string, SquadConfig> = {
  custodia: {
    code: "09",
    project: "CT",
    name: "Squad Banking",
    slug: "custodia",
    methodology: "sprint",
    boardId: 702, // Downstream - Banking (scrum)
    teamSize: 6,
    r2FixVersion: "R2 - COMPLIANCE, ONBOARDING E FEE-BASED",
    teamFieldValue: "Squad Banking",
  },
  consolidacao: {
    code: "16",
    project: "CS",
    name: "Squad Consolidação",
    slug: "consolidacao",
    methodology: "sprint",
    boardId: 1356, // Downstream - Consolidação (scrum)
    teamSize: 6,
    r2FixVersion: "R2 - COMPLIANCE, ONBOARDING E FEE-BASED",
    teamFieldValue: "Squad Consolidação",
  },
  lifecycle: {
    code: "15",
    project: "LC",
    name: "Squad LifeCycle",
    slug: "lifecycle",
    methodology: "sprint",
    boardId: 634, // Downstream - Lifecycle (scrum)
    teamSize: 6,
    r2FixVersion: "R2 - COMPLIANCE, ONBOARDING E FEE-BASED",
    teamFieldValue: "Squad LifeCycle",
  },
  inteligencia: {
    code: "17",
    project: "INT",
    name: "Squad Inteligência",
    slug: "inteligencia",
    methodology: "sprint",
    boardId: 1980, // DownStream - Scrum Inteligência (scrum)
    teamSize: 6,
    r2FixVersion: "R2 - COMPLIANCE, ONBOARDING E FEE-BASED",
    teamFieldValue: "Squad Inteligencia",
  },
  riscos: {
    code: "13",
    project: "RI",
    name: "Squad Riscos",
    slug: "riscos",
    methodology: "sprint",
    boardId: 2021, // Downstream Scrum - Riscos (scrum)
    teamSize: 6,
    r2FixVersion: "R2 - COMPLIANCE, ONBOARDING E FEE-BASED",
    teamFieldValue: "Squad Riscos",
  },
  "renda-variavel": {
    code: "12",
    project: "RV",
    name: "Squad Renda Variável",
    slug: "renda-variavel",
    methodology: "sprint",
    boardId: 1218, // Downstream - Renda Variável (scrum)
    teamSize: 6,
    r2FixVersion: "R2 - COMPLIANCE, ONBOARDING E FEE-BASED",
    teamFieldValue: "Squad Renda Variável",
  },
  experiencia: {
    code: "14",
    project: "ED",
    name: "Squad Experiência Digital",
    slug: "experiencia",
    methodology: "sprint",
    boardId: 2064, // Downstream - Experiência Digital (scrum)
    teamSize: 6,
    r2FixVersion: "R2 - COMPLIANCE, ONBOARDING E FEE-BASED",
    teamFieldValue: "Squad Experiência Digital",
  },
  assessoria: {
    code: "07",
    project: "AS",
    name: "Squad Assessoria",
    slug: "assessoria",
    methodology: "sprint",
    boardId: 1976, // Downstream - Scrum Assessoria (scrum)
    teamSize: 6,
    r2FixVersion: "R2 - COMPLIANCE, ONBOARDING E FEE-BASED",
    teamFieldValue: "Squad Assessoria",
  },
  "renda-fixa": {
    code: "11",
    project: "RF",
    name: "Squad Renda Fixa",
    slug: "renda-fixa",
    methodology: "sprint",
    boardId: 2023, // Downstream Scrum Renda Fixa (scrum)
    teamSize: 6,
    r2FixVersion: "R2 - COMPLIANCE, ONBOARDING E FEE-BASED",
    teamFieldValue: "Squad Renda Fixa e Híbridos",
  },
};

/**
 * Value streams iniciais e as squads de cada um (antiga lista VERTICALS do Sidebar), na ordem do menu.
 * Usado só como SEMENTE do cadastro (config/squads.json no S3): em tempo de execução as squads e os
 * value streams vêm de src/services/squad-registry.ts.
 */
export const SEED_VALUE_STREAMS: { id: string; name: string; slugs: string[] }[] = [
  { id: "relacionamento", name: "Relacionamento", slugs: ["assessoria", "inteligencia"] },
  { id: "crescimento", name: "Crescimento", slugs: ["experiencia", "lifecycle"] },
  { id: "oferta", name: "Oferta", slugs: ["renda-fixa", "renda-variavel", "riscos"] },
  { id: "operacao", name: "Operação", slugs: ["custodia", "consolidacao"] },
];
