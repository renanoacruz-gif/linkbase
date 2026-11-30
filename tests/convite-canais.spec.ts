import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";
import { normalizeWhatsapp, waLink } from "../src/lib/phone";

// Convite por e-mail da marca + WhatsApp na lista de espera. Requer banco novo, ALLOW_SIGNUP=false (cadastro só por convite, como em produção), RESEND_API_KEY=teste,
// EMAIL_FROM=LinkBase <no-reply@exemplo.com>, RESEND_API_BASE=http://127.0.0.1:4010/resend, OWNER_EMAIL=renan@exemplo.com,
// CRON_SECRET=cron-teste e o servidor de fixtures no ar (guarda o "e-mail enviado").
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const FIX = process.env.FIXTURE_BASE || "http://127.0.0.1:4010";
const ADMIN = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
test.describe.configure({ mode: "serial" });

const ip = () => `10.7.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const client = () => pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { origin: APP, "x-forwarded-for": ip() } });
type Mail = { to: string[]; subject: string; html: string; text?: string };
const outbox = async (): Promise<Mail[]> => (await (await fetch(`${FIX}/resend/outbox`)).json()) as Mail[];
const mailTo = async (email: string) => (await outbox()).filter((m) => m.to.includes(email)).pop();
type Row = { id: string; email: string; whatsapp: string | null; invited_at: string | null };
const rows = async (): Promise<Row[]> => (await (await admin.get("/api/admin/overview")).json()).waitlist;
let admin: APIRequestContext;

test.beforeAll(async () => {
  admin = await client();
  const st = await (await admin.get("/api/auth/status")).json();
  const r = st.hasUsers ? await admin.post("/api/auth/login", { data: ADMIN }) : await admin.post("/api/auth/register", { data: ADMIN });
  expect(r.ok(), await r.text()).toBeTruthy();
});

test("1. normaliza WhatsApp brasileiro e internacional; recusa o que não é celular", () => {
  for (const ok of ["(41) 99999-8888", "41999998888", "041 99999 8888", "55 41 99999-8888", "+55 (41) 99999-8888"]) expect(normalizeWhatsapp(ok), ok).toBe("+5541999998888");
  expect(normalizeWhatsapp("+351 912 345 678")).toBe("+351912345678");
  for (const bad of ["", "abc", "4133334444", "(41) 9999-888", "11 89999-8888", "+0123456", "+1234567890123456", 42, null]) expect(normalizeWhatsapp(bad as never), String(bad)).toBeNull();
  expect(waLink("+5541999998888", "Oi, tudo bem?")).toBe("https://wa.me/5541999998888?text=Oi%2C%20tudo%20bem%3F");
});

test("2. lista de espera: WhatsApp exige número válido e consentimento; sem WhatsApp continua igual", async () => {
  const c = await client();
  expect((await c.post("/api/waitlist", { data: { email: "a1@exemplo.com", whatsapp: "123" , whatsapp_consent: true } })).status()).toBe(400);
  const semAceite = await c.post("/api/waitlist", { data: { email: "a1@exemplo.com", whatsapp: "(41) 99999-8888" } });
  expect(semAceite.status()).toBe(400);
  expect((await semAceite.json()).error).toMatch(/autoriza/i);
  expect((await c.post("/api/waitlist", { data: { email: "a1@exemplo.com", whatsapp: "(41) 99999-8888", whatsapp_consent: "true" } })).status()).toBe(400);
  expect((await c.post("/api/waitlist", { data: { email: "so-email@exemplo.com" } })).status()).toBe(201);
  expect((await c.post("/api/waitlist", { data: { email: "a1@exemplo.com", whatsapp: "(41) 99999-8888", whatsapp_consent: true } })).status()).toBe(201);
  const r = await rows();
  expect(r.find((x) => x.email === "a1@exemplo.com")?.whatsapp).toBe("+5541999998888");
  expect(r.find((x) => x.email === "so-email@exemplo.com")?.whatsapp).toBeNull();
});

test("3. pedido repetido não troca o número já guardado", async () => {
  const c = await client();
  expect((await c.post("/api/waitlist", { data: { email: "a1@exemplo.com", whatsapp: "(11) 98888-7777", whatsapp_consent: true } })).status()).toBe(201);
  expect((await rows()).find((x) => x.email === "a1@exemplo.com")?.whatsapp).toBe("+5541999998888");
});

test("4. convidar pela lista envia o e-mail da marca com o link de uso único", async () => {
  const w = (await rows()).find((x) => x.email === "a1@exemplo.com")!;
  const r = await admin.post(`/api/admin/waitlist/${w.id}/invite`);
  expect(r.status()).toBe(201);
  const b = await r.json();
  expect(b.emailSent).toBe(true);
  const m = (await mailTo("a1@exemplo.com"))!;
  expect(m.subject).toBe("Seu acesso ao LinkBase foi liberado");
  expect(m.html).toContain(`/login?convite=${b.token}`);
  expect(m.html).toContain("#C6FF00");
  expect(m.html).toContain("Criar minha conta");
  expect(m.text).toContain(`/login?convite=${b.token}`);
  expect(m.html).not.toMatch(/<script/i);
  const inv = await (await client()).post("/api/auth/invite", { data: { invite: b.token } });
  expect((await inv.json()).valid).toBe(true);
});

test("5. convite manual com e-mail envia; sem e-mail não envia; o link usa o endereço público", async () => {
  const com = await admin.post("/api/admin/invites", { data: { email: "manual@exemplo.com", days: 3 } });
  const b = await com.json();
  expect(b.emailSent).toBe(true);
  const m = (await mailTo("manual@exemplo.com"))!;
  expect(m.subject).toBe("Você foi convidado para o LinkBase");
  expect(m.html).toContain("vale por 3 dias");
  expect(m.html).toContain(`/login?convite=${b.token}`);
  const sem = await (await admin.post("/api/admin/invites", { data: { days: 3 } })).json();
  expect(sem.emailSent).toBe(false);
  expect(sem.token).toBeTruthy();
});

test("6. convidado cria a conta e a rotina do agendador apaga o WhatsApp", async () => {
  const g = await client();
  const m = (await mailTo("a1@exemplo.com"))!;
  const token = /convite=([A-Za-z0-9_-]+)/.exec(m.html)![1];
  const reg = await g.post("/api/auth/register", { data: { email: "a1@exemplo.com", password: "senha-forte-123", invite: token } });
  expect(reg.ok(), await reg.text()).toBeTruthy();
  const cron = await (await client()).post("/api/cron", { headers: { authorization: `Bearer ${process.env.CRON_SECRET || "cron-teste"}` } });
  expect(cron.status(), await cron.text()).toBe(200);
  const r = (await rows()).find((x) => x.email === "a1@exemplo.com")!;
  expect(r.whatsapp).toBeNull();
});

test("7. formulário público: o consentimento só aparece com WhatsApp e a confirmação cita os dois canais", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-forwarded-for": ip() });
  await page.goto("/conheca");
  await page.waitForLoadState("networkidle"); // espera a hidratação: sem ela o campo preenchido não chega ao estado do React
  const form = page.locator("form.lp-wait").first();
  await expect(form.getByLabel(/autorizo/i)).toHaveCount(0);
  await form.getByLabel("Seu e-mail").fill("ui1@exemplo.com");
  const ck = form.getByLabel(/autorizo/i);
  // antes da hidratação o React ignora o campo preenchido: repete até o consentimento aparecer
  await expect(async () => {
    await form.getByLabel("WhatsApp (opcional)").fill("");
    await form.getByLabel("WhatsApp (opcional)").fill("(41) 99999-7777");
    await expect(ck).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 30000 });
  await form.getByRole("button", { name: /lista de espera/i }).click();
  await expect(form.getByLabel("Seu e-mail")).toBeVisible(); // bloqueado pelo checkbox obrigatório
  await ck.check();
  await form.getByRole("button", { name: /lista de espera/i }).click();
  await expect(page.getByRole("status").first()).toContainText("WhatsApp");
  expect((await rows()).find((x) => x.email === "ui1@exemplo.com")?.whatsapp).toBe("+5541999997777");
});

test("8. Central: convidar quem informou WhatsApp mostra o botão com a mensagem pronta para o número", async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: APP, storageState: await admin.storageState() });
  const page = await ctx.newPage();
  await page.goto("/configuracoes");
  const row = page.locator(".mini", { hasText: "ui1@exemplo.com" });
  await expect(row).toContainText("WhatsApp +5541999997777");
  await row.getByRole("button", { name: "Convidar" }).click();
  const btn = page.getByRole("link", { name: "Enviar no WhatsApp" });
  await expect(btn).toBeVisible();
  const href = (await btn.getAttribute("href"))!;
  expect(href).toMatch(/^https:\/\/wa\.me\/5541999997777\?text=/);
  expect(decodeURIComponent(href)).toContain("/login?convite=");
  await expect(page.getByText("E-mail de convite enviado para ui1@exemplo.com")).toBeVisible();
  await ctx.close();
});
