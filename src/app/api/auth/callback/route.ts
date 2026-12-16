import { NextRequest, NextResponse } from "next/server";
import { publicUrl } from "@/lib/public-url";
import { validateUserByAccountId, generateToken } from "@/services/auth-service";
import { isApuracaoMember } from "@/services/apuracao-access";
import { createDeviceSession, deleteDeviceSession } from "@/services/auth-tokens";
import { DEVICE_COOKIE, setDeviceCookie, setSessionCookie } from "@/lib/auth-cookies";
import { recordAccess } from "@/services/access-log";
import { levelOf } from "@/lib/access-log-rules";

export const dynamic = "force-dynamic";

/**
 * GET /api/auth/callback
 * Callback do OAuth Atlassian. Recebe authorization_code, troca por access_token,
 * busca dados do usuário, valida permissões e cria sessão.
 */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const error = request.nextUrl.searchParams.get("error");
  const state = request.nextUrl.searchParams.get("state");

  if (error) {
    // Usuário cancelou ou erro no OAuth
    return NextResponse.redirect(publicUrl("/login?error=oauth_denied", request));
  }

  if (!code) {
    return NextResponse.redirect(publicUrl("/login?error=no_code", request));
  }

  // Validação anti-CSRF: o state do callback deve bater com o cookie gravado no /authorize
  const expectedState = request.cookies.get("oauth-state")?.value;
  if (!expectedState || !state || state !== expectedState) {
    return NextResponse.redirect(publicUrl("/login?error=state_mismatch", request));
  }

  const clientId = process.env.ATLASSIAN_CLIENT_ID;
  const clientSecret = process.env.ATLASSIAN_CLIENT_SECRET;
  const redirectUri = process.env.ATLASSIAN_REDIRECT_URI || "http://localhost:3000/api/auth/callback";

  if (!clientId || !clientSecret) {
    return NextResponse.redirect(publicUrl("/login?error=config", request));
  }

  try {
    // 1. Trocar authorization_code por access_token
    const tokenResponse = await fetch("https://auth.atlassian.com/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
    });

    if (!tokenResponse.ok) {
      console.error("[OAuth] Token exchange failed:", await tokenResponse.text());
      return NextResponse.redirect(publicUrl("/login?error=token_exchange", request));
    }

    const tokenData = await tokenResponse.json();
    const accessToken = tokenData.access_token;

    // 2. Buscar dados do usuário autenticado
    const meResponse = await fetch("https://api.atlassian.com/me", {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    });

    if (!meResponse.ok) {
      return NextResponse.redirect(publicUrl("/login?error=user_fetch", request));
    }

    const meData = (await meResponse.json()) as { account_id?: string; email?: string; name?: string };
    const accountId = meData.account_id;
    const email = meData.email ?? "";
    const name = meData.name ?? "";

    if (!accountId) {
      return NextResponse.redirect(publicUrl("/login?error=user_fetch", request));
    }

    // 3. Validar permissões do usuário no Jira pela identidade da Atlassian (account_id), nunca pelo e-mail
    const user = await validateUserByAccountId(accountId, email);

    if (!user) {
      await recordAccess({ type: "login_negado", method: "atlassian", reason: "no_permissions", accountId, name, email });
      return NextResponse.redirect(publicUrl("/login?error=no_permissions", request));
    }

    // Sem squad pelas roles: só entra quem está na lista "Acesso à Apuração"
    if (user.allowedSquads.length === 0 && !user.isAdmin && !(await isApuracaoMember(user.accountId))) {
      await recordAccess({ type: "login_negado", method: "atlassian", reason: "no_squads", accountId, name: user.displayName || name, email: user.email || email });
      return NextResponse.redirect(publicUrl("/login?error=no_squads", request));
    }

    // Logs de acesso (Central Administrativa): só nome, e-mail e accountId
    await recordAccess({
      type: "login",
      method: "atlassian",
      accountId: user.accountId,
      name: user.displayName || name,
      email: user.email || email,
      level: levelOf(user),
      squads: user.allowedSquads.length,
    });

    // 4. Gerar JWT interno e criar sessão
    const response = NextResponse.redirect(publicUrl("/", request));
    setSessionCookie(response, generateToken(user));

    // 5. "Lembrar de mim": refresh_token ligado a ESTE aparelho (cookie device-token), não ao usuário.
    //    O registro anterior deste aparelho (outra conta ou login antigo) é descartado.
    const previousDevice = request.cookies.get(DEVICE_COOKIE)?.value;
    await deleteDeviceSession(previousDevice).catch(() => {});
    if (tokenData.refresh_token) {
      try {
        setDeviceCookie(response, await createDeviceSession(user.accountId, email, tokenData.refresh_token));
      } catch (e) {
        // Sem S3: o login vale, mas sem "lembrar de mim" (próximo login passa pela Atlassian)
        console.error("[OAuth] Falha ao gravar o aparelho:", e);
      }
    }

    // state já consumido — remover o cookie
    response.cookies.set("oauth-state", "", { maxAge: 0, path: "/" });

    return response;
  } catch (error) {
    console.error("[OAuth] Callback error:", error);
    return NextResponse.redirect(publicUrl("/login?error=internal", request));
  }
}
