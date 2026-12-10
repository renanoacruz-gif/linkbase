import { execSync } from "node:child_process";
import { test, expect, request as pwRequest, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";

// BE-03 / BE-04 — integridade da fila offline (outbox) e idempotência do sync/push.
// Contas sintéticas, criadas por convite do administrador (ALLOW_SIGNUP=false). Rode depois do e2e.spec.ts (conta renan@exemplo.com).
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const H = { origin: APP };
const ADMIN = { email: "renan@exemplo.com", password: "senha-forte-123" };
const A = { email: "sync-a@exemplo.com", password: "senha-forte-123", name: "Sync A" };

test.describe.configure({ mode: "default" });
let ctx: BrowserContext;
let page: Page;
let api: APIRequestContext;
let storage: Awaited<ReturnType<BrowserContext["storageState"]>>;

async function entrar(req: APIRequestContext, c: { email: string; password: string }) {
  const r = await req.post("/api/auth/login", { data: c, headers: H });
  return r.ok();
}
async function garantirConta(adm: APIRequestContext, c: { email: string; password: string; name: string }) {
  const tmp = await pwRequest.newContext({ baseURL: APP }); // não mistura a sessão do administrador com a da conta testada
  const existe = await entrar(tmp, c);
  await tmp.dispose();
  if (existe) return;
  const inv = await (await adm.post("/api/admin/invites", { data: { email: c.email, days: 1 }, headers: H })).json();
  const novo = await pwRequest.newContext({ baseURL: APP });
  const r = await novo.post("/api/auth/register", { data: { ...c, invite: inv.token }, headers: H });
  await novo.dispose();
  expect(r.status()).toBe(201);
}
const push = async (req: APIRequestContext, ops: unknown[]) => (await (await req.post("/api/sync/push", { data: { ops }, headers: H })).json()) as { results: { ok: boolean; conflict?: boolean; version?: number; status?: number; error?: string }[] };
const counts = async (req: APIRequestContext) => (await (await req.get("/api/counts")).json()) as { total: number; inbox: number };
async function novaNota(req: APIRequestContext, texto: string) {
  const r = await push(req, [{ op: "create", kind: "note", text: texto, client_id: "t-" + Math.random().toString(36).slice(2) }]);
  expect(r.results[0].ok).toBe(true);
  // o processamento em segundo plano pode mexer na versão logo após criar: espera estabilizar para testar só o sync
  let ult = -1;
  for (let n = 0; n < 20; n++) {
    const s = await (await req.get("/api/sync?since=1970-01-01T00:00:00Z")).json();
    const it = (s.items as { id: string; version: number; notes: string | null }[]).find((i) => i.notes === texto)!;
    if (it.version === ult) return it;
    ult = it.version;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("versão não estabilizou");
}

// IndexedDB direto no navegador (mesmo banco do app).
// Abre o banco existente (v2) sem criar/alterar nada: se o app ainda não o criou, devolve vazio.
const abrir = `(cb) => { const r = indexedDB.open("linkbase"); r.onupgradeneeded = () => { r.transaction.abort(); }; r.onerror = () => cb(null); r.onsuccess = () => cb(r.result); }`;
const idbAll = (p: Page, store: string) =>
  p.evaluate(([s, ab]) => new Promise<Record<string, unknown>[]>((res) => { (eval(ab as string) as (cb: (d: IDBDatabase | null) => void) => void)((db) => { if (!db || !db.objectStoreNames.contains(s as string)) return res([]); const q = db.transaction(s as string).objectStore(s as string).getAll(); q.onsuccess = () => { db.close(); res(q.result); }; }); }), [store, abrir] as const);
const idbAdd = (p: Page, store: string, list: unknown[]) =>
  p.evaluate(([s, l, ab]) => new Promise<void>((res) => { (eval(ab as string) as (cb: (d: IDBDatabase | null) => void) => void)((db) => { const t = db!.transaction(s as string, "readwrite"); for (const v of l as unknown[]) t.objectStore(s as string).put(v); t.oncomplete = () => { db!.close(); res(); }; }); }), [store, list, abrir] as const);
const idbClear = (p: Page, store: string) =>
  p.evaluate(([s, ab]) => new Promise<void>((res) => { (eval(ab as string) as (cb: (d: IDBDatabase | null) => void) => void)((db) => { const t = db!.transaction(s as string, "readwrite"); t.objectStore(s as string).clear(); t.oncomplete = () => { db!.close(); res(); }; }); }), [store, abrir] as const);
const online = (p: Page) => p.evaluate(() => window.dispatchEvent(new Event("online")));
const conta = async (p: Page) => ((await idbAll(p, "meta")).find((m) => m.key === "account")?.value as string) || null;

test.beforeAll(async ({ browser }) => {
  // Logins de teste em sequência esbarram no limite de tentativas (429): zera a janela no banco de teste, se acessível.
  try { execSync(`su postgres -c "psql -d linkbase_sync -qc 'delete from rate_limits'"`, { stdio: "ignore" }); } catch {}
  const adm = await pwRequest.newContext({ baseURL: APP });
  expect(await entrar(adm, ADMIN)).toBe(true);
  await garantirConta(adm, A);
  ctx = await browser.newContext();
  page = await ctx.newPage();
  const login = await page.request.post(`${APP}/api/auth/login`, { data: A, headers: H });
  // Plano Pro: sem o teto de 300 itens do gratuito, que atrapalharia o lote de 600 operações.
  expect((await adm.patch(`/api/admin/users/${(await login.json()).user.id}/plan`, { data: { plan: "pro" }, headers: H })).ok()).toBe(true);
  await adm.dispose();
  api = ctx.request;
  await page.goto("/");
  await expect.poll(() => conta(page), { timeout: 30000 }).not.toBeNull();
  storage = await ctx.storageState();
});
test.afterAll(async () => ctx?.close());

const opNota = (texto: string, extra: Record<string, unknown> = {}) => ({ op: "create", kind: "note", text: texto, client_id: "q-" + texto, at: Date.now(), ...extra });

test("falha transitória de uma operação mantém a edição na fila, com tentativa contada", async () => {
  await idbClear(page, "outbox");
  const dono = (await conta(page))!;
  await page.route("**/api/sync/push", (r) => r.fulfill({ json: { results: [{ ok: false, error: "tempo esgotado no banco" }] } }));
  await idbAdd(page, "outbox", [opNota("nota transitória", { account: dono })]);
  await online(page);
  await expect.poll(async () => (await idbAll(page, "outbox")).length, { timeout: 15000 }).toBe(1);
  await page.waitForTimeout(1500);
  const [o] = await idbAll(page, "outbox");
  expect(o.text).toBe("nota transitória");
  expect(o.rejected).toBeUndefined();
  expect(Number(o.tries)).toBeGreaterThanOrEqual(1);
  await page.unroute("**/api/sync/push");
});

test("erro permanente (validação/limite) vai para 'não aplicadas' com a edição preservada", async () => {
  await idbClear(page, "outbox");
  const dono = (await conta(page))!;
  await page.route("**/api/sync/push", (r) => r.fulfill({ json: { results: [{ ok: false, status: 402, limit: true, error: "Limite do plano atingido." }] } }));
  await idbAdd(page, "outbox", [opNota("nota barrada pelo plano", { account: dono })]);
  await online(page);
  await expect.poll(async () => (await idbAll(page, "outbox")).filter((o) => o.rejected).length, { timeout: 15000 }).toBe(1);
  const [o] = await idbAll(page, "outbox");
  expect(o.text).toBe("nota barrada pelo plano");
  expect((o.rejected as { error: string }).error).toContain("Limite");
  await page.unroute("**/api/sync/push");
});

test("erro HTTP do pedido inteiro (500/429) e resposta incompleta não apagam nada", async () => {
  await idbClear(page, "outbox");
  const dono = (await conta(page))!;
  await page.route("**/api/sync/push", (r) => r.fulfill({ status: 503, json: { error: "indisponível" } }));
  await idbAdd(page, "outbox", [opNota("um", { account: dono }), opNota("dois", { account: dono })]);
  await online(page);
  await page.waitForTimeout(2000);
  expect(await idbAll(page, "outbox")).toHaveLength(2);
  await page.unroute("**/api/sync/push");
  // resposta com menos resultados que operações (ex.: servidor aceitou só parte)
  await idbClear(page, "outbox");
  await page.route("**/api/sync/push", (r) => r.fulfill({ json: { results: [{ ok: true }] } }));
  await idbAdd(page, "outbox", [opNota("a1", { account: dono }), opNota("a2", { account: dono })]);
  await online(page);
  await expect.poll(async () => (await idbAll(page, "outbox")).length, { timeout: 15000 }).toBe(1);
  expect((await idbAll(page, "outbox"))[0].text).toBe("a2");
  await page.unroute("**/api/sync/push");
  await idbClear(page, "outbox");
});

test("600 operações: nenhuma se perde (lotes de até 500) e o servidor cria as 600", async () => {
  test.setTimeout(240000);
  await idbClear(page, "outbox");
  const dono = (await conta(page))!;
  const antes = (await counts(api)).total;
  const lotes: number[] = [];
  await page.route("**/api/sync/push", (r) => { lotes.push((r.request().postDataJSON().ops as unknown[]).length); return r.continue(); });
  const rodada = Date.now().toString(36); // textos e client_id únicos por rodada (client_id repetido é, corretamente, duplicata)
  const ops = Array.from({ length: 600 }, (_, i) => opNota(`nota em massa ${rodada} ${i}`, { account: dono, at: Date.now() + i }));
  await idbAdd(page, "outbox", ops);
  await online(page);
  await expect.poll(async () => (await counts(api)).total - antes, { timeout: 200000, intervals: [2000] }).toBe(600);
  await expect.poll(async () => (await idbAll(page, "outbox")).length, { timeout: 30000 }).toBe(0);
  expect(Math.max(...lotes)).toBeLessThanOrEqual(500);
  expect(lotes.length).toBeGreaterThanOrEqual(2);
  await page.unroute("**/api/sync/push");
});

test("servidor: reenvio da mesma edição é idempotente (sem conflito contra si mesmo)", async () => {
  const it = await novaNota(api, "base do reenvio");
  const op = { op: "patch", id: it.id, base_version: it.version, fields: { notes: "editada offline", favorite: true } };
  const c0 = (await counts(api)).inbox;
  const r1 = await push(api, [op]);
  expect(r1.results[0], JSON.stringify(r1)).toMatchObject({ ok: true });
  const r2 = await push(api, [op]); // resposta perdida: o app reenvia
  expect(r2.results[0].ok).toBe(true);
  expect(r2.results[0].conflict).toBeFalsy();
  expect((await counts(api)).inbox).toBe(c0);
});

test("servidor: duas edições offline do mesmo item (mesma versão-base) aplicam em sequência", async () => {
  const it = await novaNota(api, "base da sequência");
  const c0 = (await counts(api)).inbox;
  const r = await push(api, [
    { op: "patch", id: it.id, base_version: it.version, fields: { notes: "primeira" } },
    { op: "patch", id: it.id, base_version: it.version, fields: { decision: "segunda" } },
  ]);
  expect(r.results.map((x) => x.ok)).toEqual([true, true]);
  expect((await counts(api)).inbox).toBe(c0);
  const s = await (await api.get("/api/sync?since=1970-01-01T00:00:00Z")).json();
  const cur = s.items.find((i: { id: string }) => i.id === it.id);
  expect(cur.notes).toBe("primeira");
  expect(cur.decision).toBe("segunda");
});

test("servidor: edição concorrente de verdade vira conflito recuperável com a edição guardada", async () => {
  const it = await novaNota(api, "base do conflito");
  // outro aparelho edita e muda a versão
  expect((await push(api, [{ op: "patch", id: it.id, base_version: it.version, fields: { notes: "versão do outro aparelho" } }])).results[0].ok).toBe(true);
  const c0 = (await counts(api)).inbox;
  const r = await push(api, [{ op: "patch", id: it.id, base_version: it.version, fields: { notes: "minha edição offline" } }]);
  expect(r.results[0].ok).toBe(false);
  expect(r.results[0].conflict).toBe(true);
  expect((await counts(api)).inbox).toBe(c0 + 1);
  // reenviar o mesmo pedido não duplica o conflito
  await push(api, [{ op: "patch", id: it.id, base_version: it.version, fields: { notes: "minha edição offline" } }]);
  expect((await counts(api)).inbox).toBe(c0 + 1);
  // a edição do usuário está guardada e pode ser aplicada na resolução
  const lista = await (await api.get("/api/conflicts")).json();
  const c = (lista.conflicts as { id: number; entity_id: string; local: { notes: string } }[]).find((x) => x.entity_id === it.id)!;
  expect(c.local.notes).toBe("minha edição offline");
  expect((await api.post(`/api/conflicts/${c.id}/resolve`, { data: { choice: "local" }, headers: H })).ok()).toBe(true);
  const s = await (await api.get("/api/sync?since=1970-01-01T00:00:00Z")).json();
  expect(s.items.find((i: { id: string }) => i.id === it.id).notes).toBe("minha edição offline");
});

test("servidor: lote acima de 500 informa o que não processou (nada de corte silencioso)", async () => {
  const ops = Array.from({ length: 502 }, (_, i) => ({ op: "delete", id: "00000000-0000-4000-8000-" + String(i).padStart(12, "0") }));
  const j = (await (await api.post("/api/sync/push", { data: { ops }, headers: H })).json()) as { results: unknown[]; remaining?: number };
  expect(j.results.length).toBe(500);
  expect(j.remaining).toBe(2);
});
