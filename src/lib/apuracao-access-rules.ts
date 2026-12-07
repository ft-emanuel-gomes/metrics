/**
 * Regras do acesso "somente Apuração" (Central Administrativa → Acesso à Apuração).
 *
 * - A lista é ADITIVA: quem está nela vê a aba Apuração de TODAS as squads ativas, sem as demais abas.
 *   Administradores e quem já tem a squad pelas roles do Jira continuam como estão (acesso completo nelas).
 * - "Somente Apuração" (apuracaoOnly) = pessoa da lista, sem ser administradora e sem nenhuma squad pelas roles.
 */

export interface ApuracaoMember {
  accountId: string;
  name: string;
  avatarUrl?: string;
  addedAt: string;
  addedBy: string;
}

export interface ApuracaoAccessConfig {
  members: ApuracaoMember[];
}

/** O que a pessoa pode ver de uma squad: tudo, só a Apuração ou nada. */
export type SquadAccessLevel = "full" | "apuracao" | "none";

export interface SquadAccessScope {
  isAdmin: boolean;
  /** Squads liberadas pelas roles do Jira (acesso completo) */
  allowedSquads: string[];
  /** Squads em que a pessoa vê só a Apuração (todas as ativas, se ela está na lista) */
  apuracaoSquads: string[];
}

export function squadAccessLevel(scope: SquadAccessScope, slug: string): SquadAccessLevel {
  if (scope.isAdmin || scope.allowedSquads.includes(slug)) return "full";
  if (scope.apuracaoSquads.includes(slug)) return "apuracao";
  return "none";
}

/**
 * A aba Apuração é restrita: só administradores e pessoas da lista "Acesso à Apuração" a veem. Quem tem a squad
 * pelas roles do Jira NÃO vê a Apuração, a menos que também esteja na lista (apuracaoSquads cobre as squads ativas).
 */
export function canViewApuracao(scope: SquadAccessScope, slug: string): boolean {
  return scope.isAdmin || scope.apuracaoSquads.includes(slug);
}

/** Pessoa da lista sem acesso completo a nenhuma squad: entra direto na Apuração da primeira squad. */
export function isApuracaoOnly(scope: SquadAccessScope): boolean {
  return !scope.isAdmin && scope.allowedSquads.length === 0 && scope.apuracaoSquads.length > 0;
}

/** Squads que a pessoa enxerga na navegação (acesso completo ou só Apuração). */
export function canSeeInNav(scope: SquadAccessScope, slug: string): boolean {
  return squadAccessLevel(scope, slug) !== "none";
}

export function hasMember(config: ApuracaoAccessConfig | null | undefined, accountId: string): boolean {
  return !!config?.members?.some((m) => m.accountId === accountId);
}

/** Inclui a pessoa; se já estiver na lista, devolve undefined (nada a gravar). */
export function withMember(
  config: ApuracaoAccessConfig | null,
  person: { accountId: string; name: string; avatarUrl?: string },
  actor: string,
  now: Date = new Date()
): ApuracaoAccessConfig | undefined {
  if (hasMember(config, person.accountId)) return undefined;
  const member: ApuracaoMember = { accountId: person.accountId, name: person.name, avatarUrl: person.avatarUrl, addedAt: now.toISOString(), addedBy: actor };
  return { members: [...(config?.members ?? []), member] };
}

/** Remove a pessoa; se ela não estiver na lista, devolve undefined (nada a gravar). */
export function withoutMember(config: ApuracaoAccessConfig | null, accountId: string): ApuracaoAccessConfig | undefined {
  if (!hasMember(config, accountId)) return undefined;
  return { members: (config?.members ?? []).filter((m) => m.accountId !== accountId) };
}

/** Primeira squad da navega��o (value streams na ordem do cadastro, squads pelo nome); destino de quem s� v� a Apura��o. */
export function firstNavSquad(nav: { squads: { slug: string }[] }[]): string | null {
  return nav[0]?.squads[0]?.slug ?? null;
}
