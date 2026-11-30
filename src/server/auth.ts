import { isWeakSecret } from "../lib/app-secret";
import { randomBytes, scrypt as _scrypt, timingSafeEqual, createHash, createCipheriv, createDecipheriv } from "node:crypto";
import { promisify } from "node:util";
import { sql } from "./db";
import { ApiError } from "./http";
import { SCOPE_LIST, type GrantableScope } from "./connect/scopes";

const scrypt = promisify(_scrypt) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;
export const SESSION_COOKIE = "lb_session";
const SESSION_DAYS = 60;

export async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(pw: string, stored: string) {
  const [alg, s, k] = stored.split("$");
  if (alg !== "scrypt") return false;
  const key = await scrypt(pw, Buffer.from(s, "base64"), 64, { N: 16384, r: 8, p: 1 });
  const ref = Buffer.from(k, "base64");
  return ref.length === key.length && timingSafeEqual(ref, key);
}

export const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export async function createSession(userId: string, ua: string | null) {
  const token = randomBytes(32).toString("base64url");
  await sql`insert into sessions (id, user_id, user_agent, expires_at)
            values (${sha(token)}, ${userId}, ${ua?.slice(0, 200) ?? null}, now() + ${SESSION_DAYS + " days"}::interval)`;
  return token;
}

export function sessionCookie(token: string, secure: boolean) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? "; Secure" : ""}`;
}
export const clearCookie = `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

export type User = { id: string; email: string; name: string | null; scopes?: string[] };
// Modelo de permissões em connect/scopes.ts (captura e analise são as legadas; as demais são do LinkBase Connect).
export const TOKEN_SCOPES: readonly GrantableScope[] = SCOPE_LIST;
export type TokenScope = GrantableScope;
export const parseScopes = (s: string | null | undefined) => (s || "captura").split(",").map((x) => x.trim()).filter((x): x is TokenScope => (TOKEN_SCOPES as readonly string[]).includes(x));

export async function userFromToken(token: string | undefined): Promise<User | null> {
  if (!token) return null;
  const [row] = await sql`
    update sessions s set last_seen_at = now()
    from users u
    where s.id = ${sha(token)} and s.expires_at > now() and u.id = s.user_id
    returning u.id, u.email, u.name`;
  return (row as unknown as User) ?? null;
}

// Tokens da extensão: prefixo lbx_, guardados só como sha256, revogáveis em Configurações.
export async function createApiToken(userId: string, name: string, scopes: TokenScope[] = ["captura"]) {
  const token = "lbx_" + randomBytes(32).toString("base64url");
  const [row] = await sql`insert into api_tokens (user_id, name, token_hash, scope) values (${userId}, ${name.slice(0, 120)}, ${sha(token)}, ${scopes.join(",")}) returning id, name, scope, created_at`;
  return { token, ...row, scopes };
}

export async function userFromApiToken(token: string | undefined): Promise<User | null> {
  if (!token || !token.startsWith("lbx_") || token.length > 100) return null;
  const [row] = await sql`
    select u.id, u.email, u.name, t.id as token_id, t.last_used_at, t.scope from api_tokens t join users u on u.id = t.user_id
    where t.token_hash = ${sha(token)} and t.revoked_at is null`;
  if (!row) return null;
  if (!row.last_used_at || Date.now() - new Date(row.last_used_at).getTime() > 300_000) await sql`update api_tokens set last_used_at = now() where id = ${row.token_id}`;
  return { id: row.id, email: row.email, name: row.name, scopes: parseScopes(row.scope) };
}

export async function destroySession(token: string | undefined) {
  if (token) await sql`delete from sessions where id = ${sha(token)}`;
}

// Limitador simples por chave (login, ingestão, assistente).
export async function rateLimit(key: string, max: number, windowSec: number) {
  const [r] = await sql`
    insert into rate_limits (key, count, window_start) values (${key}, 1, now())
    on conflict (key) do update set
      count = case when rate_limits.window_start < now() - ${windowSec + " seconds"}::interval then 1 else rate_limits.count + 1 end,
      window_start = case when rate_limits.window_start < now() - ${windowSec + " seconds"}::interval then now() else rate_limits.window_start end
    returning count`;
  if (r.count > max) throw new ApiError(429, "Muitas solicitações. Aguarde alguns instantes e tente novamente.");
}

// Cifra chaves de API em repouso (AES-256-GCM, chave derivada de APP_SECRET).
let warnedWeakSecret = false;
function secretKey() {
  const s = process.env.APP_SECRET;
  if (!s || s.length < 16) throw new ApiError(500, "APP_SECRET ausente ou curto demais. Configure-o no ambiente.");
  if (!warnedWeakSecret && isWeakSecret(s)) {
    warnedWeakSecret = true; // só avisa: recusar tornaria ilegível o que já foi cifrado com este segredo
    console.warn("[LinkBase] ATENÇÃO: APP_SECRET fraco (menos de 32 caracteres ou o valor de exemplo). Gere um aleatório de 64 caracteres e troque quando puder recadastrar as chaves de IA e o segundo fator.");
  }
  return createHash("sha256").update("linkbase:" + s).digest();
}
export function encrypt(plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", secretKey(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1.${iv.toString("base64")}.${c.getAuthTag().toString("base64")}.${enc.toString("base64")}`;
}
export function decrypt(blob: string | null | undefined) {
  if (!blob) return null;
  const [v, iv, tag, data] = blob.split(".");
  if (v !== "v1") return null;
  const d = createDecipheriv("aes-256-gcm", secretKey(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8");
}
