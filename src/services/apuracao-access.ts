/**
 * Acesso "somente Apuração": lista de pessoas (accountId do Jira) gravada em config/apuracao-access.json (S3).
 * Consultada a cada acesso (cache de 60s do config-store, invalidado na gravação), sem depender de novo login.
 * Se o armazenamento estiver fora do ar, ninguém ganha acesso por esta lista (falha fechada).
 */
import { readConfig, updateConfig, type Audited } from "./config-store";
import { hasMember, withMember, withoutMember, type ApuracaoAccessConfig, type ApuracaoMember } from "@/lib/apuracao-access-rules";

const KEY = "config/apuracao-access.json";

export async function listApuracaoMembers(): Promise<ApuracaoMember[]> {
  const { data } = await readConfig<ApuracaoAccessConfig & Audited>(KEY);
  return data?.members ?? [];
}

/** A pessoa está na lista? Erro de leitura = não (falha fechada). */
export async function isApuracaoMember(accountId: string): Promise<boolean> {
  try {
    const { data } = await readConfig<ApuracaoAccessConfig & Audited>(KEY);
    return hasMember(data, accountId);
  } catch (e) {
    console.error("[apuracao-access] leitura da lista falhou:", e);
    return false;
  }
}

export async function addApuracaoMember(person: { accountId: string; name: string; avatarUrl?: string }, actor: string): Promise<ApuracaoMember[]> {
  await updateConfig<ApuracaoAccessConfig>(KEY, (cur) => withMember(cur, person, actor), { actor });
  return listApuracaoMembers();
}

export async function removeApuracaoMember(accountId: string, actor: string): Promise<ApuracaoMember[]> {
  await updateConfig<ApuracaoAccessConfig>(KEY, (cur) => withoutMember(cur, accountId), { actor });
  return listApuracaoMembers();
}
