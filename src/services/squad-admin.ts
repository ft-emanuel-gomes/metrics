/**
 * Cadastro de squad na Central Administrativa: consultas e validações no Jira (Requisitos 8.2 e 8.3).
 * - Projeto precisa existir (senão não salva).
 * - Board precisa ser do projeto; sem nenhum board, não salva; com mais de um, o administrador escolhe.
 * - "Monte Bravo Teams" sem itens só gera aviso (permite salvar).
 */

import type { Methodology } from "@/config/squads";
import { RegistryValidationError, parseJiraProjectName, type SquadInput } from "@/lib/squad-registry-rules";
import { fetchJiraProject, listBoardsByProject, teamFieldHasItems, type JiraBoardOption } from "./jira-boards";

export interface JiraLookup {
  project: { key: string; name: string } | null;
  boards: JiraBoardOption[];
  /** Board sugerido pela metodologia (scrum para Sprint, kanban para Kanban); null se não houver board */
  suggestedBoardId: number | null;
  /** null = não informado ou não foi possível conferir */
  teamFieldHasItems: boolean | null;
  /** Código e nome da squad lidos do nome do projeto no Jira ("12 |Squad Renda Variável") */
  suggested: { code?: string; name?: string };
}

const preferredType = (m: Methodology) => (m === "kanban" ? "kanban" : "scrum");

/** Busca o projeto e os boards dele (e confere o "Monte Bravo Teams", se informado) para o formulário. */
export async function lookupJira(projectKey: string, methodology: Methodology, teamFieldValue?: string): Promise<JiraLookup> {
  const key = projectKey.trim().toUpperCase();
  const [project, teamField] = await Promise.all([
    fetchJiraProject(key),
    teamFieldValue?.trim() ? teamFieldHasItems(teamFieldValue.trim()) : Promise.resolve(null),
  ]);
  const boards = project ? await listBoardsByProject(key).catch(() => []) : [];
  const suggested = boards.find((b) => b.type === preferredType(methodology)) ?? boards[0];
  return {
    project,
    boards,
    suggestedBoardId: suggested?.id ?? null,
    teamFieldHasItems: teamField,
    suggested: project ? parseJiraProjectName(project.name) : {},
  };
}

/** Confere no Jira antes de gravar. Lança RegistryValidationError quando não pode salvar; devolve os avisos. */
export async function verifySquadInJira(input: SquadInput): Promise<{ warnings: string[] }> {
  const lookup = await lookupJira(input.project, input.methodology, input.teamFieldValue);
  if (!lookup.project) throw new RegistryValidationError(`O projeto ${input.project} não foi encontrado no Jira.`);
  if (lookup.boards.length === 0) throw new RegistryValidationError(`O projeto ${input.project} não tem nenhum board no Jira.`);
  const board = lookup.boards.find((b) => b.id === input.boardId);
  if (!board) throw new RegistryValidationError(`O board ${input.boardId} não é do projeto ${input.project}. Escolha um dos boards do projeto.`);

  const warnings: string[] = [];
  if (lookup.teamFieldHasItems === false) {
    warnings.push(`O "Monte Bravo Teams" = "${input.teamFieldValue}" não retornou nenhum item no Jira. A squad foi salva, mas o Progresso da Release vai ficar vazio até haver itens com esse valor.`);
  } else if (lookup.teamFieldHasItems === null) {
    warnings.push('Não foi possível conferir o "Monte Bravo Teams" no Jira agora.');
  }
  if (input.methodology === "sprint" && board.type !== "scrum") warnings.push(`O board escolhido é do tipo ${board.type}; squads Sprint costumam usar um board scrum.`);
  if (input.methodology === "kanban" && board.type !== "kanban") warnings.push(`O board escolhido é do tipo ${board.type}; squads Kanban costumam usar um board kanban.`);
  return { warnings };
}
