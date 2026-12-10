import { execSync } from "node:child_process";
import { test, expect, request as pwRequest, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";

// PWA-01 — o que fica no aparelho depois de sessão expirada, troca de conta e Sair.
// Política: sem rede nunca há 401, então o uso offline legítimo segue intacto. Quando o servidor recusa a sessão (401), some o
// que é legível por quem pegar o aparelho (espelho); a fila de envio e a conta dona ficam e só são enviadas pela MESMA conta.
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const H = { origin: APP };
const ADMIN = { email: "renan@exemplo.com", password: "senha-forte-123" };
const A = { email: "sync-a@exemplo.com", password: "senha-forte-123", name: "Sync A" };
const B = { email: "sync-b@exemplo.com", password: "senha-forte-123", name: "Sync B" };
const DB = process.env.SYNC_TEST_DB || "linkbase_sync";
const psql = (q: string) => execSync(`su postgres -c "psql -d ${DB} -Atq"`, { input: q, encoding: "utf8" }).trim();

test.describe.configure({ mode: "serial" });
let ctx: BrowserContext;
let page: Page;
let idA = "", idB = "";

async function conta(adm: APIRequestContext, c: typeof A) {
  const tmp = await pwRequest.newContext({ baseURL: APP });
  let r = await tmp.post("/api/auth/login", { data: c, headers: H });
  if (!r.ok()) {
    const inv = await (await adm.post("/api/admin/invites", { data: { email: c.email, days: 1 }, headers: H })).json();
    expect((await tmp.post("/api/auth/register", { data: { ...c, invite: inv.token }, headers: H })).status()).toBe(201);
    r = await tmp.post("/api/auth/login", { data: c, headers: H });
  }
  const id = (await r.json()).user.id as string;
  await tmp.dispose();
  return id;
}
const abrir = `(cb) => { const r = indexedDB.open("linkbase"); r.onupgradeneeded = () => { r.transaction.abort(); }; r.onerror = () => cb(null); r.onsuccess = () => cb(r.result); }`;
const idbAll = (p: Page, store: string) =>
  p.evaluate(([s, ab]) => new Promise<Record<string, unknown>[]>((res) => { (eval(ab as string) as (cb: (d: IDBDatabase | null) => void) => void)((db) => { if (!db || !db.objectStoreNames.contains(s as string)) return res([]); const q = db.transaction(s as string).objectStore(s as string).getAll(); q.onsuccess = () => { db.close(); res(q.result); }; }); }), [store, abrir] as const).catch(() => [] as Record<string, unknown>[]);
const idbAdd = (p: Page, store: string, list: unknown[]) =>
  p.evaluate(([s, l, ab]) => new Promise<void>((res) => { (eval(ab as string) as (cb: (d: IDBDatabase | null) => void) => void)((db) => { const t = db!.transaction(s as string, "readwrite"); for (const v of l as unknown[]) t.objectStore(s as string).put(v); t.oncomplete = () => { db!.close(); res(); }; }); }), [store, list, abrir] as const);
const meta = async (p: Page, key: string) => (await idbAll(p, "meta")).find((m) => m.key === key)?.value;
const push = async (req: APIRequestContext, ops: unknown[]) => (await (await req.post("/api/sync/push", { data: { ops }, headers: H })).json()) as { results: { ok: boolean }[] };
const titulos = async (req: APIRequestContext) => ((await (await req.get("/api/sync?since=1970-01-01T00:00:00Z")).json()).items as { title: string | null }[]).map((i) => i.title);

test.beforeAll(async ({ browser }) => {
  try { psql("delete from rate_limits"); } catch {}
  const adm = await pwRequest.newContext({ baseURL: APP });
  expect((await adm.post("/api/auth/login", { data: ADMIN, headers: H })).ok()).toBe(true);
  idA = await conta(adm, A);
  idB = await conta(adm, B);
  for (const id of [idA, idB]) expect((await adm.patch(`/api/admin/users/${id}/plan`, { data: { plan: "pro" }, headers: H })).ok()).toBe(true);
  await adm.dispose();
  ctx = await browser.newContext();
  page = await ctx.newPage();
  // dados sintéticos da conta A, reconhecíveis
  await page.request.post(`${APP}/api/auth/login`, { data: A, headers: H });
  const r = await push(ctx.request, [1, 2, 3].map((n) => ({ op: "create", kind: "note", text: `Segredo da conta A ${n}`, client_id: `sessao-a-${n}` })));
  expect(r.results.every((x) => x.ok)).toBe(true);
});
test.afterAll(async () => ctx?.close());

test("sessão expirada (401): espelho some, fila e conta dona ficam; nada de A é enviado por B", async () => {
  test.setTimeout(120000);
  await page.goto("/biblioteca");
  await expect.poll(async () => (await idbAll(page, "items")).length, { timeout: 30000 }).toBeGreaterThanOrEqual(3);
  expect(await meta(page, "account")).toBe(idA);
  // trabalho de A ainda não enviado (sem rede no momento em que foi feito)
  await idbAdd(page, "outbox", [{ op: "create", kind: "note", text: "Pendente de A feita sem conexão", client_id: "sessao-pendente-a", at: Date.now(), account: idA, tries: 0 }]);
  await page.route("**/api/sync/push", (r) => r.abort("failed")); // o aparelho "ainda está offline" para o envio
  // o servidor encerra a sessão de A (expirou / saiu em outro aparelho)
  psql(`delete from sessions where user_id = '${idA}'`);
  await page.goto("/buscar?q=segredo"); // qualquer chamada de API devolve 401
  await expect(page).toHaveURL(/\/login/, { timeout: 30000 });
  await expect.poll(async () => (await idbAll(page, "items")).length, { timeout: 15000 }).toBe(0);
  expect(await idbAll(page, "collections")).toHaveLength(0);
  expect(await meta(page, "since")).toBeFalsy();
  // a fila e o dono permanecem
  const fila = await idbAll(page, "outbox");
  expect(fila).toHaveLength(1);
  expect(fila[0].text).toBe("Pendente de A feita sem conexão");
  expect(fila[0].account).toBe(idA);
  expect(await meta(page, "account")).toBe(idA);
  await page.unroute("**/api/sync/push");
});

test("troca de conta no mesmo aparelho: B não vê dados de A e a fila de A não é aplicada na conta de B", async () => {
  test.setTimeout(120000);
  // B entra no mesmo navegador
  expect((await page.request.post(`${APP}/api/auth/login`, { data: B, headers: H })).ok()).toBe(true);
  await push(ctx.request, [{ op: "create", kind: "note", text: "Dado da conta B", client_id: "sessao-b-1" }]);
  await page.goto("/biblioteca");
  await expect.poll(async () => meta(page, "account"), { timeout: 30000 }).toBe(idB);
  await expect.poll(async () => ((await idbAll(page, "items")) as { title?: string }[]).map((i) => i.title), { timeout: 30000 }).toContain("Dado da conta B");
  const locais = ((await idbAll(page, "items")) as { title?: string }[]).map((i) => i.title || "");
  expect(locais.some((t) => t.includes("Segredo da conta A"))).toBe(false);
  await page.waitForTimeout(3000); // dá tempo de qualquer envio indevido acontecer
  expect(await titulos(ctx.request)).not.toContain("Pendente de A feita sem conexão");
  // a pendência de A continua guardada (não foi apagada em silêncio) e não aparece para B
  const fila = await idbAll(page, "outbox");
  expect(fila.filter((o) => o.account === idA)).toHaveLength(1);
  expect(await page.evaluate(() => (document.querySelector(".offline-bar")?.textContent || ""))).not.toContain("aguardando envio");
});

test("quando A volta, a pendência dela é enviada para a conta dela", async () => {
  test.setTimeout(120000);
  await ctx.request.post("/api/auth/logout", { headers: H });
  expect((await page.request.post(`${APP}/api/auth/login`, { data: A, headers: H })).ok()).toBe(true);
  await page.goto("/biblioteca");
  await expect.poll(async () => titulos(ctx.request), { timeout: 40000 }).toContain("Pendente de A feita sem conexão");
  await expect.poll(async () => (await idbAll(page, "outbox")).length, { timeout: 20000 }).toBe(0);
  await expect.poll(async () => meta(page, "account")).toBe(idA);
  const locais = ((await idbAll(page, "items")) as { title?: string }[]).map((i) => i.title || "");
  expect(locais.some((t) => t.includes("Dado da conta B"))).toBe(false);
});

test("caches do app guardam só o casco da página: nenhum dado da conta fica no cache do service worker", async () => {
  await page.goto("/biblioteca");
  await page.waitForTimeout(2500);
  const achou = await page.evaluate(async () => {
    const out: string[] = [];
    for (const k of await caches.keys()) {
      const c = await caches.open(k);
      for (const req of await c.keys()) {
        const txt = await (await c.match(req))!.clone().text().catch(() => "");
        if (/Segredo da conta A|Pendente de A|Dado da conta B|sync-a@exemplo|sync-b@exemplo/.test(txt)) out.push(k + " " + req.url);
      }
    }
    return out;
  });
  expect(achou).toEqual([]);
});

test("Sair com alteração não enviada pede confirmação; cancelar mantém tudo, confirmar apaga só o que é desta conta", async () => {
  test.setTimeout(120000);
  await page.goto("/configuracoes#conta");
  await page.waitForTimeout(2500);
  await page.route("**/api/sync/push", (r) => r.fulfill({ status: 503, json: { error: "indisponível" } })); // envio não consegue passar
  await idbAdd(page, "outbox", [
    { op: "create", kind: "note", text: "Não enviada antes de sair", client_id: "sessao-sair-1", at: Date.now(), account: idA, tries: 0 },
    { op: "create", kind: "note", text: "Pendência de OUTRA conta", client_id: "sessao-sair-2", at: Date.now(), account: idB, tries: 0 },
  ]);
  await page.getByRole("button", { name: "Sair" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByText("Há alterações que ainda não foram enviadas")).toBeVisible();
  await dlg.getByRole("button", { name: "Cancelar" }).click();
  expect((await ctx.request.get("/api/auth/me")).status()).toBe(200);
  expect((await idbAll(page, "outbox")).length).toBeGreaterThanOrEqual(2);
  await page.getByRole("button", { name: "Sair" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Sair e descartar" }).click();
  await expect.poll(async () => (await ctx.request.get("/api/auth/me")).status(), { timeout: 20000 }).toBe(401);
  await expect.poll(async () => (await idbAll(page, "items")).length, { timeout: 15000 }).toBe(0);
  const fila = await idbAll(page, "outbox");
  expect(fila.map((o) => o.text)).toEqual(["Pendência de OUTRA conta"]); // a fila de B (outra conta) não é tocada por A
  await page.unroute("**/api/sync/push");
});
