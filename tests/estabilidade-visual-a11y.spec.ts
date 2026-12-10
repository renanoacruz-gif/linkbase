import { test, expect } from "@playwright/test";

// Etapa 2 (UX-01, UX-02, UX-04, UX-05). Roda depois do e2e.spec (usa a conta que ele cria).
const USER = { email: "renan@exemplo.com", password: "senha-forte-123" };
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";

async function logado(browser: import("@playwright/test").Browser, viewport: { width: number; height: number }, mobile = false) {
  const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, serviceWorkers: "block" });
  const r = await ctx.request.post(`${APP}/api/auth/login`, { data: USER, headers: { origin: APP } });
  expect(r.ok()).toBeTruthy();
  return ctx;
}

for (const [nome, vp, mobile] of [["celular", { width: 390, height: 844 }, true], ["desktop", { width: 1366, height: 768 }, false]] as const) {
  test(`UX-01 Início ${nome}: Revisão da semana atrasada não desloca a lista (CLS ≤ 0,1)`, async ({ browser }) => {
    const ctx = await logado(browser, vp, mobile);
    const p = await ctx.newPage();
    await p.addInitScript(() => {
      (window as unknown as { __cls: number }).__cls = 0;
      new PerformanceObserver((l) => { for (const e of l.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) if (!e.hadRecentInput) (window as unknown as { __cls: number }).__cls += e.value; }).observe({ type: "layout-shift", buffered: true });
    });
    // Atrasa só a Revisão: é o cenário que provocava o salto (a lista chegava antes do cartão).
    await p.route("**/api/rescue", async (route) => { const resp = await route.fetch(); await new Promise((r) => setTimeout(r, 1500)); await route.fulfill({ response: resp }); });
    await p.goto("/");
    await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
    await p.waitForTimeout(3500);
    const cls = await p.evaluate(() => (window as unknown as { __cls: number }).__cls);
    expect(cls, `CLS medido: ${cls}`).toBeLessThanOrEqual(0.1);
    await ctx.close();
  });
}

test("UX-04 Buscar, Mapa e Compartilhar têm um <h1>", async ({ browser }) => {
  const ctx = await logado(browser, { width: 1366, height: 768 });
  const p = await ctx.newPage();
  for (const rota of ["/buscar", "/mapa", "/compartilhar"]) {
    await p.goto(rota);
    await expect(p.locator("h1"), rota).toHaveCount(1);
  }
  await ctx.close();
});

test("UX-02 select de checagem de links tem nome acessível", async ({ browser }) => {
  const ctx = await logado(browser, { width: 1366, height: 768 });
  const p = await ctx.newPage();
  await p.goto("/configuracoes#processamento");
  await expect(p.getByRole("combobox", { name: "Verificar links a cada" })).toBeVisible();
  await ctx.close();
});

test("UX-05 nome acessível da marca e da busca contém o texto visível (WCAG 2.5.3)", async ({ browser }) => {
  const ctx = await logado(browser, { width: 1366, height: 768 });
  const p = await ctx.newPage();
  await p.goto("/biblioteca");
  const marca = p.locator("a.brand").first();
  const visivel = (await marca.innerText()).replace(/\s+/g, " ").trim();
  const nome = (await marca.getAttribute("aria-label")) || "";
  expect(nome.toLowerCase().replace(/\s+/g, " ")).toContain(visivel.toLowerCase());
  const pill = p.locator("button.searchpill");
  expect(await pill.getAttribute("aria-label")).toBeNull(); // nome vem do texto visível
  await expect(p.getByRole("button", { name: /Pesquisar na biblioteca/ })).toBeVisible();
  await ctx.close();
});

test("teclado: o primeiro Tab vai ao 'Pular para o conteúdo' e todo foco tem contorno visível", async ({ browser }) => {
  const ctx = await logado(browser, { width: 1366, height: 768 });
  const p = await ctx.newPage();
  await p.goto("/biblioteca");
  await p.keyboard.press("Tab");
  await expect(p.getByRole("link", { name: "Pular para o conteúdo" })).toBeFocused();
  for (let i = 0; i < 8; i++) {
    const o = await p.evaluate(() => { const e = document.activeElement as HTMLElement; const c = getComputedStyle(e); return { w: parseFloat(c.outlineWidth), s: c.outlineStyle, tag: e.tagName }; });
    expect(o.s !== "none" && o.w > 0, `foco ${i} (${o.tag}) sem contorno`).toBeTruthy();
    await p.keyboard.press("Tab");
  }
  await ctx.close();
});
