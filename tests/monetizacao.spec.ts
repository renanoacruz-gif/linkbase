import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";
import postgres from "postgres";

// Monetização do Grátis: mensagens de limite, "Avise-me", teste do Pro (reverse trial) e uso dos planos.
// Requer banco novo, DATABASE_URL, ALLOW_SIGNUP=false, FREE_MAX_ITEMS=5 e TRIAL_DAYS=14.
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const ADMIN = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
const GUEST = { name: "Teste", email: "teste@exemplo.com", password: "senha-forte-123" };
test.describe.configure({ mode: "serial" });

let admin: APIRequestContext, guest: APIRequestContext;
let guestId = "";
const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
const ip = () => `10.2.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const client = () => pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { origin: APP, "x-forwarded-for": ip() } });
const note = (n: string) => ({ kind: "note", text: `nota ${n}` });

test.beforeAll(async () => {
  admin = await client();
  guest = await client();
  const st = await (await admin.get("/api/auth/status")).json();
  const r = st.hasUsers ? await admin.post("/api/auth/login", { data: ADMIN }) : await admin.post("/api/auth/register", { data: ADMIN });
  expect(r.ok(), await r.text()).toBeTruthy();
  const inv = await (await admin.post("/api/admin/invites", { data: { days: 1 } })).json();
  const g = await guest.post("/api/auth/register", { data: { ...GUEST, invite: inv.token } });
  expect(g.status(), await g.text()).toBe(201);
  guestId = (await (await guest.get("/api/auth/me")).json()).user.id;
});
test.afterAll(async () => { await sql.end(); });

test("1. conta nova nasce em teste do Pro (TRIAL_DAYS) e o catálogo mostra Grátis × Pro; conta do admin não recebe teste", async () => {
  const p = await (await guest.get("/api/plan")).json();
  expect(p.plan).toBe("pro");
  expect(p.entitlements).toMatchObject({ trial: true, max_items: null, rich_capture: true, multi_tab: true });
  expect(p.entitlements.storage_bytes).toBe(500 * 1024 * 1024); // cota do teste, menor que a do Pro
  const dias = (new Date(p.expires_at).getTime() - Date.now()) / 86400000;
  expect(dias).toBeGreaterThan(13);
  expect(dias).toBeLessThanOrEqual(14);
  expect(p.catalog.gratis).toMatchObject({ max_items: 5, rich_capture: false, multi_tab: false, api_token: false });
  expect(p.catalog.pro).toMatchObject({ max_items: null, rich_capture: true });
  expect(p.catalog.pro.storage_bytes).toBe(2048 * 1024 * 1024); // 2 GB até os arquivos irem para o R2
  const a = await (await admin.get("/api/plan")).json();
  expect(a.entitlements.trial).toBeUndefined();
  expect(a.plan).not.toBe("pro");
});

test("2. fim do teste: volta ao Grátis, nada é apagado, e a mensagem de limite diz o que fazer", async () => {
  for (let i = 0; i < 7; i++) expect((await guest.post("/api/items", { data: note(`t${i}`) })).status()).toBe(201); // 7 > teto do Grátis (5)
  await sql`update users set plan_expires_at = now() - interval '1 day' where id = ${guestId}`;
  const p = await (await guest.get("/api/plan")).json();
  expect(p.plan).toBe("gratis");
  expect(p.entitlements.trial).toBeUndefined();
  expect(p.usage.items).toBe(7);
  const over = await guest.post("/api/items", { data: note("depois do teste") });
  expect(over.status()).toBe(402);
  const body = await over.json();
  expect(body.data).toMatchObject({ codigo: "LIMITE_PLANO", recurso: "itens", limite: 5 });
  expect(body.error).toContain("continuam seus");
  expect(body.error).toContain("Avise-me");
  expect(body.error).not.toContain("Faça upgrade");
  expect((await guest.get("/api/items?limit=5")).ok()).toBeTruthy(); // leitura segue
});

test("3. recursos do Pro: mensagem explica e aponta o próximo passo", async () => {
  const r = await guest.post("/api/ext/tokens", { data: { name: "IA", scopes: ["analise"] } });
  expect(r.status()).toBe(402);
  const b = await r.json();
  expect(b.data).toMatchObject({ codigo: "LIMITE_PLANO", recurso: "api_token" });
  expect(b.error).toContain("Avise-me");
  expect(b.error).toContain("Tokens de captura");
});

test("4. “Avise-me”: pede, é idempotente, ignora origem inválida e cancela", async () => {
  const anon = await client();
  expect((await anon.post("/api/plan/interest", { data: { from: "plano" } })).status()).toBe(401);
  expect((await (await guest.get("/api/plan")).json()).pro_interest).toBe(false);
  expect((await guest.post("/api/plan/interest", { data: { from: "itens" } })).ok()).toBeTruthy();
  expect((await guest.post("/api/plan/interest", { data: { from: "banner" } })).ok()).toBeTruthy(); // não duplica nem troca a origem
  expect((await (await guest.get("/api/plan")).json()).pro_interest).toBe(true);
  const [row] = await sql`select origem from pro_interest where user_id = ${guestId}`;
  expect(row.origem).toBe("itens");
  expect((await guest.delete("/api/plan/interest")).ok()).toBeTruthy();
  expect((await (await guest.get("/api/plan")).json()).pro_interest).toBe(false);
  expect((await guest.post("/api/plan/interest", { data: { from: "<script>" } })).ok()).toBeTruthy();
  const [row2] = await sql`select origem from pro_interest where user_id = ${guestId}`;
  expect(row2.origem).toBe("plano");
});

test("5. uso dos planos: só o administrador vê, números agregados e sem a conta do administrador", async () => {
  expect((await guest.get("/api/admin/plan-stats")).status()).toBe(403);
  const s = await (await admin.get("/api/admin/plan-stats")).json();
  expect(s.contas).toBe(1);
  expect(s.gratis).toMatchObject({ n: 1, teto_itens: 5, pct80: 1, pct100: 1, itens_max: 7 });
  expect(s.interesse.total).toBe(1);
  expect(s.interesse.por_origem).toEqual([{ origem: "plano", n: 1 }]);
  expect(s.teste).toEqual({ ativos: 0, encerrados: 1 });
  expect(JSON.stringify(s)).not.toContain("exemplo.com"); // nenhum e-mail ou texto de usuário
});

test("6. rebaixar um teste manualmente não deixa o selo de teste para trás", async () => {
  await sql`update users set plan = 'pro', plan_source = 'trial', plan_expires_at = now() + interval '5 days' where id = ${guestId}`;
  expect((await (await guest.get("/api/plan")).json()).entitlements.trial).toBe(true);
  expect((await admin.patch(`/api/admin/users/${guestId}/plan`, { data: { plan: "gratis" } })).ok()).toBeTruthy();
  const p = await (await guest.get("/api/plan")).json();
  expect(p.plan).toBe("gratis");
  expect(p.entitlements.trial).toBeUndefined();
});
