import type { ReactNode } from "react";
import { planBoardRows } from "@/lib/board-layout";
import { DEFAULT_BOARDS, type BoardId } from "@/config/widgets";
import EmptyWidget from "./EmptyWidget";

interface WidgetBoardProps {
  /** Tela (define a ordem padrão e a largura de cada gráfico) */
  board: BoardId;
  /** Conteúdo de cada gráfico, pelo id. Gráfico sem conteúdo (undefined/null) não ocupa espaço. */
  nodes: Record<string, ReactNode>;
  /** Ids de gráficos ocultos (some da tela e os de baixo sobem) */
  hidden?: ReadonlySet<string>;
}

/**
 * Arruma os gráficos de uma tela sem buracos (regras em src/lib/board-layout.ts): dois "half" seguidos viram uma linha
 * de duas colunas, com os dois cards na altura da linha; o "half" que ficaria sozinho ocupa a linha inteira; "full"
 * ocupa a linha inteira. Abaixo de lg, tudo em uma coluna.
 */
export default function WidgetBoard({ board, nodes, hidden }: WidgetBoardProps) {
  const rows = planBoardRows(
    DEFAULT_BOARDS[board].map((slot) => ({
      id: slot.id,
      span: slot.span,
      node: hidden?.has(slot.id) ? null : (nodes[slot.id] as ReactNode),
    }))
  );
  // Nenhum gráfico ligado (ou nenhum com conteúdo): avisa em vez de deixar a tela em branco
  if (rows.length === 0) return <EmptyWidget message="Nenhum gráfico ligado para esta tela. Ligue os gráficos em Central Administrativa → Telas e gráficos." />;

  // O card de cada gráfico cresce até a altura da linha (grow no primeiro elemento), sem esticar o conteúdo dele
  const cell = "flex min-w-0 flex-col [&>*]:grow";
  return (
    <div className="flex flex-col gap-4" data-board={board}>
      {rows.map((row) =>
        row.kind === "pair" ? (
          <div key={row.items.map((i) => i.id).join("+")} className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {row.items.map((i) => (
              <div key={i.id} data-widget={i.id} className={cell}>
                {i.node}
              </div>
            ))}
          </div>
        ) : (
          <div key={row.items[0].id} data-widget={row.items[0].id} className={cell}>
            {row.items[0].node}
          </div>
        )
      )}
    </div>
  );
}
