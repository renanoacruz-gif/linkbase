import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";

// Cadastro aberto com verificação de e-mail. Requer banco novo, ALLOW_SIGNUP=true, RESEND_API_KEY=teste, EMAIL_FROM=LinkBase <no-reply@exemplo.com>,
// RESEND_API_BASE=http://127.0.0.1:4010/resend, OWNER_EMAIL=renan@exemplo.com,reservado@exemplo.com e o servidor de fixtures no ar (guarda o "e-mail enviado").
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
  const ok = await guest.post("/api/auth/verify", { data: { token, password: NEW.password } });
  expect(ok.status(), await ok.text()).toBe(200);
  expect((await (await guest.get("/api/auth/me")).json()).user.email).toBe(NEW.email);
  expect((await (await client()).post("/api/auth/verify", { data: { token, password: NEW.password } })).status()).toBe(400);
  const l = await (await client()).post("/api/auth/login", { data: { email: NEW.email, password: NEW.password } });
  expect(l.status()).toBe(200);
});

test("4. conta recém-criada nasce no plano Grátis e não administra", async () => {
  const p = await (await guest.get("/api/plan")).json();
  expect(p.plan).toBe("gratis");
  expect((await (await guest.get("/api/auth/me")).json()).admin).toBe(false);
});

test("5. e-mail já confirmado → 409; não confirmado → quem confirma o link define a senha (cadastro prévio de invasor não sequestra)", async () => {
  expect((await (await client()).post("/api/auth/register", { data: { ...NEW, password: "senha-do-invasor-1" } })).status()).toBe(409);
  const vitima = { name: "Pendente", email: "pendente@exemplo.com", password: "senha-da-vitima-1" };
  const invasor = "senha-do-invasor-2";
  // o invasor cadastra o e-mail da vítima antes dela, com uma senha que só ele conhece
  expect((await (await client()).post("/api/auth/register", { data: { ...vitima, name: "Invasor", password: invasor } })).status()).toBe(201);
  // sem confirmar, a conta não entra, mesmo com a senha do cadastro
  const pre = await (await client()).post("/api/auth/login", { data: { email: vitima.email, password: invasor } });
  expect(pre.status()).toBe(403);
  expect((await pre.json()).data.codigo).toBe("EMAIL_NAO_VERIFICADO");
  expect((await (await client()).post("/api/auth/login", { data: { email: vitima.email, password: "qualquer-outra-123" } })).status()).toBe(401);
  // a vítima se cadastra depois, com a própria senha: novo link para o mesmo e-mail
  const n1 = (await outbox()).filter((m) => m.to.includes(vitima.email)).length;
  const again = await (await client()).post("/api/auth/register", { data: vitima });
  expect(again.status()).toBe(201);
  expect((await again.json()).pending_verification).toBe(true);
  expect((await outbox()).filter((m) => m.to.includes(vitima.email)).length).toBe(n1 + 1);
  // ela confirma o link que chegou à caixa de e-mail dela: a senha dela vale e a do invasor não
  expect((await (await client()).post("/api/auth/verify", { data: { token: await tokenFor(vitima.email, "verificar"), password: vitima.password } })).status()).toBe(200);
  expect((await (await client()).post("/api/auth/login", { data: { email: vitima.email, password: invasor } })).status()).toBe(401);
  expect((await (await client()).post("/api/auth/login", { data: { email: vitima.email, password: vitima.password } })).status()).toBe(200);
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
  await page.getByRole("button", { name: "Criar conta", exact: true }).click();
  await page.getByLabel("Nome").fill(u.name);
  await page.getByLabel("E-mail").fill(u.email);
  await page.getByLabel("Senha").fill(u.password);
  await page.getByRole("button", { name: "Criar conta" }).click();
  await expect(page.getByRole("heading", { name: "Confirme seu e-mail" })).toBeVisible();
  await expect(page.getByText(u.email)).toBeVisible();
  await page.goto(`/login?verificar=${await tokenFor(u.email, "verificar")}`);
  // o link prova o e-mail; a senha do cadastro prova que ele é de quem clicou
  await expect(page.getByRole("heading", { name: "Confirme sua senha" })).toBeVisible();
  await page.getByLabel("Senha do cadastro").fill("senha-errada-123");
  await page.getByRole("button", { name: "Confirmar e entrar" }).click();
  await expect(page.getByText(/não é a do cadastro/)).toBeVisible();
  await page.getByLabel("Senha do cadastro").fill(u.password);
  await page.getByRole("button", { name: "Confirmar e entrar" }).click();
  await page.waitForURL(/\/comece/);
});

test("11. reenviar o link mantém a senha do cadastro, e link antigo não troca a senha de conta já confirmada", async () => {
  const u = { name: "Perdeu", email: "perdeu-email@exemplo.com", password: "senha-original-12" };
  expect((await (await client()).post("/api/auth/register", { data: u })).status()).toBe(201);
  const primeiro = await tokenFor(u.email, "verificar");
  expect((await (await client()).post("/api/auth/resend-verification", { data: { email: u.email } })).status()).toBe(200);
  const segundo = await tokenFor(u.email, "verificar");
  expect(segundo).not.toBe(primeiro);
  expect((await (await client()).post("/api/auth/verify", { data: { token: segundo, password: u.password } })).status()).toBe(200);
  expect((await (await client()).post("/api/auth/login", { data: { email: u.email, password: u.password } })).status()).toBe(200);
  // o primeiro link foi invalidado junto com a confirmação
  expect((await (await client()).post("/api/auth/verify", { data: { token: primeiro, password: u.password } })).status()).toBe(400);
});

test("12. link de cadastro alheio não confirma sem a senha dele: invasor que se cadastra depois da vítima não a engana", async () => {
  const vitima = { name: "Alvo", email: "alvo@exemplo.com", password: "senha-da-vitima-99" };
  const invasor = "senha-do-invasor-99";
  // a vítima se cadastra primeiro; depois o invasor cadastra o mesmo e-mail com a senha dele (a vítima recebe um segundo e-mail que não pediu)
  expect((await (await client()).post("/api/auth/register", { data: vitima })).status()).toBe(201);
  const dela = await tokenFor(vitima.email, "verificar");
  expect((await (await client()).post("/api/auth/register", { data: { ...vitima, name: "Invasor", password: invasor } })).status()).toBe(201);
  const dele = await tokenFor(vitima.email, "verificar");
  expect(dele).not.toBe(dela);
  // a vítima clica no link errado (o do invasor): sem a senha dele, ele não confirma e não é consumido
  const c = await client();
  const sem = await c.post("/api/auth/verify", { data: { token: dele } });
  expect(sem.status()).toBe(400);
  expect((await sem.json()).data.codigo).toBe("SENHA_NECESSARIA");
  const errada = await c.post("/api/auth/verify", { data: { token: dele, password: vitima.password } });
  expect(errada.status()).toBe(400);
  expect((await errada.json()).data.codigo).toBe("SENHA_NAO_CONFERE");
  expect((await c.get("/api/auth/me")).status()).toBe(401);
  // o link dela, com a senha dela, confirma; a do invasor não entra
  expect((await (await client()).post("/api/auth/verify", { data: { token: dela, password: vitima.password } })).status()).toBe(200);
  expect((await (await client()).post("/api/auth/login", { data: { email: vitima.email, password: invasor } })).status()).toBe(401);
  expect((await (await client()).post("/api/auth/login", { data: { email: vitima.email, password: vitima.password } })).status()).toBe(200);
  // depois de confirmada, o link do invasor também não vale mais
  expect((await (await client()).post("/api/auth/verify", { data: { token: dele, password: invasor } })).status()).toBe(400);
  expect((await (await client()).post("/api/auth/login", { data: { email: vitima.email, password: invasor } })).status()).toBe(401);
});

test("13. endereço reservado ao administrador: só entra com convite emitido para ele, e convite inventado não alcança a conta pendente", async () => {
  const dono = { name: "Reservado", email: "reservado@exemplo.com", password: "senha-reservada-1" };
  const reg = async (extra: Record<string, unknown> = {}, password = dono.password) => (await client()).post("/api/auth/register", { data: { ...dono, password, ...extra } });
  // cadastro aberto, mas este endereço não: sem convite, com convite inventado ou com convite sem e-mail
  expect((await reg()).status()).toBe(403);
  expect((await reg({ invite: "convite-inventado" })).status()).toBe(403);
  const semEmail = await (await admin.post("/api/admin/invites", { data: { days: 1 } })).json();
  expect((await reg({ invite: semEmail.token })).status()).toBe(403);
  // com convite emitido para o próprio endereço: cadastro pendente, como qualquer outro
  const inv = await (await admin.post("/api/admin/invites", { data: { days: 1, email: dono.email } })).json();
  const ok = await reg({ invite: inv.token });
  expect(ok.status(), await ok.text()).toBe(201);
  expect((await ok.json()).pending_verification).toBe(true);
  // a conta pendente existe: convite inventado não reabre o envio de links para ela
  const n1 = (await outbox()).filter((m) => m.to.includes(dono.email)).length;
  expect((await reg({ invite: "convite-inventado" }, "senha-do-invasor-77")).status()).toBe(403);
  expect((await outbox()).filter((m) => m.to.includes(dono.email)).length).toBe(n1);
});
