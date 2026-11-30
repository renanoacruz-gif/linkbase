import { test, expect } from "@playwright/test";

// Requer o mesmo ambiente do signup.spec (cadastro aberto, e-mail de teste, banco novo ou com a conta principal).
test("login: mostrar senha, contador, atalho do e-mail e reenvio com espera", async ({ page }) => {
  await page.goto("/login");
  const pw = page.getByLabel("Senha");
  await pw.fill("segredo");
  await expect(pw).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Mostrar" }).click();
  await expect(pw).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Ocultar" }).click();
  await expect(page.getByRole("button", { name: "Esqueci minha senha" })).toBeVisible();

  await page.getByRole("button", { name: "Criar conta", exact: true }).click();
  await expect(page.getByLabel("Nome")).toBeVisible();
  await expect(page.getByText("(opcional)")).toBeVisible();
  await page.getByLabel("Senha").fill("1234567");
  await expect(page.getByText("7 de 10 caracteres (mínimo).")).toBeVisible();
  await page.getByLabel("E-mail").fill(`ux${Date.now()}@gmail.com`);
  await page.getByLabel("Senha").fill("senha-longa-123");
  await expect(page.getByText("Senha com 10 ou mais caracteres.")).toBeVisible();
  await page.getByRole("button", { name: "Criar conta" }).click();

  await expect(page.getByRole("heading", { name: "Confirme seu e-mail" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Abrir Gmail" })).toHaveAttribute("href", "https://mail.google.com");
  await expect(page.getByRole("button", { name: /Reenviar link \(\d+ s\)/ })).toBeDisabled();
});
