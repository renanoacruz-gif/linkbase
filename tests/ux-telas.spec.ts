import { test, expect } from "@playwright/test";

// Roda depois do e2e.spec (usa a conta e as referências que ele cria no mesmo banco).
const USER = { email: "renan@exemplo.com", password: "senha-forte-123" };
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";

test("celular: botão + só onde adicionar faz sentido; Configurações por seção; Ficha com menu Mais ações", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const login = await ctx.request.post(`${APP}/api/auth/login`, { data: USER, headers: { origin: APP } });
  expect(login.ok()).toBeTruthy();
  const first = (await (await ctx.request.get(`${APP}/api/items?limit=1`)).json()).items[0];
  expect(first, "precisa de ao menos uma referência (rode depois do e2e.spec)").toBeTruthy();
  const p = await ctx.newPage();
  const fab = p.getByRole("button", { name: "Adicionar link ou nota" });

  await p.goto("/biblioteca");
  await expect(fab).toBeVisible();
  await p.goto("/configuracoes");
  await expect(fab).toHaveCount(0);
  await expect(p.locator("details[data-sec][open]")).toHaveCount(1);
  await p.getByRole("link", { name: "Privacidade" }).click();
  await expect(p.locator("details#privacidade")).toHaveAttribute("open", "");
  await p.goto("/configuracoes#plano");
  await expect(p.locator("details#plano")).toHaveAttribute("open", "");

  await p.goto(`/ficha?id=${first.id}`);
  await expect(fab).toHaveCount(0);
  await p.getByRole("button", { name: "Mais ações" }).click();
  await expect(p.getByRole("menuitem", { name: "Reanalisar" })).toBeVisible();
  await expect(p.getByRole("menuitem", { name: "Excluir" })).toBeVisible();
  await p.keyboard.press("Escape");
  await expect(p.getByRole("menu")).toHaveCount(0);

  const desk = await browser.newPage({ viewport: { width: 1366, height: 800 }, storageState: await ctx.storageState() });
  await desk.goto("/configuracoes");
  await expect(desk.locator("details[data-sec]:not([open])")).toHaveCount(0);
  await ctx.close(); await desk.close();
});

test("Biblioteca: título provisório sem protocolo; Ficha não repete o resumo em 'O que faz'", async ({ page }) => {
  const login = await page.request.post(`${APP}/api/auth/login`, { data: USER, headers: { origin: APP } });
  expect(login.ok()).toBeTruthy();
  const list = (await (await page.request.get(`${APP}/api/items?limit=50`)).json()).items as { id: string; url: string | null; title: string | null; summary: string | null; what_it_does: string | null }[];
  const semTitulo = list.find((i) => !i.title && i.url);
  expect(semTitulo, "precisa de uma referência sem título (fixture /gone)").toBeTruthy();
  await page.goto("/biblioteca");
  await expect(page.getByText(semTitulo!.url!.replace(/^https?:\/\//, ""), { exact: true }).first()).toBeVisible();
  await expect(page.getByText(semTitulo!.url!, { exact: true })).toHaveCount(0);
  await expect(page.getByPlaceholder("Filtrar nesta lista")).toBeVisible();
  const igual = list.find((i) => i.summary && i.summary === i.what_it_does);
  if (igual) {
    await page.goto(`/ficha?id=${igual.id}`);
    await expect(page.getByText("O que faz", { exact: true })).toHaveCount(0);
  }
});

test("celular: Menu abre todas as seções fora da barra inferior; Biblioteca sem chips e com ajuda '?'", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const login = await ctx.request.post(`${APP}/api/auth/login`, { data: USER, headers: { origin: APP } });
  expect(login.ok()).toBeTruthy();
  const p = await ctx.newPage();
  await p.goto("/biblioteca");
  await expect(p.locator(".chips.scroll")).toHaveCount(0);
  await expect(p.getByRole("link", { name: "Como usar o LinkBase" })).toBeVisible();
  await p.getByRole("button", { name: "Menu" }).click();
  const dlg = p.getByRole("dialog", { name: "Menu" });
  for (const n of ["Caixa de entrada", "Coleções", "Prompts", "Mapa de conhecimento", "Importar", "Meu uso", "Lixeira", "Configurações", "Como usar"]) {
    await expect(dlg.getByRole("link", { name: n })).toBeVisible();
  }
  await dlg.getByRole("link", { name: "Coleções" }).click();
  await expect(p).toHaveURL(/\/colecoes/);
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await ctx.close();
});

test("celular: Mapa começa com a legenda recolhida; Ficha guarda Coleção/Projeto/Editar em 'Mais ações'", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const login = await ctx.request.post(`${APP}/api/auth/login`, { data: USER, headers: { origin: APP } });
  expect(login.ok()).toBeTruthy();
  const first = (await (await ctx.request.get(`${APP}/api/items?limit=1`)).json()).items[0];
  const p = await ctx.newPage();
  await p.goto("/mapa");
  await expect(p.getByLabel("Destacar nós")).toBeHidden();
  await p.getByRole("button", { name: "Legenda e filtros" }).click();
  await expect(p.getByLabel("Destacar nós")).toBeVisible();
  await p.getByRole("button", { name: "Recolher" }).click();
  await expect(p.getByLabel("Destacar nós")).toBeHidden();

  await p.goto(`/ficha?id=${first.id}`);
  await expect(p.getByRole("button", { name: "Coleção", exact: true })).toBeHidden();
  await p.getByRole("button", { name: "Mais ações" }).click();
  for (const n of ["Coleção", "Projeto", "Editar"]) await expect(p.getByRole("menuitem", { name: n })).toBeVisible();
  await ctx.close();
});

test("Mapa em forma de cérebro: tudo parte do nome do usuário da conta", async ({ page }) => {
  const login = await page.request.post(`${APP}/api/auth/login`, { data: USER, headers: { origin: APP } });
  expect(login.ok()).toBeTruthy();
  const nome = ((await (await page.request.get(`${APP}/api/auth/me`)).json()).user.name as string) || "";
  const erros: string[] = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.goto("/mapa");
  const cv = page.getByRole("img", { name: /em forma de cérebro/i });
  await expect(cv).toBeVisible();
  if (nome) await expect(cv).toHaveAttribute("aria-label", new RegExp(`tudo parte de ${nome}`, "i"));
  await expect(page.getByText(/Tudo parte de/)).toBeVisible();
  await page.waitForTimeout(800);
  expect(erros).toEqual([]);
});

test("Ficha: dados 'Desconhecido/Não verificado' viram uma linha única 'Não identificado'", async ({ page }) => {
  const login = await page.request.post(`${APP}/api/auth/login`, { data: USER, headers: { origin: APP } });
  expect(login.ok()).toBeTruthy();
  const list = (await (await page.request.get(`${APP}/api/items?limit=50`)).json()).items as { id: string; content_type: string; pricing: string; open_source: string }[];
  const alvo = list.find((i) => ["ferramenta", "api", "site", "github", "aplicativo", "skill", "pacote", "extensao"].includes(i.content_type) && i.pricing === "desconhecido" && i.open_source === "nao_verificado");
  expect(alvo, "precisa de item técnico sem preço e sem open source verificados").toBeTruthy();
  await page.goto(`/ficha?id=${alvo!.id}`);
  await expect(page.getByText("Não identificado", { exact: true })).toBeVisible();
  await expect(page.getByText("Desconhecido", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Não verificado", { exact: true })).toHaveCount(0);
});
