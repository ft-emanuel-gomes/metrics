/**
 * Ganchos de início do servidor (Next.js). Liga o agendador do Computador de Bordo (atualização a cada 10 min)
 * só no runtime Node (não no Edge/middleware).
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startBordoScheduler } = await import("./services/bordo-scheduler");
  startBordoScheduler();
}
