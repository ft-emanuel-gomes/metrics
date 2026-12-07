/**
 * Retomar a sessão a partir do APARELHO ("lembrar de mim"), sem novo login na Atlassian.
 * Usado pelo /api/auth/login (botão Entrar) e pelo /api/auth/refresh (JWT vencido).
 *
 * A identidade vem SÓ do registro do aparelho (cookie device-token → S3) e é conferida na Atlassian:
 * o refresh token precisa ser aceito e o /me precisa devolver o mesmo account_id. E-mail digitado e
 * conteúdo de JWT (mesmo vencido) nunca identificam a pessoa.
 */
import { validateUserByAccountId, type AuthUser } from "./auth-service";
import { isApuracaoMember } from "./apuracao-access";
import {
  deleteDeviceSession,
  fetchAtlassianAccountId,
  loadDeviceSession,
  refreshAtlassianToken,
  saveDeviceSession,
} from "./auth-tokens";

export type ResumeResult =
  | { ok: true; user: AuthUser }
  /** NO_DEVICE / EXPIRED: precisa do login na Atlassian (OAuth). */
  | { ok: false; reason: "NO_DEVICE" | "EXPIRED" | "USER_NOT_FOUND" | "NO_PERMISSIONS" };

export async function resumeDeviceSession(deviceToken: string | undefined): Promise<ResumeResult> {
  const device = await loadDeviceSession(deviceToken).catch(() => null);
  if (!device) return { ok: false, reason: "NO_DEVICE" };

  const tokens = await refreshAtlassianToken(device.refreshToken);
  if (!tokens) {
    // Refresh token expirado ou revogado na Atlassian: o aparelho não vale mais
    await deleteDeviceSession(deviceToken).catch(() => {});
    return { ok: false, reason: "EXPIRED" };
  }

  // A Atlassian rotaciona o refresh token: guardar o novo ANTES de qualquer outra checagem
  if (tokens.refreshToken !== device.refreshToken) {
    await saveDeviceSession(deviceToken!, { ...device, refreshToken: tokens.refreshToken, savedAt: new Date().toISOString() }).catch(() => {});
  }

  const accountId = await fetchAtlassianAccountId(tokens.accessToken);
  if (!accountId) return { ok: false, reason: "EXPIRED" };
  if (accountId !== device.accountId) {
    await deleteDeviceSession(deviceToken).catch(() => {});
    return { ok: false, reason: "EXPIRED" };
  }

  const user = await validateUserByAccountId(accountId, device.email);
  if (!user) return { ok: false, reason: "USER_NOT_FOUND" };
  if (user.allowedSquads.length === 0 && !user.isAdmin && !(await isApuracaoMember(user.accountId))) return { ok: false, reason: "NO_PERMISSIONS" };
  return { ok: true, user };
}
