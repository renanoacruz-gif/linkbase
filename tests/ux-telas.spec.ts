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
