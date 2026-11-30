import { test, expect } from "@playwright/test";

// Experiência de conexão e Home: faixa "servidor inacessível" com nova tentativa, caixa única de busca/salvar e primeiros passos.
// Requer a conta do e2e.spec.ts (renan@exemplo.com) no banco e build de produção.
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const USER = { email: "renan@exemplo.com", password: "senha-forte-123" };

test.beforeEach(async ({ page }) => {
  const r = await page.request.post("/api/auth/login", { data: USER, headers: { origin: APP } });
  expect(r.ok()).toBe(true);
});

test("servidor inacessível com internet: faixa com 'Tentar de novo', e some quando volta", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Pesquisar ou colar um link para salvar")).toBeVisible();
  let down = true;
  await page.route("**/api/**", (route) => (down ? route.abort("failed") : route.continue()));
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.getByRole("link", { name: "Biblioteca" }).first().click();
  await expect(page.getByText(/Não consegui falar com o servidor/)).toBeVisible({ timeout: 20000 });
  down = false;
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByText(/Não consegui falar com o servidor/)).toBeHidden({ timeout: 20000 });
});

test("Home: link colado vira 'Salvar'; texto vira 'Buscar'", async ({ page }) => {
  await page.goto("/");
  const box = page.getByLabel("Pesquisar ou colar um link para salvar");
  await box.fill("aquela ferramenta de PDF");
  await expect(page.getByRole("button", { name: "Buscar", exact: true })).toBeVisible();
  await box.fill("https://exemplo.com/artigo");
  await expect(page.getByRole("button", { name: "Salvar", exact: true })).toBeVisible();
  await expect(page.getByText(/Link detectado/)).toBeVisible();
});

test("Como usar: primeiros passos e blocos recolhidos que abrem pela âncora", async ({ page }) => {
  await page.goto("/comece");
  await expect(page.getByRole("heading", { name: "Primeiros passos" })).toBeVisible();
  await expect(page.locator("details.g-more")).not.toHaveAttribute("open", "");
  await page.goto("/comece#projetos");
  await expect(page.locator("details.g-more")).toHaveAttribute("open", "");
  await expect(page.locator("#projetos")).toBeVisible();
});

test("menu lateral: Importar e Como usar saíram do rodapé; ajuda fica na barra", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/");
  await expect(page.locator(".side-foot").getByText("Importar")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Como usar o LinkBase" })).toBeVisible();
});
