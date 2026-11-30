import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";
import postgres from "postgres";

// Office fechado e isolado. Requer banco novo, ALLOW_SIGNUP=false, SEM OWNER_EMAIL, e DATABASE_URL + CRON_SECRET no ambiente do teste.
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const ADMIN = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
test.describe.configure({ mode: "serial" });

let admin: APIRequestContext;
const cron = () => admin.post("/api/cron", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });

test.beforeAll(async () => {
  admin = await pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { origin: APP, "x-forwarded-for": "10.4.0.1" } });
  const st = await (await admin.get("/api/auth/status")).json();
  expect((st.hasUsers ? await admin.post("/api/auth/login", { data: ADMIN }) : await admin.post("/api/auth/register", { data: ADMIN })).ok()).toBeTruthy();
});

test("1. sem OWNER_EMAIL o Office não existe para ninguém, nem para a primeira conta (que administra o app)", async ({ browser }) => {
  const ov = await admin.get("/api/admin/overview");
  expect(ov.status()).toBe(200); // administra o app pela regra da primeira conta
  expect((await ov.json()).office).toBe(false);
  for (const path of ["status", "overview", "tasks", "audit"]) expect((await admin.get(`/api/office/${path}`)).status(), path).toBe(404);
  expect((await admin.post("/api/office/mfa/setup", { data: { password: ADMIN.password } })).status()).toBe(404);
  const ctx = await browser.newContext();
  expect((await ctx.request.post(`${APP}/api/auth/login`, { data: ADMIN, headers: { origin: APP } })).ok()).toBeTruthy();
  const page = await ctx.newPage();
  expect((await page.goto(`${APP}/office`))?.status()).toBe(404);
  await ctx.close();
});

test("2. as migrações do Office são separadas: se falharem, o Office fica indisponível e o LinkBase segue funcionando", async () => {
  test.skip(!process.env.DATABASE_URL || !process.env.CRON_SECRET, "exige DATABASE_URL e CRON_SECRET");
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1, onnotice: () => {} });
  const names = async () => (await sql`select name from schema_migrations order by name`).map((r) => r.name as string);
  try {
    // até aqui ninguém abriu o Office nem rodou o agendador: só as migrações do app existem
    expect(await names()).toHaveLength(14);
    expect((await names()).some((n) => n.includes("office"))).toBe(false);
    // provoca a falha: uma tabela incompatível no lugar da que a migração 010 preenche
    await sql`create schema office`;
    await sql`create table office.departments (x int)`;
    expect((await cron()).status()).toBe(200); // o agendador do LinkBase roda do mesmo jeito
    expect(await names()).toHaveLength(14); // a migração do Office falhou inteira, sem deixar nada pela metade
    expect((await sql`select count(*)::int as n from information_schema.tables where table_schema = 'office'`)[0].n).toBe(1);
    // o app continua de pé
    expect((await admin.get("/api/health")).status()).toBe(200);
    expect((await (await admin.get("/api/auth/me")).json()).admin).toBe(true);
    const made = await admin.post("/api/items", { data: { kind: "note", text: "nota criada com o Office quebrado" } });
    expect(made.ok(), await made.text()).toBeTruthy();
    expect((await admin.get("/api/items?limit=5")).status()).toBe(200);
    // corrigida a causa, a execução seguinte do agendador aplica as migrações do Office e abre o primeiro ciclo
    await sql`drop schema office cascade`;
    expect((await cron()).status()).toBe(200);
    expect((await names()).filter((n) => n.includes("office"))).toEqual(["010_office.sql", "011_office_agents.sql", "012_office_orchestration.sql", "013_office_reports.sql", "014_office_origem.sql", "015_office_centers.sql"]);
    expect((await sql`select count(*)::int as n from office.departments`)[0].n).toBe(12);
    expect((await sql`select status from office.cycles`)[0].status).toBe("completo");
  } finally {
    await sql.end();
  }
});

test("3. o agendador apaga limites de tentativa e sessões vencidos e preserva os vigentes", async () => {
  test.skip(!process.env.DATABASE_URL || !process.env.CRON_SECRET, "exige DATABASE_URL e CRON_SECRET");
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1, onnotice: () => {} });
  try {
    const [u] = await sql`select id from users where email = ${ADMIN.email}`;
    await sql`insert into rate_limits (key, count, window_start) values ('teste-velho', 3, now() - interval '3 days'), ('teste-vigente', 3, now())`;
    await sql`insert into sessions (id, user_id, user_agent, expires_at) values ('teste-sessao-vencida', ${u.id}, 'teste', now() - interval '1 day'), ('teste-sessao-vigente', ${u.id}, 'teste', now() + interval '1 day')`;
    expect((await cron()).status()).toBe(200);
    expect((await sql`select key from rate_limits where key like 'teste-%' order by key`).map((r) => r.key)).toEqual(["teste-vigente"]);
    expect((await sql`select id from sessions where id like 'teste-sessao-%' order by id`).map((r) => r.id)).toEqual(["teste-sessao-vigente"]);
    await sql`delete from rate_limits where key like 'teste-%'`;
    await sql`delete from sessions where id like 'teste-sessao-%'`;
  } finally {
    await sql.end();
  }
});
