import { redirect } from "next/navigation";
import { listNav, listSquads } from "@/services/squad-registry";
import { canSeeInNav, firstNavSquad } from "@/lib/apuracao-access-rules";
import type { SquadConfig } from "@/config/squads";

/** Só os campos da squad (sem auditoria do cadastro) para o componente do navegador. */
const toSquadConfig = ({ code, project, name, slug, methodology, boardId, teamSize, r2FixVersion, teamFieldValue }: SquadConfig): SquadConfig => ({
  code, project, name, slug, methodology, boardId, teamSize, r2FixVersion, teamFieldValue,
});
import ThemedLogo from "@/components/ui/ThemedLogo";
import SquadHealthIndicator from "@/components/home/SquadHealthIndicator";
import AdminMenu from "@/components/home/AdminMenu";
import SyncButton from "@/components/home/SyncButton";
import LogoutButton from "@/components/home/LogoutButton";
import MetasOverlay from "@/components/home/MetasOverlay";
import ThemeToggle from "@/components/ui/ThemeToggle";
import { getAuthSession } from "@/services/auth-session";

export default async function HomePage() {
  const session = await getAuthSession();
  if (!session) redirect("/login");
  // Quem só tem acesso à Apuração vai direto para a Apuração da primeira squad da navegação
  if (session.apuracaoOnly) {
    const first = firstNavSquad(await listNav((slug) => canSeeInNav(session, slug)));
    if (first) redirect(`/dashboard/${encodeURIComponent(first)}?view=apuracao`);
  }

  // Squads ativas do cadastro (Central Administrativa), na ordem do cadastro
  const allSquads = await listSquads();

  // Filtrar squads por permissão do usuário (admin vê tudo); permissões recalculadas a cada acesso
  const squads = session.isAdmin
    ? allSquads
    : allSquads.filter((s) => session.allowedSquads.includes(s.slug));

  // Squads da Central Administrativa (modal do menu Administrador)
  const adminSquads = allSquads
    .map((s) => ({ slug: s.slug, name: s.name.replace("Squad ", ""), methodology: s.methodology }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  return (
    <main className="min-h-screen px-6 py-6 flex flex-col">
      <div className="mx-auto flex-1 w-full">
        {/* Header — Logotipo + AI Agilista + Update */}
        <div className="mb-6 flex items-center justify-between">
          <div>
            <ThemedLogo
              src="/images/logo-montebravo.svg"
              alt="Monte Bravo"
              width={200}
              height={44}
              className="h-11 w-auto"
            />
            <p className="mt-1.5 text-xs" style={{ color: "var(--text-muted)" }}>
              Selecione uma squad para visualizar o painel de performance.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {session.isAdmin && <AdminMenu squads={adminSquads} />}
            <SyncButton />
            <ThemeToggle />
          </div>
        </div>

        {/* Grid de Squads — full width */}
        {squads.length === 0 ? (
          // Sessão válida, mas sem acesso a nenhuma squad (perdeu a role no Jira ou a squad foi desativada)
          <div className="ds-card mx-auto mt-10 max-w-md p-6 text-center">
            <p className="text-sm font-semibold" style={{ color: "var(--ds-color-content-title)" }}>Nenhuma squad disponível</p>
            <p className="mt-1.5 text-xs" style={{ color: "var(--text-muted)" }}>
              Seu usuário não tem acesso a nenhuma squad ativa. O acesso segue as roles dos projetos no Jira; peça a liberação ao responsável pelo projeto.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {squads.map((squad) => (
              <SquadHealthIndicator key={squad.slug} squad={toSquadConfig(squad)} />
            ))}
          </div>
        )}
      </div>

      {/* Footer — FAQ e Sair à direita */}
      <footer className="mt-6 flex items-center justify-end gap-2 pt-4" style={{ borderTop: "1px solid var(--border-primary)" }}>
        <MetasOverlay />
        <LogoutButton />
      </footer>
    </main>
  );
}
