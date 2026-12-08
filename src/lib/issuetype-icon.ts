import type { IssueTypeRef } from "@/metrics/sprint-executive";

/**
 * Tipo de issue com o ícone servido pelo app (/api/issuetype-icon/<id>): os ícones personalizados do Jira
 * (ex.: Task, Sub-task) exigem login no Jira e não abririam direto no navegador.
 * Ícone fora do padrão "…/issuetype/avatar/<id>": fica só o nome.
 */
export function toIssueTypeRef(issuetype: { name: string; iconUrl?: string } | undefined): IssueTypeRef | undefined {
  if (!issuetype?.name) return undefined;
  const id = issuetype.iconUrl?.match(/\/issuetype\/avatar\/(\d+)/)?.[1];
  return { name: issuetype.name, ...(id ? { iconUrl: `/api/issuetype-icon/${id}` } : {}) };
}
