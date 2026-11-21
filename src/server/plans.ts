import { sql } from "./db";
import { ApiError } from "./http";
import { isAdmin } from "./access";
import type { User } from "./auth";

export const PLANS = ["gratis", "pro", "fundador"] as const;
export type Plan = (typeof PLANS)[number];

const MB = 1024 * 1024;
export type Entitlements = {
  plan: Plan;
  unlimited: boolean;
  max_items: number | null;
  storage_bytes: number | null;
  rich_capture: boolean;
  multi_tab: boolean;
  auto_checks: boolean;
  api_token: boolean;
  rich_capture_quota: number; // capturas completas por mês no Grátis (0 = nenhuma); irrelevante quando rich_capture é true
};

const FREE: Omit<Entitlements, "plan" | "unlimited"> = { max_items: Number(process.env.FREE_MAX_ITEMS) || 300, storage_bytes: 100 * MB, rich_capture: false, multi_tab: false, auto_checks: false, api_token: false, rich_capture_quota: process.env.FREE_RICH_QUOTA !== undefined ? Number(process.env.FREE_RICH_QUOTA) || 0 : 10 };
const PAID: Omit<Entitlements, "plan" | "unlimited"> = { max_items: null, storage_bytes: 5 * 1024 * MB, rich_capture: true, multi_tab: true, auto_checks: true, api_token: true, rich_capture_quota: 0 };
const ADMIN: Omit<Entitlements, "plan" | "unlimited"> = { max_items: null, storage_bytes: null, rich_capture: true, multi_tab: true, auto_checks: true, api_token: true, rich_capture_quota: 0 };

// Única fonte de verdade: plano efetivo (expirado = grátis) + admin ilimitado.
export async function entitlementsOf(userId: string): Promise<Entitlements> {
  const [u] = await sql`select id, email, plan, plan_expires_at from users where id = ${userId}`;
  if (!u) throw new ApiError(401, "Sessão inválida.");
  if (await isAdmin({ id: u.id, email: u.email } as User)) return { plan: (u.plan as Plan) || "gratis", unlimited: true, ...ADMIN };
  const expired = u.plan === "pro" && u.plan_expires_at && new Date(u.plan_expires_at) < new Date();
  const plan: Plan = expired ? "gratis" : (u.plan as Plan);
  return { plan, unlimited: false, ...(plan === "gratis" ? FREE : PAID) };
}

export async function usageOf(userId: string): Promise<{ items: number; bytes: number }> {
  const [r] = await sql`select
    (select count(*) from items where user_id = ${userId} and deleted_at is null)::int as items,
    (select coalesce(sum(size), 0) from files where user_id = ${userId})::bigint as bytes`;
  return { items: r.items as number, bytes: Number(r.bytes) };
}

export const planLimit = (recurso: string, msg: string, limite?: number | null, uso?: number | null) =>
  new ApiError(402, msg, { codigo: "LIMITE_PLANO", recurso, limite: limite ?? null, uso: uso ?? null });

export async function assertStorage(userId: string, ent: Entitlements, adding: number) {
  if (ent.storage_bytes == null) return;
  const { bytes } = await usageOf(userId);
  if (bytes + adding > ent.storage_bytes)
    throw planLimit("armazenamento", ent.plan === "gratis" ? "Limite de armazenamento do plano Grátis atingido. Faça upgrade para o Pro." : "Limite de armazenamento atingido.", ent.storage_bytes, bytes);
}

export async function assertFeature(userId: string, feature: "rich_capture" | "multi_tab" | "auto_checks" | "api_token", msg: string) {
  const ent = await entitlementsOf(userId);
  if (!ent[feature]) throw planLimit(feature, msg);
  return ent;
}

const period = () => new Date().toISOString().slice(0, 7);

export async function richUsed(userId: string): Promise<number> {
  const [r] = await sql`select n from usage_counters where user_id = ${userId} and key = 'rich_capture' and period = ${period()}`;
  return (r?.n as number) ?? 0;
}

// Quantas capturas completas ainda cabem neste mês; null = ilimitado.
export async function richLeft(userId: string, ent: Entitlements): Promise<number | null> {
  if (ent.rich_capture) return null;
  return Math.max(0, ent.rich_capture_quota - (await richUsed(userId)));
}

// Consome 1 captura completa do mês de forma atômica; false se a cota acabou.
export async function consumeRich(userId: string, quota: number): Promise<boolean> {
  if (quota <= 0) return false;
  const r = await sql`insert into usage_counters (user_id, key, period, n) values (${userId}, 'rich_capture', ${period()}, 1)
    on conflict (user_id, key, period) do update set n = usage_counters.n + 1 where usage_counters.n < ${quota} returning n`;
  return r.length > 0;
}
