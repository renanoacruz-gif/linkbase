import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";
import { connect, dropUser, ensureUser, seedCollection, seedItems, SEED_PASSWORD, type Db } from "./helpers/biblioteca-seed";

// BE-01: a Biblioteca precisa alcançar TODOS os itens, sem duplicar nem omitir, em qualquer ordenação/filtro.
// Usa conta própria (criada direto no Postgres; removida no fim) e dados 100% sintéticos, com muitos empates de data/título.
// Requer DATABASE_URL (o mesmo banco do servidor sob teste) e ALLOW_SIGNUP=false.
// CI: bases de 199/200/201/500. Bases grandes (1.000/5.000/10.000): PAG_GRANDE=1 npx playwright test tests/paginacao-biblioteca.spec.ts
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const EMAIL = "paginacao-teste@exemplo.com";
const GRANDE = process.env.PAG_GRANDE === "1";
const SIZES = (process.env.PAG_SIZES ? process.env.PAG_SIZES.split(",").map(Number) : GRANDE ? [1000, 5000, 10000] : [199, 200, 201, 500]).filter(Boolean);
test.skip(!process.env.DATABASE_URL, "defina DATABASE_URL (banco do servidor sob teste)");

let db: Db;
let api: APIRequestContext;
let userId = "";
const ip = () => `10.7.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

const SORTS: Record<string, string> = {
  recent: "added_at desc, seq desc",
  oldest: "added_at asc, seq asc",
  updated: "updated_at desc, seq desc",
  priority: "priority desc, added_at desc, seq desc",
  title: "(title is null), coalesce(lower(title),''), seq",
};
const FILTERS: [string, string, string][] = [
  ["sem filtro", "", "true"],
  ["favoritos", "fav=1", "favorite"],
  ["categoria", "cat=ia", "'ia' = any(categories)"],
  ["tipo", "type=site,github", "content_type in ('site','github')"],
  ["status pessoal", "personal=em_uso", "personal_status = 'em_uso'"],
  ["status do link", "link=quebrado", "link_status = 'quebrado'"],
  ["combinado", "cat=dev&fav=1&type=site", "'dev' = any(categories) and favorite and content_type = 'site'"],
];

type Walk = { ids: string[]; total: number; ms: number[]; pages: number };
async function walk(qs: string, page: number, mode: "cursor" | "offset" = "cursor"): Promise<Walk> {
  const ids: string[] = [], ms: number[] = [];
  let total = -1, cursor: string | null = null, offset = 0;
  for (let guard = 0; guard < 2000; guard++) {
    const p = new URLSearchParams(qs);
    p.set("limit", String(page));
    if (mode === "cursor" && cursor) p.set("cursor", cursor);
    else if (offset) p.set("offset", String(offset));
    const t0 = Date.now();
    const r = await api.get(`/api/items?${p}`);
    ms.push(Date.now() - t0);
    expect(r.status(), await r.text()).toBe(200);
    const j = await r.json();
    total = j.total;
    ids.push(...j.items.map((i: { id: string }) => i.id));
    if (!j.items.length) break;
    cursor = j.next_cursor || null;
    offset += j.items.length;
    if (ids.length >= total) break;
  }
  return { ids, total, ms, pages: ms.length };
}
const pct = (a: number[], q: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))] ?? 0;
const expected = async (where: string, order: string) =>
  (await db.unsafe(`select id from items where user_id = '${userId}' and deleted_at is null and ${where} order by ${order}`)).map((r) => r.id as string);

test.beforeAll(async () => {
  db = connect();
  userId = await ensureUser(db, EMAIL);
  // falhas reiniciam o worker e refazem o login: não deixa o limite de tentativas (8/10 min) derrubar a execução
  await db`delete from rate_limits where key like 'login%'`;
  api = await pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { origin: APP, "x-forwarded-for": ip() } });
  const r = await api.post("/api/auth/login", { data: { email: EMAIL, password: SEED_PASSWORD } });
  expect(r.ok(), await r.text()).toBeTruthy();
});
test.afterAll(async () => {
  if (process.env.PAG_KEEP !== "1") await dropUser(db, EMAIL);
  await db.end();
  await api?.dispose();
});

for (const n of SIZES) {
  test.describe(`base de ${n} itens`, () => {
    test.beforeAll(async () => { await seedItems(db, userId, n); });

    test(`API: todas as ordenações e filtros alcançam todos os itens, sem duplicar nem omitir (${n})`, async () => {
      test.setTimeout(900_000);
      const page = n <= 1000 ? 60 : 200;
      const times: number[] = [];
      const sorts = n > 1000 ? ["recent", "title", "priority"] : Object.keys(SORTS);
      const filters = n > 1000 ? FILTERS.filter(([nome]) => ["sem filtro", "favoritos", "combinado"].includes(nome)) : FILTERS;
      for (const sort of sorts) for (const [nome, qs, where] of filters) {
        const w = await walk(`sort=${sort}${qs ? "&" + qs : ""}`, page);
        times.push(...w.ms);
        const exp = await expected(where, SORTS[sort]);
        const uniq = new Set(w.ids);
        const ctx = `sort=${sort} filtro=${nome}`;
        expect(w.total, `${ctx}: total`).toBe(exp.length);
        expect(uniq.size, `${ctx}: duplicados`).toBe(w.ids.length);
        expect(w.ids.length, `${ctx}: alcançados`).toBe(exp.length);
        expect(w.ids, `${ctx}: ordem determinística`).toEqual(exp);
      }
      const d = `n=${n} página=${page} p50=${pct(times, 0.5)}ms p95=${pct(times, 0.95)}ms máx=${Math.max(...times)}ms requisições=${times.length}`;
      test.info().annotations.push({ type: "tempo por página", description: d });
      console.log("[tempo por página]", d);
    });

    test(`API: paginação por offset também é determinística (${n})`, async () => {
      test.setTimeout(600_000);
      for (const sort of ["recent", "title", "updated"]) {
        const w = await walk(`sort=${sort}`, 60, "offset");
        const exp = await expected("true", SORTS[sort]);
        expect(new Set(w.ids).size, `sort=${sort}: duplicados`).toBe(w.ids.length);
        expect(w.ids, `sort=${sort}`).toEqual(exp);
      }
    });

    test(`API: limit acima do teto é limitado e a resposta informa o limite efetivo (${n})`, async () => {
      const j = await (await api.get("/api/items?limit=500")).json();
      expect(j.items.length).toBe(Math.min(n, 200));
      expect(j.total).toBe(n);
      expect(j.limit).toBe(200);
      expect((await api.get("/api/items?limit=-5&offset=-3")).status()).toBe(200);
    });

    test(`API: busca (q) devolve "mais resultados" sem repetir (${n})`, async () => {
      const ids: string[] = [];
      let total = 0;
      for (let off = 0; off < 400; off += 40) {
        const j = await (await api.get(`/api/items?q=automacao&limit=40&offset=${off}`)).json();
        total = j.total;
        ids.push(...j.items.map((i: { id: string }) => i.id));
        if (!j.items.length) break;
      }
      const matches = Math.floor(n / 5); // itens com "automação" no resumo
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.length).toBe(Math.min(matches, 200)); // teto de candidatos da busca = 200 (informado como capped)
      expect(total).toBe(ids.length);
      const s = await (await api.get("/api/search?q=automacao&limit=60&offset=60")).json();
      expect(s.results.length).toBe(Math.max(0, Math.min(matches, 200) - 60) > 60 ? 60 : Math.max(0, Math.min(matches, 200) - 60));
    });

    test(`UI: "Carregar mais" chega a todos os itens e mostra "N de total" (${n})`, async ({ browser }) => {
      test.setTimeout(300_000);
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, storageState: await api.storageState() });
      const p = await ctx.newPage();
      const t0 = Date.now();
      await p.goto("/biblioteca");
      const rows = p.locator(".list-pane .irow[data-id]");
      await expect(rows.first()).toBeVisible();
      const more = p.getByRole("button", { name: /Carregar mais/ });
      let clicks = 0;
      while (await more.count()) {
        const before = await rows.count();
        await more.click();
        await expect.poll(async () => rows.count(), { timeout: 20_000 }).toBeGreaterThan(before);
        if (++clicks > 400) throw new Error("Carregar mais não termina");
      }
      await expect(rows).toHaveCount(n);
      await expect(p.locator(".page-head .sub")).toContainText(new RegExp(`^${n} referência`));
      const ids = await rows.evaluateAll((els) => els.map((e) => e.getAttribute("data-id")));
      expect(new Set(ids).size).toBe(n);
      if (n >= 1000) {
        const dom = await p.evaluate(() => ({ nos: document.querySelectorAll("*").length, heap: (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0 }));
        const d = `n=${n} nós=${dom.nos} heapJS=${Math.round(dom.heap / 1e6)}MB cliques=${clicks} tempo=${Math.round((Date.now() - t0) / 1000)}s`;
        test.info().annotations.push({ type: "custo de DOM", description: d });
        console.log("[custo de DOM]", d);
      }
      await ctx.close();
    });

    test(`UI: cabeçalho mostra "N de total" enquanto há mais para carregar (${n})`, async ({ browser }) => {
      test.skip(n <= 80, "tudo cabe na primeira página");
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, storageState: await api.storageState() });
      const p = await ctx.newPage();
      await p.goto("/biblioteca");
      await expect(p.locator(".page-head .sub")).toContainText(new RegExp(`^80 de ${n} referência`));
      await p.getByRole("button", { name: /Carregar mais/ }).click();
      await expect(p.locator(".page-head .sub")).toContainText(new RegExp(`^${Math.min(160, n)}( de ${n})? referência`));
      await ctx.close();
    });

    test(`UI: ordenar e filtrar na Biblioteca grande reinicia a lista e continua completa (${n})`, async ({ browser }) => {
      test.setTimeout(300_000);
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, storageState: await api.storageState() });
      const p = await ctx.newPage();
      await p.goto("/biblioteca?fav=1");
      const favTotal = Math.floor(n / 7);
      const rows = p.locator(".list-pane .irow[data-id]");
      await p.getByLabel("Ordenar").selectOption("title");
      await expect(p.locator(".page-head .sub")).toContainText(new RegExp(`${favTotal} referência`));
      const more = p.getByRole("button", { name: /Carregar mais/ });
      while (await more.count()) { const b = await rows.count(); await more.click(); await expect.poll(async () => rows.count()).toBeGreaterThan(b); }
      await expect(rows).toHaveCount(favTotal);
      await ctx.close();
    });

    test(`UI: coleção com ${Math.min(n, 350)} itens mostra todos (${n})`, async ({ browser }) => {
      test.setTimeout(300_000);
      const total = Math.min(n, 350);
      const id = await seedCollection(db, userId, `Coleção sintética ${n}`, total);
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, storageState: await api.storageState() });
      const p = await ctx.newPage();
      await p.goto(`/colecoes?id=${id}`);
      const rows = p.locator(".content .irow[data-id]");
      await expect(rows.first()).toBeVisible();
      const more = p.getByRole("button", { name: /Carregar mais/ });
      while (await more.count()) { const b = await rows.count(); await more.click(); await expect.poll(async () => rows.count()).toBeGreaterThan(b); }
      await expect(rows).toHaveCount(total);
      await expect(p.locator(".page-head .sub")).toContainText(`${total} referência(s)`);
      await ctx.close();
    });
  });
}

test("estabilidade: itens adicionados e removidos entre páginas não duplicam nem omitem o que já era alcançável", async () => {
  await seedItems(db, userId, 500);
  const p = new URLSearchParams({ sort: "recent", limit: "100" });
  const seen: string[] = [];
  let cursor: string | null = null;
  const base = new Set((await expected("true", SORTS.recent)));
  for (let i = 0; i < 20; i++) {
    const q = new URLSearchParams(p);
    if (cursor) q.set("cursor", cursor);
    const j = await (await api.get(`/api/items?${q}`)).json();
    seen.push(...j.items.map((x: { id: string }) => x.id));
    if (i === 0) {
      // entre a 1ª e a 2ª página: entram 3 itens novos no topo e saem 2 itens já exibidos
      await db`insert into items (user_id, seq, kind, title, added_at) select ${userId}, 1000 + g, 'note', 'novo ' || g, now() from generate_series(1, 3) g`;
      await db`update items set deleted_at = now() where id = any(${seen.slice(0, 2)})`;
    }
    cursor = j.next_cursor || null;
    if (!cursor || !j.items.length) break;
  }
  expect(new Set(seen).size, "sem duplicados").toBe(seen.length);
  const gone = new Set(seen.slice(0, 2));
  const missing = [...base].filter((id) => !seen.includes(id) && !gone.has(id));
  expect(missing, "nenhum item pré-existente omitido").toEqual([]);
});
