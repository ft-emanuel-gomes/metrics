/** "Atualizado às 14:32" (horário de Brasília); sem data, "Tempo real". Usado no servidor e na tela. */
export function updatedLabel(iso?: string | null): string {
  if (!iso) return "Tempo real";
  const d = new Date(new Date(iso).getTime() - 3 * 3_600_000);
  return `Atualizado às ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}
