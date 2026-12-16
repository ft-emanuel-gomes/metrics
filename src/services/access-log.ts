/**
 * Logs de acesso (login, login negado, logout) no S3: um arquivo por mês em logs/access/AAAA-MM.json.
 * Regras em src/lib/access-log-rules.ts. Gravação NUNCA derruba o login/logout: falha só vai para o log do servidor.
 */
import { deleteConfig, readConfig, updateConfig } from "./config-store";
import { expiredMonths, monthKey, pruneEvents, retentionMonths, type AccessEvent } from "@/lib/access-log-rules";

interface AccessLogFile {
  events: AccessEvent[];
}

const keyOf = (month: string) => `logs/access/${month}.json`;
const ACTOR = "sistema";

/** Grava um evento de acesso (e apaga os meses que já passaram da retenção). Não lança erro. */
export async function recordAccess(event: Omit<AccessEvent, "at"> & { at?: string }): Promise<void> {
  const e: AccessEvent = { ...event, at: event.at ?? new Date().toISOString() };
  try {
    await updateConfig<AccessLogFile>(
      keyOf(monthKey(e.at)),
      (cur) => ({ events: pruneEvents([...(cur?.events ?? []), e]) }),
      { actor: ACTOR }
    );
  } catch (err) {
    console.error("[access-log] Falha ao gravar o acesso:", err);
    return;
  }
  // Retenção: meses antigos inteiros são apagados (arquivo inexistente não é erro)
  for (const m of expiredMonths()) await deleteConfig(keyOf(m)).catch(() => {});
}

/** Acessos dos últimos 90 dias, do mais recente para o mais antigo */
export async function listAccessEvents(now: Date = new Date()): Promise<AccessEvent[]> {
  const files = await Promise.all(
    retentionMonths(now).map((m) => readConfig<AccessLogFile>(keyOf(m), { fresh: true }).then((r) => r.data?.events ?? []))
  );
  return pruneEvents(files.flat(), now).sort((a, b) => b.at.localeCompare(a.at));
}
