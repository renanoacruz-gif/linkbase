import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";
import postgres from "postgres";
import { createHash } from "node:crypto";

// Lembretes do convite da lista de espera (dia 3 e dia 6). Mesmo ambiente de convite-canais.spec.ts, mais DATABASE_URL (para recuar as datas).
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const FIX = process.env.FIXTURE_BASE || "http://127.0.0.1:4010";
const ADMIN = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
test.describe.configure({ mode: "serial" });

const ip = () => `10.8.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const client = () => pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { origin: APP, "x-forwarded-for": ip() } });
type Mail = { to: string[]; subject: string; html: string; text?: string };
const mails = async (email: string): Promise<Mail[]> => ((await (await fetch(`${FIX}/resend/outbox`)).json()) as Mail[]).filter((m) => m.to.includes(email));
const tokenOf = (m: Mail) => /convite=([A-Za-z0-9_-]+)/.exec(m.html)![1];
let admin: APIRequestContext;
let db: ReturnType<typeof postgres>;
const ids: Record<string, string> = {};

const cron = async () => {
  const r = await (await client()).post("/api/cron", { headers: { authorization: `Bearer ${process.env.CRON_SECRET || "cron-teste"}` } });
  expect(r.status(), await r.text()).toBe(200);
};
const ago = (email: string, interval: string) => db`update waitlist set invited_at = now() - ${interval}::interval where email = ${email}`;
const invite = async (email: string) => {
  expect((await (await client()).post("/api/waitlist", { data: { email } })).status()).toBe(201);
  const w = (await (await admin.get("/api/admin/overview")).json()).waitlist.find((x: { email: string }) => x.email === email);
  ids[email] = w.id;
  const r = await admin.post(`/api/admin/waitlist/${w.id}/invite`);
  expect(r.status()).toBe(201);
};

test.beforeAll(async () => {
  db = postgres(process.env.DATABASE_URL!);
  admin = await client();
  const st = await (await admin.get("/api/auth/status")).json();
  const r = st.hasUsers ? await admin.post("/api/auth/login", { data: ADMIN }) : await admin.post("/api/auth/register", { data: ADMIN });
  expect(r.ok(), await r.text()).toBeTruthy();
});
test.afterAll(async () => { await db.end(); });

test("1. convite recém-enviado não gera lembrete", async () => {
  for (const e of ["l1@exemplo.com", "l2@exemplo.com", "l3@exemplo.com"]) await invite(e);
  await cron();
  for (const e of ["l1@exemplo.com", "l2@exemplo.com", "l3@exemplo.com"]) expect(await mails(e)).toHaveLength(1);
});

test("2. no dia 3 sai o primeiro lembrete, com link novo e válido, uma única vez", async () => {
  await ago("l1@exemplo.com", "3 days 1 hour");
  await ago("l2@exemplo.com", "3 days 1 hour");
  await cron();
  const m = await mails("l1@exemplo.com");
  expect(m).toHaveLength(2);
  expect(m[1].subject).toBe("Seu acesso ao LinkBase está reservado");
  expect(m[1].html).toContain("Lembrete");
  expect(m[1].html).toContain("Enviaremos no máximo mais um lembrete");
  expect(tokenOf(m[1])).not.toBe(tokenOf(m[0]));
  expect((await (await (await client()).post("/api/auth/invite", { data: { invite: tokenOf(m[1]) } })).json()).valid).toBe(true);
  expect((await (await (await client()).post("/api/auth/invite", { data: { invite: tokenOf(m[0]) } })).json()).valid).toBe(true); // o link já compartilhado continua valendo
  expect(await mails("l3@exemplo.com")).toHaveLength(1);
  await cron();
  expect(await mails("l1@exemplo.com")).toHaveLength(2);
});

test("3. no dia 6 sai o último aviso e depois nada mais, mesmo com o tempo passando", async () => {
  await ago("l1@exemplo.com", "6 days 1 hour");
  await cron();
  const m = await mails("l1@exemplo.com");
  expect(m).toHaveLength(3);
  expect(m[2].subject).toMatch(/^Último aviso/);
  expect(m[2].html).toContain("Não enviaremos outros lembretes");
  await cron();
  await ago("l1@exemplo.com", "6 days 20 hours");
  await cron();
  expect(await mails("l1@exemplo.com")).toHaveLength(3);
});

test("4. quem criou a conta com o link do lembrete não recebe mais nada", async () => {
  const lembrete = (await mails("l2@exemplo.com"))[1];
  const reg = await (await client()).post("/api/auth/register", { data: { email: "l2@exemplo.com", password: "senha-forte-123", invite: tokenOf(lembrete) } });
  expect(reg.ok(), await reg.text()).toBeTruthy();
  await ago("l2@exemplo.com", "6 days 1 hour");
  await cron();
  expect(await mails("l2@exemplo.com")).toHaveLength(2);
});

test("5. convite revogado ou pedido sem convite não recebe lembrete", async () => {
  await invite("l4@exemplo.com");
  const ov = await (await admin.get("/api/admin/overview")).json();
  const inv = ov.invites.find((i: { email: string; used_at: string | null }) => i.email === "l4@exemplo.com");
  expect((await admin.post(`/api/admin/invites/${inv.id}/revoke`)).ok()).toBeTruthy();
  await ago("l4@exemplo.com", "6 days 1 hour");
  expect((await (await client()).post("/api/waitlist", { data: { email: "l5@exemplo.com" } })).status()).toBe(201);
  await cron();
  expect(await mails("l4@exemplo.com")).toHaveLength(1);
  expect(await mails("l5@exemplo.com")).toHaveLength(0);
});

test("6. 'Novo convite' pela Central zera a contagem e reinicia o ciclo", async () => {
  await invite("l6@exemplo.com");
  await ago("l6@exemplo.com", "3 days 1 hour");
  await cron();
  expect(await mails("l6@exemplo.com")).toHaveLength(2);
  expect((await admin.post(`/api/admin/waitlist/${ids["l6@exemplo.com"]}/invite`)).status()).toBe(201);
  const [row] = await db`select reminder_count from waitlist where email = 'l6@exemplo.com'`;
  expect(row.reminder_count).toBe(0);
  await cron();
  expect(await mails("l6@exemplo.com")).toHaveLength(3); // convite novo enviado agora; nenhum lembrete extra
  await ago("l6@exemplo.com", "3 days 1 hour");
  await cron();
  expect(await mails("l6@exemplo.com")).toHaveLength(4);
});

test("7. revogar um convite do ciclo revoga também os links dos lembretes e para os lembretes", async () => {
  const valid = async (t: string) => (await (await (await client()).post("/api/auth/invite", { data: { invite: t } })).json()).valid;
  const unico = await (await admin.post("/api/admin/invites", { data: { email: "l7@exemplo.com", days: 7 } })).json(); // convite avulso: fora do ciclo
  await invite("l7@exemplo.com");
  await ago("l7@exemplo.com", "3 days 1 hour");
  await cron();
  const m = (await mails("l7@exemplo.com")).filter((x) => x.html.includes("convite="));
  const [orig, lembrete] = m.slice(-2).map(tokenOf);
  expect(await valid(lembrete)).toBe(true);
  // revoga o convite do lembrete (não o original): o ciclo inteiro cai
  const [r] = await db`select id from invites where token_hash = ${createHash("sha256").update(lembrete).digest("hex")}`;
  expect((await admin.post(`/api/admin/invites/${r.id}/revoke`)).ok()).toBeTruthy();
  expect(await valid(orig)).toBe(false);
  expect(await valid(lembrete)).toBe(false);
  expect(await valid(unico.token)).toBe(true); // o convite avulso para o mesmo e-mail não é afetado
  const antes = (await mails("l7@exemplo.com")).length;
  await ago("l7@exemplo.com", "6 days 1 hour");
  await cron();
  expect(await mails("l7@exemplo.com")).toHaveLength(antes);
});

test("8. criar a conta com um link do ciclo revoga os outros links não usados do ciclo", async () => {
  const valid = async (t: string) => (await (await (await client()).post("/api/auth/invite", { data: { invite: t } })).json()).valid;
  const status = async (t: string) => (await db`select used_at, revoked_at from invites where token_hash = ${createHash("sha256").update(t).digest("hex")}`)[0];
  const unico = await (await admin.post("/api/admin/invites", { data: { email: "l8@exemplo.com", days: 7 } })).json(); // convite avulso: fora do ciclo
  await invite("l8@exemplo.com");
  await ago("l8@exemplo.com", "3 days 1 hour");
  await cron();
  const [orig, lembrete] = (await mails("l8@exemplo.com")).filter((x) => x.html.includes("convite=")).slice(-2).map(tokenOf);
  expect(await valid(orig)).toBe(true);
  // conta criada com o link original: o link do lembrete cai, o usado fica como usado (não revogado)
  const reg = await (await client()).post("/api/auth/register", { data: { email: "l8@exemplo.com", password: "senha-forte-123", invite: orig } });
  expect(reg.ok(), await reg.text()).toBeTruthy();
  expect(await valid(lembrete)).toBe(false);
  expect((await status(lembrete)).revoked_at).not.toBeNull();
  const usado = await status(orig);
  expect(usado.used_at).not.toBeNull();
  expect(usado.revoked_at).toBeNull();
  expect(await valid(unico.token)).toBe(true); // o convite avulso para o mesmo e-mail não é afetado
  // caso do teste 4 (conta criada com o link do lembrete): o convite-base também foi revogado
  const [base] = await db`select i.used_at, i.revoked_at from waitlist w join invites i on i.id = w.invite_id where w.email = 'l2@exemplo.com'`;
  expect(base.used_at).toBeNull();
  expect(base.revoked_at).not.toBeNull();
});

test("9. teto diário: passou do teto em 24 horas, o resto espera a próxima execução (mais antigo primeiro)", async () => {
  const teto = Number.isInteger(Number(process.env.INVITE_REMINDER_DAILY_MAX)) ? Number(process.env.INVITE_REMINDER_DAILY_MAX) : 60;
  await db`update invites set created_at = created_at - interval '25 hours'`; // tira da janela de 24 horas os envios dos testes anteriores, mantendo a ordem
  await invite("l9a@exemplo.com");
  await invite("l9b@exemplo.com");
  // teto - 1 lembretes "já enviados" nas últimas 24 horas (convites para um e-mail da lista que não são o convite-base dele)
  await db`insert into invites (token_hash, email, expires_at)
    select 'teto-' || g || '-' || gen_random_uuid(), 'l1@exemplo.com', now() + interval '1 day' from generate_series(1, ${teto - 1}::int) g`;
  await ago("l9a@exemplo.com", "3 days 2 hours");
  await ago("l9b@exemplo.com", "3 days 1 hour");
  await cron();
  expect(await mails("l9a@exemplo.com")).toHaveLength(2);
  expect(await mails("l9b@exemplo.com")).toHaveLength(1);
  await cron();
  expect(await mails("l9b@exemplo.com")).toHaveLength(1);
  // um envio sai da janela de 24 horas: abre uma vaga e o lembrete que esperava sai
  await db`update invites set created_at = now() - interval '25 hours' where id = (select id from invites where token_hash like 'teto-%' limit 1)`;
  await cron();
  const m = await mails("l9b@exemplo.com");
  expect(m).toHaveLength(2);
  expect(m[1].subject).toBe("Seu acesso ao LinkBase está reservado");
});
