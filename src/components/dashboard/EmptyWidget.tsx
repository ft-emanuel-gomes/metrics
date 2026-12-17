/**
 * Aviso no lugar de um gráfico que está ligado mas não tem o que mostrar (ex.: Burndown em squad Kanban). A tela nunca
 * fica quebrada nem com buraco: o gráfico ligado aparece, com a explicação. Regra de 17/12/2026.
 */
export default function EmptyWidget({ title, message }: { title?: string; message: string }) {
  return (
    <div className="theme-section flex flex-col justify-center py-6">
      {title && <h3 className="mb-1 text-[11px] font-bold uppercase tracking-wide t-secondary">{title}</h3>}
      <p className="text-[11px] t-muted">{message}</p>
    </div>
  );
}
