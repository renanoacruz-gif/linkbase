import { test, expect, type Page } from "@playwright/test";
import { connect, dropUser, ensureUser, seedItems, SEED_PASSWORD, type Db } from "./helpers/biblioteca-seed";

// Navegação com contexto (celular): aba acesa na Ficha, Voltar no cabeçalho, aba que lembra filtros, Caixa de entrada com selo, Buscar no fim da barra e toque na aba ativa.
// Conta própria com dados 100% sintéticos (criada e removida pelo teste). Requer DATABASE_URL do servidor sob teste e ALLOW_SIGNUP=false.
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const EMAIL = "nav-contexto@exemplo.com";
test.skip(!process.env.DATABASE_URL, "defina DATABASE_URL (banco do servidor sob teste)");

let db: Db;
const ip = () => `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

test.beforeAll(async () => {
  db = connect();
  const id = await ensureUser(db, EMAIL);
  await db`delete from rate_limits where key like 'login%'`;
  await seedItems(db, id, 120);
  await db`update items set completeness = 'incompleto' where user_id = ${id} and seq in (1, 2, 3)`;
});
test.afterAll(async () => {
  await dropUser(db, EMAIL);
  await db.end();
});

async function abrir(browser: import("@playwright/test").Browser, mobile: boolean) {
  const ctx = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 768 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: "block", extraHTTPHeaders: { "x-forwarded-for": ip() } });
  const r = await ctx.request.post(`${APP}/api/auth/login`, { data: { email: EMAIL, password: SEED_PASSWORD }, headers: { origin: APP } });
  expect(r.ok(), await r.text()).toBeTruthy();
  return ctx;
}
async function fichaUrl(ctx: import("@playwright/test").BrowserContext) {
  const r = await ctx.request.get(`${APP}/api/items?limit=1`);
  expect(r.ok()).toBeTruthy();
  return `/ficha?id=${(await r.json()).items[0].id}`;
}
const tab = (p: Page, nome: string) => p.locator(".tabbar").getByRole("link", { name: nome });

test("celular: Ficha mantém a aba de origem acesa, Voltar no cabeçalho e aba lembra os filtros", async ({ browser }) => {
  const ctx = await abrir(browser, true);
  const p = await ctx.newPage();
  await p.goto("/biblioteca?cat=ia");
  const primeiro = p.locator('a[href^="/ficha?id="], .irow').first();
  await expect(primeiro).toBeVisible();
  await primeiro.click();
  await expect(p).toHaveURL(/\/ficha\?id=/);

  // aba da seção de origem acesa (aria-current=true: é a seção, não a página)
  await expect(tab(p, "Biblioteca")).toHaveAttribute("aria-current", "true");
  await expect(tab(p, "Início")).not.toHaveAttribute("aria-current", /.+/);

  // Voltar no cabeçalho (celular) nomeando o destino; o botão do corpo fica oculto
  const voltar = p.locator(".toolbar").getByRole("button", { name: "Voltar para Biblioteca" });
  await expect(voltar).toBeVisible();
  await expect(p.locator("main").getByRole("button", { name: /Voltar/ })).toBeHidden();
  const box = await voltar.boundingBox();
  expect(box!.height, "alvo de toque ≥ 44px").toBeGreaterThanOrEqual(44);

  await voltar.click();
  await expect(p).toHaveURL(/\/biblioteca\?cat=ia/);

  // sai para outra aba e volta: Biblioteca reabre com o filtro
  await tab(p, "Assistente").click();
  await expect(p).toHaveURL(/\/assistente/);
  await expect(tab(p, "Biblioteca")).toHaveAttribute("href", /\/biblioteca\?cat=ia/);
  await tab(p, "Biblioteca").click();
  await expect(p).toHaveURL(/\/biblioteca\?cat=ia/);
  await expect(tab(p, "Biblioteca")).toHaveAttribute("aria-current", "page");

  // Buscar e Assistente nunca guardam a query (não refazem busca/pergunta sozinhos)
  await p.goto("/buscar?q=teste");
  await tab(p, "Início").click();
  await expect(tab(p, "Buscar")).toHaveAttribute("href", "/buscar");
  await ctx.close();
});

test("celular: link direto para a Ficha cai na Biblioteca e acende a aba", async ({ browser }) => {
  const ctx = await abrir(browser, true);
  const p = await ctx.newPage();
  const q = await ctx.newPage(); // aba nova = sessão nova, sem origem
  await q.goto(await fichaUrl(ctx));
  await expect(tab(q, "Biblioteca")).toHaveAttribute("aria-current", "true");
  await q.locator(".toolbar").getByRole("button", { name: "Voltar para Biblioteca" }).click();
  await expect(q).toHaveURL(/\/biblioteca$/);
  await ctx.close();
});

test("celular: Caixa de entrada é aba com selo, Buscar fica no fim da barra e toque na aba ativa leva ao topo", async ({ browser }) => {
  const ctx = await abrir(browser, true);
  const p = await ctx.newPage();
  await p.goto("/biblioteca");
  const entrada = tab(p, "Entrada");
  await expect(entrada).toHaveAccessibleName("Entrada, 3 pendentes");
  await expect(entrada.locator(".count")).toHaveText("3");
  await expect(p.locator(".toolbar").getByRole("button", { name: "Menu" })).toHaveAccessibleName("Menu");

  // HIG: busca separada, no fim (direita) da barra
  const buscar = tab(p, "Buscar");
  const bb = await buscar.boundingBox(), pill = await p.locator(".tabbar .pill").boundingBox();
  expect(bb!.x).toBeGreaterThan(pill!.x + pill!.width);
  expect(bb!.height, "alvo de toque ≥ 44px").toBeGreaterThanOrEqual(44);

  await p.evaluate(() => window.scrollTo(0, 900));
  await expect.poll(() => p.evaluate(() => window.scrollY)).toBeGreaterThan(300);
  await tab(p, "Biblioteca").click();
  await expect.poll(() => p.evaluate(() => window.scrollY)).toBeLessThan(5);
  await expect(p).toHaveURL(/\/biblioteca$/);
  await ctx.close();
});

test("celular: Buscar lembra as buscas recentes só neste aparelho e Limpar apaga", async ({ browser }) => {
  const ctx = await abrir(browser, true);
  const p = await ctx.newPage();
  await p.goto("/buscar?q=busca-recente-xyz");
  await expect.poll(() => p.evaluate(() => localStorage.getItem("lb.recent-searches"))).toContain("busca-recente-xyz");
  await p.goto("/buscar");
  const recente = p.locator(".mini", { hasText: "busca-recente-xyz" });
  await expect(recente).toBeVisible();
  await p.getByRole("button", { name: "Limpar", exact: true }).click();
  await expect(recente).toHaveCount(0);
  expect(await p.evaluate(() => localStorage.getItem("lb.recent-searches"))).toBeNull();
  await ctx.close();
});

test("celular: excluir na Ficha não pergunta, vai para a Lixeira e oferece Desfazer", async ({ browser }) => {
  const ctx = await abrir(browser, true);
  const p = await ctx.newPage();
  const url = await fichaUrl(ctx);
  const id = new URL(url, APP).searchParams.get("id")!;
  await p.goto("/biblioteca");
  await p.goto(url);
  await p.getByRole("button", { name: "Mais ações" }).click();
  await expect(p.getByRole("menuitem", { name: "Compartilhar" })).toBeVisible();
  await p.getByRole("menuitem", { name: "Excluir" }).click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  const item = async () => (await (await ctx.request.get(`${APP}/api/items/${id}`)).json()).item;
  await expect.poll(async () => (await item()).deleted_at).not.toBeNull();
  await expect(p).toHaveURL(/\/biblioteca/); // volta à origem sem recarregar: o aviso continua na tela
  await p.getByRole("button", { name: "Desfazer" }).click();
  await expect.poll(async () => (await item()).deleted_at).toBeNull();
  await ctx.close();
});

test("desktop: Voltar fica no corpo da Ficha e a barra lateral acende a origem", async ({ browser }) => {
  const ctx = await abrir(browser, false);
  const p = await ctx.newPage();
  await p.goto("/biblioteca");
  await p.goto(await fichaUrl(ctx));
  await expect(p.locator("main").getByRole("button", { name: /Voltar/ })).toBeVisible();
  await expect(p.locator(".toolbar .back")).toBeHidden();
  await expect(p.locator(".side .nav").getByRole("link", { name: /Biblioteca/ })).toHaveAttribute("aria-current", "true");
  await ctx.close();
});
