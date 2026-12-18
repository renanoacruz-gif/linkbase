import { test, expect } from "@playwright/test";

// Roda depois do e2e.spec (usa a conta e as referências que ele cria no mesmo banco).
const USER = { email: "renan@exemplo.com", password: "senha-forte-123" };
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";

test("celular: + no cabeçalho em todas as telas do app; Configurações por seção; Ficha com menu Mais ações", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const login = await ctx.request.post(`${APP}/api/auth/login`, { data: USER, headers: { origin: APP } });
  expect(login.ok()).toBeTruthy();
  const first = (await (await ctx.request.get(`${APP}/api/items?limit=1`)).json()).items[0];
  expect(first, "precisa de ao menos uma referência (rode depois do e2e.spec)").toBeTruthy();
  const p = await ctx.newPage();
  const fab = p.getByRole("button", { name: "Adicionar link ou nota" });

  await p.goto("/biblioteca");
  await expect(fab).toBeVisible();
  await expect(p.locator(".fab")).toHaveCount(0); // HIG: ação na barra superior, não botão flutuante
  await p.goto("/configuracoes");
  await expect(fab).toBeVisible();
  await expect(p.locator("details[data-sec][open]")).toHaveCount(1);
  await p.getByRole("link", { name: "Privacidade" }).click();
  await expect(p.locator("details#privacidade")).toHaveAttribute("open", "");
  await p.goto("/configuracoes#plano");
  await expect(p.locator("details#plano")).toHaveAttribute("open", "");

  await p.goto(`/ficha?id=${first.id}`);
  await expect(fab).toBeVisible();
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
  for (const n of ["Projetos", "Coleções", "Prompts", "Mapa de conhecimento", "Importar", "Meu uso", "Lixeira", "Configurações", "Como usar"]) {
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

test("celular: um só botão principal por tela e código da Ficha neutro", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  expect((await ctx.request.post(`${APP}/api/auth/login`, { data: USER, headers: { origin: APP } })).ok()).toBeTruthy();
  const first = (await (await ctx.request.get(`${APP}/api/items?limit=1`)).json()).items[0];
  const p = await ctx.newPage();
  const fab = p.getByRole("button", { name: "Adicionar link ou nota" });
  // + do cabeçalho é ícone neutro: o único botão principal (limão) continua sendo o da própria tela
  for (const rota of ["/projetos", "/colecoes", "/entrada"]) {
    await p.goto(rota);
    await expect(fab).toBeVisible();
    expect(await fab.evaluate((e) => e.classList.contains("primary"))).toBe(false);
  }
  await p.goto(`/ficha?id=${first.id}`);
  const bg = await p.locator(".ficha .tab").evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(bg).not.toBe("rgb(198, 255, 0)");
  await p.goto("/");
  await expect(p.getByPlaceholder("Buscar ou colar um link")).toBeVisible();
  await ctx.close();
});

test("hierarquia: Projetos sem placeholder repetido, Coleções com cartões, Configurações sem aba cortada, Ficha sem linhas vazias", async ({ page }) => {
  expect((await page.request.post(`${APP}/api/auth/login`, { data: USER, headers: { origin: APP } })).ok()).toBeTruthy();
  const nome = `Projeto sem texto ${Date.now()}`;
  const criado = await page.request.post(`${APP}/api/projects`, { data: { name: nome, description: "", status: "ativo", stack: [], keywords: [] }, headers: { origin: APP } });
  expect(criado.ok()).toBeTruthy();
  await page.goto("/projetos");
  await expect(page.getByText(nome)).toBeVisible();
  await expect(page.getByText(/Adicione descrição e palavras-chave/)).toHaveCount(0);
  await expect(page.locator(".irow .seal", { hasText: /^Ativo$/i })).toHaveCount(0);
  await page.goto("/colecoes");
  await expect(page.locator("button.idea").first()).toBeVisible();
  await page.setViewportSize({ width: 1366, height: 800 });
  await page.goto("/configuracoes");
  const ultima = page.locator("nav.settings-nav a").last();
  const box = await ultima.boundingBox();
  expect(box && box.x + box.width <= 1366).toBeTruthy();
  const itens = (await (await page.request.get(`${APP}/api/items?limit=50`)).json()).items as { id: string; last_checked_at: string | null }[];
  const sem = itens.find((i) => !i.last_checked_at), com = itens.find((i) => i.last_checked_at);
  if (sem) { await page.goto(`/ficha?id=${sem.id}`); await expect(page.getByText("Última verificação")).toHaveCount(0); }
  if (com) { await page.goto(`/ficha?id=${com.id}`); await expect(page.getByText("Última verificação")).toBeVisible(); }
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

test("login desktop: painel mostra proposta de valor; celular esconde", async ({ browser }) => {
  const d = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await d.newPage();
  await p.goto(`${APP}/login`);
  await expect(p.locator(".auth .art .pitch li")).toHaveCount(3);
  await expect(p.locator(".auth .art .pitch")).toBeVisible();
  await d.close();
  const m = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const q = await m.newPage();
  await q.goto(`${APP}/login`);
  await expect(q.locator(".auth .art .pitch")).toBeHidden();
  await m.close();
});

test("páginas de anúncio /lp/*: mesmo visual escuro do app (sem fundo branco forçado)", async ({ page }) => {
  for (const s of ["estudos", "prompts", "ferramentas"]) {
    await page.goto(`${APP}/lp/${s}`);
    await expect(page.locator(".lp")).toBeVisible();
    await expect(page.locator(".lp-light")).toHaveCount(0);
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(7, 7, 8)");
  }
});
