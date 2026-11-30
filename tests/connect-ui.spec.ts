import { test, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

// Tela "API e automações" em Configurações. Requer banco novo, ALLOW_SIGNUP=false e LB_CONNECT_ENABLED=all.
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const SHOTS = join(__dirname, "screenshots");
mkdirSync(SHOTS, { recursive: true });

test("tela de integrações: estado real, token por permissão, aviso de exportação e uso na API", async ({ page, context }) => {
  const reg = await context.request.post(`${APP}/api/auth/register`, { headers: { origin: APP }, data: { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" } });
  expect(reg.status()).toBe(201);
  await page.goto("/configuracoes");
  const box = page.locator("#integracoes");
  await expect(box.getByText("API e automações")).toBeVisible();

  // catálogo honesto: o que existe e o que não existe
  await expect(box.getByText("API REST v1")).toBeVisible();
  await expect(box.getByText("Obsidian — exportação")).toBeVisible();
  const mcp = box.locator(".mini", { hasText: "Servidor MCP" });
  await expect(mcp).toContainText("planejada");
  await expect(mcp).toContainText("ainda não existe");
  await expect(box.locator(".mini", { hasText: "Atalho do iPhone" }).getByText("O que ainda não foi comprovado")).toBeVisible();

  // padrão: só salvar; nada destrutivo é oferecido
  await expect(box.getByRole("checkbox")).toHaveCount(6);
  await expect(box.locator("label", { hasText: "links:write" }).getByRole("checkbox")).toBeChecked();
  await expect(box.locator("label", { hasText: "library:export" }).getByText("risco alto")).toBeVisible();
  await expect(box.getByText(/delete|excluir token/i)).toHaveCount(0);

  // token só de leitura + salvar
  await box.locator("label", { hasText: "links:read" }).getByRole("checkbox").check();
  await box.getByLabel("Nome da automação").fill("n8n da casa");
  await box.getByRole("button", { name: "Gerar token de API" }).click();
  const tok = (await box.locator(".notice.warn code").innerText()).trim();
  expect(tok).toMatch(/^lbx_/);
  await expect(box.getByText("este valor não será mostrado de novo")).toBeVisible();
  const r = await page.request.get(`${APP}/api/v1/links?limit=1`, { headers: { authorization: `Bearer ${tok}` } });
  expect(r.status()).toBe(200);
  expect((await page.request.post(`${APP}/api/v1/export`, { headers: { authorization: `Bearer ${tok}` }, data: { format: "csv" } })).status()).toBe(403);
  await box.getByRole("button", { name: "Já guardei" }).click();
  await expect(box.locator(".notice.warn code")).toHaveCount(0);
  // aparece na lista de conexões com as permissões
  await expect(page.locator("#integracoes .mini", { hasText: "n8n da casa" })).toContainText("links:read");

  // exportação exige confirmação explícita; cancelar não gera token
  await box.locator("label", { hasText: "library:export" }).getByRole("checkbox").check();
  await box.getByLabel("Nome da automação").fill("backup do cofre");
  await box.getByRole("button", { name: "Gerar token de API" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toContainText("exportar toda a biblioteca");
  await dlg.getByRole("button", { name: /cancelar/i }).click();
  await expect(box.locator(".notice.warn code")).toHaveCount(0);
  await box.getByRole("button", { name: "Gerar token de API" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Gerar com exportação" }).click();
  await expect(box.locator(".notice.warn code")).toBeVisible();
  await expect(page.locator("#integracoes .mini", { hasText: "backup do cofre" }).locator(".seal.bad", { hasText: "library:export" })).toBeVisible();

  // sem permissão nenhuma o botão fica inativo
  for (const id of ["links:write", "links:read", "library:export"]) { const c = box.locator("label", { hasText: id }).getByRole("checkbox"); if (await c.isChecked()) await c.uncheck(); }
  await expect(box.getByRole("button", { name: "Gerar token de API" })).toBeDisabled();
});

test("tela de integrações: sem rolagem horizontal em celular e computador", async ({ page, context }) => {
  await context.request.post(`${APP}/api/auth/login`, { headers: { origin: APP }, data: { email: "renan@exemplo.com", password: "senha-forte-123" } });
  for (const [w, h] of [[375, 812], [768, 1024], [1280, 800]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto("/configuracoes#integracoes");
    await page.locator("#integracoes").scrollIntoViewIfNeeded();
    await expect(page.locator("#integracoes").getByText("API e automações")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${w}px`).toBeLessThanOrEqual(0);
    await page.locator("#integracoes").screenshot({ path: join(SHOTS, `connect-integracoes-${w}.png`) });
  }
});
