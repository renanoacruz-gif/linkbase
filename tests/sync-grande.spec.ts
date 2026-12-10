import { execSync } from "node:child_process";
import { test, expect, request as pwRequest, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";

// BE-02 — sincronização de bibliotecas grandes: paginação por cursor (updated_at, id), sem pular nem repetir linhas com o mesmo
// carimbo, e cliente que só avança o `since` quando todas as páginas chegaram. Dados 100% sintéticos, inseridos por SQL no banco de teste.
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const H = { origin: APP };
const ADMIN = { email: "renan@exemplo.com", password: "senha-forte-123" };
const G = { email: "sync-grande@exemplo.com", password: "senha-forte-123", name: "Sync Grande" };
const DB = process.env.SYNC_TEST_DB || "linkbase_sync";
const psql = (q: string) => execSync(`su postgres -c "psql -d ${DB} -Atq"`, { input: q, encoding: "utf8", maxBuffer: 1 << 26 }).trim();

test.describe.configure({ mode: "default" });
let uid: string;
let api: APIRequestContext;
let ctx: BrowserContext;
let page: Page;

test.beforeAll(async ({ browser }) => {
  try { psql("delete from rate_limits"); } catch {}
  const adm = await pwRequest.newContext({ baseURL: APP });
  expect((await adm.post("/api/auth/login", { data: ADMIN, headers: H })).ok()).toBe(true);
  const tmp = await pwRequest.newContext({ baseURL: APP });
  if (!(await tmp.post("/api/auth/login", { data: G, headers: H })).ok()) {
    const inv = await (await adm.post("/api/admin/invites", { data: { email: G.email, days: 1 }, headers: H })).json();
    expect((await tmp.post("/api/auth/register", { data: { ...G, invite: inv.token }, headers: H })).status()).toBe(201);
  }
  await tmp.dispose();
  ctx = await browser.newContext();
  page = await ctx.newPage();
  const login = await page.request.post(`${APP}/api/auth/login`, { data: G, headers: H });
  uid = (await login.json()).user.id;
  expect((await adm.patch(`/api/admin/users/${uid}/plan`, { data: { plan: "pro" }, headers: H })).ok()).toBe(true);
  await adm.dispose();
  api = ctx.request;
});
test.afterAll(async () => {
  try { psql(`delete from items where user_id = '${uid}'; delete from collections where user_id = '${uid}'`); } catch {}
  await ctx?.close();
});

// Insere n itens sintéticos com poucos carimbos distintos (muitos empates em updated_at, o pior caso para paginação) e alguns excluídos.
function semear(n: number) {
  psql(`delete from collections where user_id = '${uid}'; delete from items where user_id = '${uid}';
    insert into items (user_id, seq, kind, title, notes, updated_at, deleted_at)
    select '${uid}', g, 'note', 'sintético ' || g, 'nota sintética ' || g, timestamptz '2026-01-01 00:00:00+00' + ((g % 7) * interval '1 second') + ((g % 3) * interval '1 microsecond'),
           case when g % 50 = 0 then now() else null end from generate_series(1, ${n}) g;`);
}

type Pg = { items: { id: string }[]; collections: { id: string }[]; collectionItems: { collection_id: string; item_id: string }[]; has_more: boolean; next: string | null; links_next: string | null };
async function varrer(limit: number) {
  const ids: string[] = [], cols: string[] = [], links: string[] = [];
  let next: string | null = null, linksNext: string | null = null, linksFeitos = false, paginas = 0;
  do {
    const q: string = `/api/sync?since=1970-01-01T00:00:00Z&limit=${limit}${next ? `&cursor=${next}` : ""}${linksFeitos ? "&links=none" : linksNext ? `&links_after=${encodeURIComponent(linksNext)}` : ""}`;
    const d = (await (await api.get(q)).json()) as Pg;
    ids.push(...d.items.map((i) => i.id));
    cols.push(...d.collections.map((c) => c.id));
    links.push(...d.collectionItems.map((l) => l.collection_id + "|" + l.item_id));
    next = d.next ?? next;
    linksNext = d.links_next;
    if (!linksNext) linksFeitos = true;
    paginas++;
    if (!d.has_more) break;
    expect(paginas).toBeLessThan(100);
  } while (true);
  return { ids, cols, links, paginas };
}

for (const n of [4999, 5000, 5001, 12000]) {
  test(`${n} itens: todas as páginas juntas trazem ${n} itens, sem repetir nem pular`, async () => {
    test.setTimeout(120000);
    semear(n);
    const r = await varrer(1000);
    expect(r.ids.length).toBe(n);
    expect(new Set(r.ids).size).toBe(n);
    expect(r.paginas).toBe(Math.ceil(n / 1000));
    // com o teto antigo (limit=5000) o excedente chegaria só pelo cursor
    const g = await varrer(5000);
    expect(g.ids.length).toBe(n);
    expect(new Set(g.ids).size).toBe(n);
    expect(g.paginas).toBe(n > 5000 ? Math.ceil(n / 5000) : 1);
  });
}

test("sem limit (cliente antigo): teto de 5000 continua, mas agora avisa has_more e next em vez de truncar em silêncio", async () => {
  semear(5001);
  const d = (await (await api.get("/api/sync?since=1970-01-01T00:00:00Z")).json()) as Pg;
  expect(d.items.length).toBe(5000);
  expect(d.has_more).toBe(true);
  expect(d.next).toBeTruthy();
});

test("coleções e vínculos também paginam; cursor inválido é recusado", async () => {
  semear(40);
  psql(`insert into collections (user_id, name, updated_at) select '${uid}', 'col ' || g, timestamptz '2026-01-01 00:00:00+00' from generate_series(1, 30) g;
        insert into collection_items (collection_id, item_id) select c.id, i.id from collections c join lateral (select id from items where user_id = '${uid}' order by seq limit 5) i on true where c.user_id = '${uid}';`);
  const r = await varrer(10);
  expect(r.cols.length).toBe(30);
  expect(new Set(r.cols).size).toBe(30);
  expect(r.links.length).toBe(150);
  expect(new Set(r.links).size).toBe(150);
  expect((await api.get("/api/sync?since=1970-01-01T00:00:00Z&cursor=lixo")).status()).toBe(400);
});

const idbCount = (p: Page, store: string) =>
  p.evaluate((s) => new Promise<number>((res) => { const r = indexedDB.open("linkbase"); r.onupgradeneeded = () => r.transaction!.abort(); r.onerror = () => res(-1); r.onsuccess = () => { const db = r.result; if (!db.objectStoreNames.contains(s)) return res(-1); const q = db.transaction(s).objectStore(s).count(); q.onsuccess = () => { db.close(); res(q.result); }; }; }), store);
const idbMeta = (p: Page, key: string) =>
  p.evaluate((k) => new Promise<unknown>((res) => { const r = indexedDB.open("linkbase"); r.onupgradeneeded = () => r.transaction!.abort(); r.onerror = () => res(undefined); r.onsuccess = () => { const db = r.result; if (!db.objectStoreNames.contains("meta")) return res(undefined); const q = db.transaction("meta").objectStore("meta").get(k); q.onsuccess = () => { db.close(); res(q.result?.value); }; }; }), key);

test("cliente: 12.000 itens chegam ao IndexedDB; conexão que cai no meio retoma do cursor sem truncar", async () => {
  test.setTimeout(180000);
  semear(12000);
  const vivos = 12000 - 240; // 1 a cada 50 foi excluído e não entra no espelho
  let chamadas = 0;
  await page.route("**/api/sync?*", (r) => {
    chamadas++;
    // a 4ª página falha (queda de rede); as demais passam
    return chamadas === 4 ? r.abort("failed") : r.continue();
  });
  await page.goto("/");
  // interrompido: o since NÃO avançou e o cursor ficou salvo
  await expect.poll(() => idbMeta(page, "cursor"), { timeout: 60000 }).toBeTruthy();
  expect(await idbMeta(page, "since")).toBeFalsy();
  const parcial = await idbCount(page, "items");
  expect(parcial).toBeGreaterThan(0);
  expect(parcial).toBeLessThan(vivos);
  // volta a conexão: continua do cursor (não recomeça) e fecha tudo
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(() => idbCount(page, "items"), { timeout: 90000 }).toBe(vivos);
  await expect.poll(() => idbMeta(page, "cursor"), { timeout: 30000 }).toBeFalsy();
  expect(await idbMeta(page, "since")).toBeTruthy();
  expect(chamadas).toBeLessThanOrEqual(4 + 12 + 2); // 12 páginas de 1000 no total + a que falhou: não recomeçou do zero
  await page.unroute("**/api/sync?*");
});
