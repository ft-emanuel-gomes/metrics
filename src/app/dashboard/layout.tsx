import Sidebar from "@/components/layout/Sidebar";
import { getAuthSession } from "@/services/auth-session";
import { listNav } from "@/services/squad-registry";
import { redirect } from "next/navigation";
import { canSeeInNav } from "@/lib/apuracao-access-rules";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getAuthSession();
  if (!session) redirect("/login");

  // Menu por value stream a partir do cadastro de squads (admin vê todas as ativas; os demais, as permitidas)
  const nav = await listNav((slug) => canSeeInNav(session, slug));

  return (
    <div className="flex min-h-screen">
      <Sidebar nav={nav} />
      <div className="print-full ml-48 flex-1 min-w-0">{children}</div>
    </div>
  );
}
