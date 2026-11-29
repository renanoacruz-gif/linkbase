import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";

// Aviso "o Pro abriu" a quem tocou em "Avise-me".
// Requer banco novo, ALLOW_SIGNUP=false, o servidor de fixtures no ar (porta 4010) e
// RESEND_API_KEY=teste EMAIL_FROM="LinkBase <no-reply@exemplo.com>" RESEND_API_BASE=http://127.0.0.1:4010/resend OWNER_EMAIL=renan@exemplo.com
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const FIX = process.env.FIXTURE_BASE || "http://127.0.0.1:4010";
const ADMIN = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
test.describe.configure({ mode: "serial" });

const ip = () => `10.3.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const client = () => pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { origin: APP, "x-forwarded-for": ip() } });
type Mail = { to: string[]; subject: string; html: string };
const outbox = async (): Promise<Mail[]> => (await (await fetch(`${FIX}/resend/outbox`)).json()) as Mail[];
const avisos = async (email: string) => (await outbox()).filter((m) => m.to.includes(email) && m.subject.includes("Pro do LinkBase abriu"));

let admin: APIRequestContext;
const guests: { email: string; ctx: APIRequestContext }[] = [];

test.beforeAll(async () => {
  admin = await client();
  const st = await (await admin.get("/api/auth/status")).json();
  const r = st.hasUsers ? await admin.post("/api/auth/login", { data: ADMIN }) : await admin.post("/api/auth/register", { data: ADMIN });
  expect(r.ok(), await r.text()).toBeTruthy();
  for (const n of ["a", "b", "c"]) {
    const ctx = await client();
    const inv = await (await admin.post("/api/admin/invites", { data: { days: 1 } })).json();
    const email = `aviso-${n}@exemplo.com`;
    const g = await ctx.post("/api/auth/register", { data: { name: n, email, password: "senha-forte-123", invite: inv.token } });
    expect(g.status(), await g.text()).toBe(201);
    guests.push({ email, ctx });
  }
  // a e b pedem aviso; c não
  for (const g of guests.slice(0, 2)) expect((await g.ctx.post("/api/plan/interest", { data: { from: "banner" } })).ok()).toBeTruthy();
});

test("1. só o administrador dispara; conta comum e anônimo são recusados", async () => {
  expect((await guests[0].ctx.post("/api/admin/pro-aviso", { data: { confirmar: true } })).status()).toBe(403);
  const anon = await client();
  expect((await anon.post("/api/admin/pro-aviso", { data: { confirmar: true } })).status()).toBe(401);
  expect(await avisos(guests[0].email)).toHaveLength(0);
});

test("2. sem confirmar só conta quem receberia e não envia nada", async () => {
  for (const body of [{}, { confirmar: false }, { confirmar: "true" }]) {
    const r = await (await admin.post("/api/admin/pro-aviso", { data: body })).json();
    expect(r).toMatchObject({ pendentes: 2, enviados: 0, enviou: false });
  }
  expect(await avisos(guests[0].email)).toHaveLength(0);
  expect(await avisos(guests[1].email)).toHaveLength(0);
});

test("3. com confirmação envia 1 e-mail por interessado; quem não pediu não recebe", async () => {
  const r = await (await admin.post("/api/admin/pro-aviso", { data: { confirmar: true } })).json();
  expect(r).toMatchObject({ pendentes: 2, enviados: 2, falhas: 0, restantes: 0, enviou: true });
  expect(await avisos(guests[0].email)).toHaveLength(1);
  expect(await avisos(guests[1].email)).toHaveLength(1);
  expect(await avisos(guests[2].email)).toHaveLength(0);
  const m = (await avisos(guests[0].email))[0];
  expect(m.html).toContain("Avise-me");
  expect(m.html).toContain("/configuracoes");
});

test("4. repetir não duplica; quem cancelou o aviso antes não recebe; novo pedido entra na fila", async () => {
  const r = await (await admin.post("/api/admin/pro-aviso", { data: { confirmar: true } })).json();
  expect(r).toMatchObject({ pendentes: 0, enviados: 0 });
  expect(await avisos(guests[0].email)).toHaveLength(1);
  // c pede e cancela: não recebe; depois pede de novo: entra
  await guests[2].ctx.post("/api/plan/interest", { data: { from: "plano" } });
  await guests[2].ctx.delete("/api/plan/interest");
  expect((await (await admin.post("/api/admin/pro-aviso", { data: {} })).json()).pendentes).toBe(0);
  await guests[2].ctx.post("/api/plan/interest", { data: { from: "plano" } });
  const r2 = await (await admin.post("/api/admin/pro-aviso", { data: { confirmar: true } })).json();
  expect(r2).toMatchObject({ pendentes: 1, enviados: 1 });
  expect(await avisos(guests[2].email)).toHaveLength(1);
});
