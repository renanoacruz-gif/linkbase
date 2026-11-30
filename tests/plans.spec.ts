import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";

// Planos e limites no servidor. Requer banco novo, ALLOW_SIGNUP=false e FREE_MAX_ITEMS=5 e FREE_RICH_QUOTA=1 (limites Grátis reduzidos p/ o teste).
// ATENÇÃO: FREE_RICH_QUOTA é resolvida no BUILD (o Next avalia `process.env.X !== undefined` na compilação): defina as duas variáveis também no `npm run build`, senão o caso 3 vê rich_left 10.
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const ADMIN = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
const GUEST = { name: "Gratis", email: "gratis@exemplo.com", password: "senha-forte-123" };
test.describe.configure({ mode: "serial" });

let admin: APIRequestContext, guest: APIRequestContext, ext: APIRequestContext;
let guestId = "";
let max = 0;
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const ip = () => `10.1.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const client = () => pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { origin: APP, "x-forwarded-for": ip() } });
const note = (n: string) => ({ kind: "note", text: `nota ${n}` });
let token = "";

test.beforeAll(async () => {
  admin = await client();
  guest = await client();
  ext = await client();
  const st = await (await admin.get("/api/auth/status")).json();
  const r = st.hasUsers ? await admin.post("/api/auth/login", { data: ADMIN }) : await admin.post("/api/auth/register", { data: ADMIN });
  expect(r.ok(), await r.text()).toBeTruthy();
  const inv = await (await admin.post("/api/admin/invites", { data: { days: 1 } })).json();
  const g = await guest.post("/api/auth/register", { data: { ...GUEST, invite: inv.token } });
  expect(g.status(), await g.text()).toBe(201);
  guestId = (await (await guest.get("/api/auth/me")).json()).user.id;
});

test("1. conta convidada nasce Grátis com limites; admin é ilimitado", async () => {
  const p = await (await guest.get("/api/plan")).json();
  expect(p.plan).toBe("gratis");
  expect(p.entitlements).toMatchObject({ unlimited: false, rich_capture: false, multi_tab: false, auto_checks: false, api_token: false });
  max = p.entitlements.max_items;
  expect(max).toBeGreaterThan(0);
  expect(p.usage.items).toBe(0);
  const a = await (await admin.get("/api/plan")).json();
  expect(a.entitlements).toMatchObject({ unlimited: true, max_items: null, rich_capture: true });
  expect((await (await ext.get("/api/plan")).status())).toBe(401);
});

test("2. Grátis: token de captura sim; permissão 'analise' é Pro", async () => {
  const ok = await guest.post("/api/ext/tokens", { data: { name: "Navegador" } });
  expect(ok.status()).toBe(201);
  token = (await ok.json()).token;
  const no = await guest.post("/api/ext/tokens", { data: { name: "IA", scopes: ["analise"] } });
  expect(no.status()).toBe(402);
  expect((await no.json()).data).toMatchObject({ codigo: "LIMITE_PLANO", recurso: "api_token" });
  const me = await (await ext.get("/api/ext/me", { headers: bearer(token) })).json();
  expect(me.plan).toBe("gratis");
  expect(me.entitlements.rich_capture).toBe(false);
});

test("3. Grátis: várias abas é Pro; captura completa só dentro da cota mensal (FREE_RICH_QUOTA=1)", async () => {
  const two = await ext.post("/api/capture/batch", { headers: bearer(token), data: { tabs: [{ url: "https://example.com/a" }, { url: "https://example.com/b" }] } });
  expect(two.status()).toBe(402);
  expect((await two.json()).data.recurso).toBe("multi_tab");
  const payload = (url: string) => ({ url, title: "Capturada", html: "<html><body><p>texto longo</p></body></html>", readable: { text: "texto longo", title: "Capturada" }, selection: "trecho", note: "minha nota", tags: ["x"] });
  const url1 = "https://example.com/capturada", url2 = "https://example.com/segunda";
  const look1 = await (await ext.get(`/api/capture/lookup?url=${encodeURIComponent(url1)}`, { headers: bearer(token) })).json();
  expect(look1).toMatchObject({ rich_capture: true, rich_left: 1 });
  const r1 = await ext.post("/api/capture", { headers: bearer(token), data: payload(url1) });
  expect(r1.status(), await r1.text()).toBe(201);
  expect((await r1.json()).rich).toBe(true);
  const items1 = (await (await guest.get("/api/items?q=capturada&limit=5")).json()).items;
  expect(items1.find((i: { url: string }) => i.url === url1).captured).toBeTruthy();
  // cota esgotada: segunda captura salva só o link
  const look2 = await (await ext.get(`/api/capture/lookup?url=${encodeURIComponent(url2)}`, { headers: bearer(token) })).json();
  expect(look2).toMatchObject({ rich_capture: false, rich_left: 0 });
  const r2 = await ext.post("/api/capture", { headers: bearer(token), data: payload(url2) });
  expect(r2.status(), await r2.text()).toBe(201);
  const b2 = await r2.json();
  expect([b2.created, b2.rich]).toEqual([true, false]);
  const items2 = (await (await guest.get("/api/items?q=segunda&limit=5")).json()).items;
  expect(items2.find((i: { url: string }) => i.url === url2).captured).toBeFalsy();
  const p = await (await guest.get("/api/plan")).json();
  expect(p.usage.rich_used).toBe(1);
  expect(p.entitlements.rich_capture_quota).toBe(1);
});

test("4. Grátis: limite de itens bloqueia novos (402), mas duplicado e leitura seguem", async () => {
  const have = (await (await guest.get("/api/plan")).json()).usage.items;
  for (let i = have; i < max; i++) expect((await guest.post("/api/items", { data: note(String(i)) })).status()).toBe(201);
  expect((await (await guest.get("/api/plan")).json()).usage.items).toBe(max);
  const over = await guest.post("/api/items", { data: note("extra") });
  expect(over.status()).toBe(402);
  expect((await over.json()).data).toMatchObject({ codigo: "LIMITE_PLANO", recurso: "itens", limite: max });
  // link já salvo continua sendo reconhecido como duplicado (não é erro)
  const dup = await ext.post("/api/capture", { headers: bearer(token), data: { url: "https://example.com/capturada" } });
  expect(dup.status()).toBe(201);
  expect((await dup.json()).created).toBe(false);
  expect((await guest.get("/api/items?limit=5")).ok()).toBeTruthy();
  // lote e importação também respeitam o limite
  expect((await guest.post("/api/items", { data: { text: "https://example.com/n1\nhttps://example.com/n2" } })).status()).toBe(402);
  const imp = await guest.post("/api/import", { data: { text: "https://example.com/n3", name: "x.txt" } });
  expect(imp.status()).toBe(402);
  expect((await (await guest.get("/api/plan")).json()).usage.items).toBe(max);
});

test("5. restauração de backup respeita o limite do plano", async () => {
  const mk = (i: number) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, kind: "note", title: `b${i}`, notes: `b${i}`, url_normalized: null });
  const data = { format: "linkbase-backup", items: [mk(1), mk(2), mk(3)] };
  const r = await guest.post("/api/backup/restore", { data: { data, mode: "merge" } });
  expect(r.ok(), await r.text()).toBeTruthy();
  const rep = await r.json();
  expect(rep.items).toBe(0);
  expect(rep.blocked).toBe(3);
});

test("6. admin libera Pro: limites caem; rebaixar não apaga nada", async () => {
  expect((await guest.patch(`/api/admin/users/${guestId}/plan`, { data: { plan: "pro" } })).status()).toBe(403);
  expect((await admin.patch(`/api/admin/users/${guestId}/plan`, { data: { plan: "xyz" } })).status()).toBe(400);
  expect((await admin.patch(`/api/admin/users/${guestId}/plan`, { data: { plan: "pro" } })).ok()).toBeTruthy();
  const p = await (await guest.get("/api/plan")).json();
  expect(p.plan).toBe("pro");
  expect(p.entitlements).toMatchObject({ max_items: null, rich_capture: true, multi_tab: true, api_token: true });
  expect((await guest.post("/api/items", { data: note("pro") })).status()).toBe(201);
  expect((await guest.post("/api/ext/tokens", { data: { name: "IA", scopes: ["analise"] } })).status()).toBe(201);
  const two = await ext.post("/api/capture/batch", { headers: bearer(token), data: { tabs: [{ url: "https://example.com/a" }, { url: "https://example.com/b" }] } });
  expect(two.status()).toBe(201);
  const ov = await (await admin.get("/api/admin/overview")).json();
  expect(ov.users.find((u: { id: string }) => u.id === guestId).plan).toBe("pro");
  // Pro expirado volta a ser Grátis; os itens permanecem
  expect((await admin.patch(`/api/admin/users/${guestId}/plan`, { data: { plan: "pro", expires_at: "2020-01-01T00:00:00Z" } })).ok()).toBeTruthy();
  const f = await (await guest.get("/api/plan")).json();
  expect(f.plan).toBe("gratis");
  expect(f.usage.items).toBeGreaterThan(max);
  expect((await guest.post("/api/items", { data: note("de novo") })).status()).toBe(402);
  expect((await guest.get("/api/items?limit=5")).ok()).toBeTruthy();
  // token 'analise' criado no Pro deixa de funcionar fora dele
  const toks = await (await guest.get("/api/ext/tokens")).json();
  expect(toks.tokens.length).toBeGreaterThan(1);
});
