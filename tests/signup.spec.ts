import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";

// Cadastro aberto com verificação de e-mail. Requer banco novo, ALLOW_SIGNUP=true, RESEND_API_KEY=teste, EMAIL_FROM=LinkBase <no-reply@exemplo.com>,
// RESEND_API_BASE=http://127.0.0.1:4010/resend e o servidor de fixtures no ar (guarda o "e-mail enviado").
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const FIX = process.env.FIXTURE_BASE || "http://127.0.0.1:4010";
const ADMIN = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
const NEW = { name: "Visitante", email: "visitante@exemplo.com", password: "outra-senha-123" };
test.describe.configure({ mode: "serial" });

const ip = () => `10.2.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const client = () => pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { origin: APP, "x-forwarded-for": ip() } });
type Mail = { to: string[]; subject: string; html: string };
const outbox = async (): Promise<Mail[]> => (await (await fetch(`${FIX}/resend/outbox`)).json()) as Mail[];
const tokenFor = async (email: string, key: string) => {
  const m = (await outbox()).filter((x) => x.to.includes(email) && x.html.includes(`?${key}=`)).pop();
  expect(m, `e-mail para ${email}`).toBeTruthy();
  return new RegExp(`[?&]${key}=([A-Za-z0-9_-]+)`).exec(m!.html)![1];
};
let admin: APIRequestContext, guest: APIRequestContext;

test.beforeAll(async () => {
  admin = await client();
  guest = await client();
  const st = await (await admin.get("/api/auth/status")).json();
  const r = st.hasUsers ? await admin.post("/api/auth/login", { data: ADMIN }) : await admin.post("/api/auth/register", { data: ADMIN });
  expect(r.ok(), await r.text()).toBeTruthy();
});

test("1. status anuncia cadastro aberto com verificação; a conta principal não precisa confirmar", async () => {
  const st = await (await guest.get("/api/auth/status")).json();
  expect(st.allowSignup).toBe(true);
  expect(st.emailVerification).toBe(true);
  expect((await (await admin.get("/api/auth/me")).json()).admin).toBe(true);
});

test("2. cadastro aberto não abre sessão: exige confirmar o e-mail", async () => {
  const r = await guest.post("/api/auth/register", { data: NEW });
  expect(r.status()).toBe(201);
  const b = await r.json();
  expect(b.pending_verification).toBe(true);
  expect(b.email_sent).toBe(true);
  expect(b.user).toBeUndefined();
  expect((await guest.get("/api/auth/me")).status()).toBe(401);
  const l = await guest.post("/api/auth/login", { data: { email: NEW.email, password: NEW.password } });
  expect(l.status()).toBe(403);
  expect((await l.json()).data.codigo).toBe("EMAIL_NAO_VERIFICADO");
});

test("3. o link confirma, abre a sessão e vale uma vez só", async () => {
  const token = await tokenFor(NEW.email, "verificar");
  expect((await guest.post("/api/auth/verify", { data: { token: "invalido" } })).status()).toBe(400);
  const ok = await guest.post("/api/auth/verify", { data: { token } });
  expect(ok.status(), await ok.text()).toBe(200);
  expect((await (await guest.get("/api/auth/me")).json()).user.email).toBe(NEW.email);
  expect((await (await client()).post("/api/auth/verify", { data: { token } })).status()).toBe(400);
  const l = await (await client()).post("/api/auth/login", { data: { email: NEW.email, password: NEW.password } });
  expect(l.status()).toBe(200);
});

test("4. conta recém-criada nasce no plano Grátis e não administra", async () => {
  const p = await (await guest.get("/api/plan")).json();
  expect(p.plan).toBe("gratis");
  expect((await (await guest.get("/api/auth/me")).json()).admin).toBe(false);
});

test("5. e-mail já cadastrado e confirmado → 409; não confirmado → reenvia sem trocar a senha", async () => {
  expect((await (await client()).post("/api/auth/register", { data: { ...NEW, password: "senha-do-invasor-1" } })).status()).toBe(409);
  const pend = { name: "Pendente", email: "pendente@exemplo.com", password: "senha-original-1" };
  const c = await client();
  expect((await c.post("/api/auth/register", { data: pend })).status()).toBe(201);
  const n1 = (await outbox()).filter((m) => m.to.includes(pend.email)).length;
  const again = await (await client()).post("/api/auth/register", { data: { ...pend, password: "senha-do-invasor-2" } });
  expect(again.status()).toBe(201);
  expect((await again.json()).pending_verification).toBe(true);
  expect((await outbox()).filter((m) => m.to.includes(pend.email)).length).toBe(n1 + 1);
  await (await client()).post("/api/auth/verify", { data: { token: await tokenFor(pend.email, "verificar") } });
  // a senha continua sendo a do cadastro original
  expect((await (await client()).post("/api/auth/login", { data: { email: pend.email, password: "senha-do-invasor-2" } })).status()).toBe(401);
  expect((await (await client()).post("/api/auth/login", { data: { email: pend.email, password: pend.password } })).status()).toBe(200);
});

test("6. reenvio responde igual para e-mail existente e inexistente", async () => {
  const c = await client();
  const a = await c.post("/api/auth/resend-verification", { data: { email: "naoexiste@exemplo.com" } });
  const b = await c.post("/api/auth/resend-verification", { data: { email: NEW.email } });
  expect(a.status()).toBe(200);
  expect(await a.json()).toEqual(await b.json());
  expect((await outbox()).some((m) => m.to.includes("naoexiste@exemplo.com"))).toBe(false);
});

test("7. campo isca (robô) não cria conta nem envia e-mail", async () => {
  const bot = { name: "Bot", email: "bot@exemplo.com", password: "senha-bot-12345", website: "http://spam" };
  const r = await (await client()).post("/api/auth/register", { data: bot });
  expect(r.status()).toBe(201);
  expect((await outbox()).some((m) => m.to.includes(bot.email))).toBe(false);
  expect((await (await client()).post("/api/auth/login", { data: { email: bot.email, password: bot.password } })).status()).toBe(401);
});

test("8. redefinir senha por e-mail também confirma o endereço", async () => {
  const u = { name: "Esqueci", email: "esqueci@exemplo.com", password: "senha-antiga-123" };
  expect((await (await client()).post("/api/auth/register", { data: u })).status()).toBe(201);
  expect((await (await client()).post("/api/auth/forgot", { data: { email: u.email } })).status()).toBe(200);
  const token = await tokenFor(u.email, "redefinir");
  const c = await client();
  expect((await c.post("/api/auth/reset", { data: { token, password: "senha-nova-12345" } })).status()).toBe(200);
  expect((await (await client()).post("/api/auth/login", { data: { email: u.email, password: "senha-nova-12345" } })).status()).toBe(200);
});

test("9. administração mostra quem ainda não confirmou", async () => {
  const u = { name: "Aberto", email: "aberto@exemplo.com", password: "senha-aberta-123" };
  await (await client()).post("/api/auth/register", { data: u });
  const ov = await (await admin.get("/api/admin/overview")).json();
  const row = ov.users.find((x: { email: string }) => x.email === u.email);
  expect(row.email_verified_at).toBeNull();
  expect(ov.users.find((x: { email: string }) => x.email === NEW.email).email_verified_at).toBeTruthy();
});

test("10. tela: cadastro mostra 'confirme seu e-mail' e o link abre o app", async ({ page }) => {
  const u = { name: "Tela", email: "tela@exemplo.com", password: "senha-tela-12345" };
  await page.goto("/login");
  await page.getByRole("button", { name: "Criar uma conta" }).click();
  await page.getByLabel("Nome").fill(u.name);
  await page.getByLabel("E-mail").fill(u.email);
  await page.getByLabel("Senha").fill(u.password);
  await page.getByRole("button", { name: "Criar conta" }).click();
  await expect(page.getByRole("heading", { name: "Confirme seu e-mail" })).toBeVisible();
  await expect(page.getByText(u.email)).toBeVisible();
  await page.goto(`/login?verificar=${await tokenFor(u.email, "verificar")}`);
  await page.waitForURL(/\/comece/);
});
