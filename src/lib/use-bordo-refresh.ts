"use client";
/**
 * Atualização do Computador de Bordo na tela: o botão "Update" (BordoUpdateBar) dispara o evento "bordo-refreshed"
 * e cada gráfico da squad aberta recarrega (o servidor já tem o dado novo em cache).
 */
import { useEffect, useState } from "react";

export const BORDO_REFRESHED_EVENT = "bordo-refreshed";

/** Contador que muda a cada "Update" da squad: use nas dependências do carregamento do componente. */
export function useBordoVersion(squadSlug: string): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const on = (e: Event) => {
      const slug = (e as CustomEvent<{ squad?: string }>).detail?.squad;
      if (!slug || slug === squadSlug) setVersion((v) => v + 1);
    };
    window.addEventListener(BORDO_REFRESHED_EVENT, on);
    return () => window.removeEventListener(BORDO_REFRESHED_EVENT, on);
  }, [squadSlug]);
  return version;
}

export { updatedLabel } from "./updated-label";
