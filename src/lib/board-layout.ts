/**
 * Motor de layout das telas de gráficos (regra de 17/12/2026). Funções puras (servidor e testes).
 *
 * Cada gráfico é um item independente com largura "half" (metade da tela) ou "full" (linha toda). O motor arruma os
 * itens na ordem em que chegam, sem deixar buraco, qualquer que seja a quantidade:
 * - dois "half" seguidos formam uma linha com duas colunas (cada um com a altura da linha toda);
 * - um "half" que ficaria sozinho (o último, ou o que fica antes de um "full") passa a ocupar a linha inteira;
 * - "full" sempre ocupa a linha inteira;
 * - item sem conteúdo (null) ou oculto não existe: os de baixo sobem e a tela se reorganiza.
 * Assim adicionar ou remover um gráfico nunca deixa uma coluna vazia nem um espaço gigante, como acontecia quando as
 * colunas eram montadas à mão (uma coluna com 3 cards empilhados ao lado de outra com 1).
 */

export type WidgetSpan = "half" | "full";

export interface BoardWidget<T = unknown> {
  id: string;
  span: WidgetSpan;
  /** Conteúdo do gráfico; null/undefined/false = sem conteúdo (o item é descartado) */
  node: T | null | undefined | false;
}

export interface BoardRow<T = unknown> {
  /** "pair" = duas colunas; "single" = linha inteira */
  kind: "pair" | "single";
  items: { id: string; node: T }[];
}

/** Monta as linhas da tela a partir dos gráficos, na ordem dada. */
export function planBoardRows<T>(widgets: BoardWidget<T>[]): BoardRow<T>[] {
  const rows: BoardRow<T>[] = [];
  let pending: { id: string; node: T } | null = null;

  const flushPending = () => {
    // Um "half" sem par ocupa a linha toda
    if (pending) rows.push({ kind: "single", items: [pending] });
    pending = null;
  };

  for (const w of widgets) {
    if (w.node === null || w.node === undefined || w.node === false) continue;
    const item = { id: w.id, node: w.node as T };
    if (w.span === "full") {
      flushPending();
      rows.push({ kind: "single", items: [item] });
    } else if (pending) {
      rows.push({ kind: "pair", items: [pending, item] });
      pending = null;
    } else {
      pending = item;
    }
  }
  flushPending();
  return rows;
}

/** Ids dos gráficos na ordem em que aparecem, já sem os ocultos e os sem conteúdo (útil para conferir a tela). */
export function visibleWidgetIds<T>(widgets: BoardWidget<T>[], hidden: ReadonlySet<string> = new Set()): string[] {
  return widgets.filter((w) => !hidden.has(w.id) && w.node !== null && w.node !== undefined && w.node !== false).map((w) => w.id);
}
