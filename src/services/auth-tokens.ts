/**
 * OAuth Token Storage — refresh tokens da Atlassian no S3, por APARELHO (não por usuário).
 *
 * O refresh token fica ligado ao aparelho que fez o login na Atlassian: o callback gera um
 * identificador aleatório (cookie httpOnly `device-token`) e grava o refresh token em
 * auth/devices/{sha256(identificador)}.json. Só quem tem o cookie retoma a sessão sem novo login;
 * saber o e-mail ou o accountId de alguém não basta. O identificador em si não vai para o S3 (só o hash).
 */

import { createHash, randomBytes } from "crypto";
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";

export interface DeviceSession {
  accountId: string;
  email: string;
  refreshToken: string;
  savedAt: string;
}

function createS3Client(): S3Client {
  const config: ConstructorParameters<typeof S3Client>[0] = {
    region: process.env.S3_REGION || "us-east-1",
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY || "minioadmin",
      secretAccessKey: process.env.S3_SECRET_KEY || "minioadmin",
    },
  };
  if (process.env.S3_ENDPOINT) {
    config.endpoint = process.env.S3_ENDPOINT;
    config.forcePathStyle = true;
  }
  return new S3Client(config);
}

let client: S3Client | null = null;
function getClient(): S3Client {
  if (!client) client = createS3Client();
  return client;
}
function getBucket(): string {
  return process.env.S3_BUCKET || "metrics-data";
}

/** Formato do identificador: 32 bytes aleatórios em base64url (43 caracteres). */
const DEVICE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

function deviceKey(deviceToken: string): string {
  const hash = createHash("sha256").update(deviceToken).digest("hex");
  return `auth/devices/${hash}.json`;
}

/** Cria o registro do aparelho e devolve o identificador (vai para o cookie). */
export async function createDeviceSession(accountId: string, email: string, refreshToken: string): Promise<string> {
  const deviceToken = randomBytes(32).toString("base64url");
  await saveDeviceSession(deviceToken, { accountId, email, refreshToken, savedAt: new Date().toISOString() });
  return deviceToken;
}

/** Atualiza o refresh token do aparelho (a Atlassian rotaciona o token a cada uso). */
export async function saveDeviceSession(deviceToken: string, data: DeviceSession): Promise<void> {
  await getClient().send(new PutObjectCommand({
    Bucket: getBucket(),
    Key: deviceKey(deviceToken),
    Body: JSON.stringify(data),
    ContentType: "application/json",
  }));
}

/** Registro do aparelho, ou null se o identificador for inválido ou não existir. */
export async function loadDeviceSession(deviceToken: string | undefined): Promise<DeviceSession | null> {
  if (!deviceToken || !DEVICE_TOKEN_RE.test(deviceToken)) return null;
  try {
    const res = await getClient().send(new GetObjectCommand({ Bucket: getBucket(), Key: deviceKey(deviceToken) }));
    const body = await res.Body?.transformToString();
    if (!body) return null;
    const data = JSON.parse(body) as DeviceSession;
    return data.accountId && data.refreshToken ? data : null;
  } catch (error: unknown) {
    const err = error as { name?: string };
    if (err.name === "NoSuchKey" || err.name === "NotFound") return null;
    throw error;
  }
}

/** Apaga o registro do aparelho (Sair, ou refresh token recusado pela Atlassian). */
export async function deleteDeviceSession(deviceToken: string | undefined): Promise<void> {
  if (!deviceToken || !DEVICE_TOKEN_RE.test(deviceToken)) return;
  await getClient().send(new DeleteObjectCommand({ Bucket: getBucket(), Key: deviceKey(deviceToken) }));
}

/**
 * Usa o refresh token para obter um novo access token da Atlassian.
 * Retorna o novo access_token e refresh_token (se rotacionado).
 */
export async function refreshAtlassianToken(refreshToken: string): Promise<{
  accessToken: string;
  refreshToken: string;
} | null> {
  const clientId = process.env.ATLASSIAN_CLIENT_ID;
  const clientSecret = process.env.ATLASSIAN_CLIENT_SECRET;

  if (!clientId || !clientSecret) return null;

  try {
    const response = await fetch("https://auth.atlassian.com/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "refresh_token",
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
      }),
    });

    if (!response.ok) return null;

    const data = await response.json();
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || refreshToken, // Atlassian pode retornar novo refresh_token
    };
  } catch {
    return null;
  }
}

/** account_id dono do access token (GET https://api.atlassian.com/me), ou null. */
export async function fetchAtlassianAccountId(accessToken: string): Promise<string | null> {
  try {
    const res = await fetch("https://api.atlassian.com/me", {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    });
    if (!res.ok) return null;
    const me = (await res.json()) as { account_id?: string };
    return me.account_id ?? null;
  } catch {
    return null;
  }
}
