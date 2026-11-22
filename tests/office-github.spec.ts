import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";
import postgres from "postgres";
import { stepAt, totpAt } from "../src/server/totp";

// Office com o GitHub conectado. Requer banco novo, OWNER_EMAIL=renan@exemplo.com, DATABASE_URL no ambiente do teste (o fluxo 3 adianta a espera entre tentativas), ALLOW_SIGNUP=false, o servidor de fixtures (porta 4010) e, no servidor:
// OFFICE_GITHUB_TOKEN=tok-gh-teste OFFICE_GITHUB_REPO=acme/linkbase OFFICE_GITHUB_API_BASE=http://127.0.0.1:4010/office-gh
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const FX = "http://127.0.0.1:4010";
const ADMIN = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
test.describe.configure({ mode: "serial" });

let admin: APIRequestContext;
let secret = "";
let usedStep = 0;
const eng = async () => {
  const d = await (await admin.get("/api/office/departments/engenharia")).json();
  return { d, m: Object.fromEntries(d.metrics.map((x: { key: string }) => [x.key, x])) as Record<string, { value: number | null; text_value: string | null; source: string; prev_value: number | null }> };
};
const collect = async () => ((await (await admin.post("/api/office/collect", { data: { department_id: "engenharia", tool_id: "github.repositorio" } })).json()).results as { status: string; metrics: number; error?: string }[])[0];

test.beforeAll(async () => {
  admin = await pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { origin: APP, "x-forwarded-for": "10.3.0.1" } });
  const st = await (await admin.get("/api/auth/status")).json();
  expect((st.hasUsers ? await admin.post("/api/auth/login", { data: ADMIN }) : await admin.post("/api/auth/register", { data: ADMIN })).ok()).toBeTruthy();
  secret = (await (await admin.post("/api/office/mfa/setup", { data: { password: ADMIN.password } })).json()).secret;
  usedStep = stepAt() - 1;
  const ok = await admin.post("/api/office/mfa/confirm", { data: { code: totpAt(secret, usedStep) } });
  expect(ok.status(), await ok.text()).toBe(200);
  await (await pwRequest.newContext()).get(`${FX}/office-fx/mode?fail=0`);
});

test("1. GitHub conectado: métricas vêm da API, com origem, e o token não aparece em lugar nenhum", async () => {
  const ov = await (await admin.get("/api/office/overview")).json();
  expect(ov.integrations.find((i: { id: string }) => i.id === "github").connected).toBe(true);
  expect(await collect()).toMatchObject({ status: "ok", metrics: 5 });
  const { d, m } = await eng();
  expect(m.gh_ultimo_commit.text_value).toBe("abc1234");
  expect(m.gh_commits_3d.value).toBe(4);
  expect(m.gh_prs_abertos.value).toBe(2);
  expect(m.gh_issues_abertas.value).toBe(3); // 5 itens abertos menos 2 PRs
  expect(m.gh_prs_abertos.source).toBe("API do GitHub (token só de leitura)");
  const audit = await (await admin.get("/api/office/audit?limit=100")).json();
  for (const body of [ov, d, audit]) expect(JSON.stringify(body)).not.toContain("tok-gh-teste");
});

test("2. API fora do ar: a coleta registra o erro, não zera nem inventa valor, e o último retrato válido continua", async () => {
  const fx = await pwRequest.newContext();
  await fx.get(`${FX}/office-fx/mode?fail=1`);
  try {
    expect(await collect()).toMatchObject({ status: "erro", metrics: 0, error: "GitHub respondeu 500." });
    const { d, m } = await eng();
    expect(m.gh_prs_abertos.value).toBe(2); // ainda o valor da última coleta boa
    expect(d.runs[0]).toMatchObject({ tool_id: "github.repositorio", status: "erro", error: "GitHub respondeu 500.", metrics_count: 0 });
    const rows = (await (await admin.get("/api/office/audit?limit=100")).json()).rows as { action: string; result: string; tool: string }[];
    expect(rows.find((r) => r.action === "coleta.executar")).toMatchObject({ result: "erro", tool: "github.repositorio" });
  } finally {
    await fx.get(`${FX}/office-fx/mode?fail=0`);
  }
  expect(await collect()).toMatchObject({ status: "ok", metrics: 5 });
  expect((await eng()).m.gh_prs_abertos.prev_value).toBe(2);
  expect((await (await admin.get("/api/office/audit/verify")).json()).ok).toBe(true);
});

test("3. ciclo com a fonte fora do ar: espera entre tentativas, esgota em 3, fecha parcial e abre achado; normalizou, o achado se resolve", async () => {
  test.skip(!process.env.DATABASE_URL, "exige DATABASE_URL para adiantar a espera entre tentativas");
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1, onnotice: () => {} });
  const fx = await pwRequest.newContext();
  type S = { id: string; tool_id: string; status: string; attempts: number; last_error: string | null; run_after: string };
  const view = async (id: string) => (await (await admin.get(`/api/office/cycles/${id}`)).json()) as { cycle: { status: string; ok: number; erro: number; pendentes: number }; steps: S[] };
  const gh = async (id: string) => (await view(id)).steps.find((x) => x.tool_id === "github.repositorio")!;
  const resume = async () => (await (await admin.post("/api/office/cycles/resume")).json()).processed as number;
  const findings = async () => (await (await admin.get("/api/office/overview")).json()).findings as { kind: string; title: string }[];
  await fx.get(`${FX}/office-fx/mode?fail=1`);
  try {
    const id = (await (await admin.post("/api/office/cycles")).json()).cycle.id as string;
    expect((await view(id)).cycle).toMatchObject({ status: "em_andamento", ok: 11, erro: 0, pendentes: 1 }); // as outras 11 etapas não esperam pela que falhou
    let s = await gh(id);
    expect(s).toMatchObject({ status: "pendente", attempts: 1, last_error: "GitHub respondeu 500." });
    expect(new Date(s.run_after).getTime()).toBeGreaterThan(Date.now() + 30_000); // espera antes da 2ª tentativa
    expect(await resume()).toBe(0); // antes da espera vencer, nada roda
    await sql`update office.cycle_steps set run_after = now() where id = ${s.id}`;
    expect(await resume()).toBe(1);
    s = await gh(id);
    expect(s).toMatchObject({ status: "pendente", attempts: 2 });
    expect(new Date(s.run_after).getTime()).toBeGreaterThan(Date.now() + 240_000); // espera maior antes da 3ª
    await sql`update office.cycle_steps set run_after = now() where id = ${s.id}`;
    expect(await resume()).toBe(1);
    expect(await gh(id)).toMatchObject({ status: "erro", attempts: 3, last_error: "GitHub respondeu 500." });
    expect((await view(id)).cycle).toMatchObject({ status: "parcial", ok: 11, erro: 1, pendentes: 0 });
    expect(await resume()).toBe(0); // esgotou: não tenta uma 4ª vez
    expect((await findings()).find((f) => f.kind === "coleta.falha")?.title).toBe("A coleta github.repositorio falhou 3 vezes");

    await fx.get(`${FX}/office-fx/mode?fail=0`);
    await sql`update office.cycle_steps set status = 'pendente', attempts = 0, run_after = now(), finished_at = null where id = ${s.id}`;
    await sql`update office.cycles set status = 'em_andamento', finished_at = null where id = ${id}`;
    expect(await resume()).toBe(1);
    expect((await view(id)).cycle).toMatchObject({ status: "completo", ok: 12, erro: 0 });
    const now = await findings();
    expect(now.some((f) => f.kind === "coleta.falha")).toBe(false);
    // com build e GitHub coletados, o orquestrador aponta que a produção não está no último commit do ramo principal
    expect(now.find((f) => f.kind === "producao.atras")?.title).toBe("A produção não está no último commit do ramo principal");
    expect((await (await admin.get("/api/office/audit/verify")).json()).ok).toBe(true);
  } finally {
    await fx.get(`${FX}/office-fx/mode?fail=0`);
    await sql.end();
  }
});

test("4. cinco códigos errados bloqueiam o Office até para o código certo; e só uma sessão fica aberta por vez", async () => {
  test.skip(!process.env.DATABASE_URL, "exige DATABASE_URL para conferir e desfazer o bloqueio");
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1, onnotice: () => {} });
  const wrong = (n: number) => (totpAt(secret, stepAt() + 500 + n) === totpAt(secret, stepAt()) ? "000001" : totpAt(secret, stepAt() + 500 + n));
  const code = () => totpAt(secret, (usedStep = Math.max(usedStep + 1, stepAt() - 1)));
  try {
    const other = await pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { origin: APP, "x-forwarded-for": "10.3.0.2" } });
    expect((await other.post("/api/auth/login", { data: ADMIN })).ok()).toBeTruthy();
    for (let i = 1; i <= 5; i++) {
      const r = await other.post("/api/office/mfa/verify", { data: { code: wrong(i) } });
      expect(r.status(), `erro ${i}`).toBe(403);
      expect((await r.json()).data.codigo).toBe("MFA_CODIGO");
    }
    const [m] = await sql`select failed_count, locked_until > now() + interval '14 minutes' as curto, locked_until < now() + interval '16 minutes' as nao_longo from office.mfa`;
    expect(m).toMatchObject({ failed_count: 5, curto: true, nao_longo: true });
    // bloqueado: nem o código certo entra, e a tentativa não avança o contador de códigos usados
    const blocked = await other.post("/api/office/mfa/verify", { data: { code: totpAt(secret, usedStep + 1) } });
    expect(blocked.status()).toBe(403);
    expect((await blocked.json()).data.codigo).toBe("MFA_BLOQUEADA");
    // a sessão que já estava aberta continua, mas não consegue autorizar nada que peça código
    expect((await admin.get("/api/office/overview")).status()).toBe(200);
    const audit = (await (await admin.get("/api/office/audit?limit=10")).json()).rows as { action: string; result: string; detail: Record<string, unknown> }[];
    expect(audit.filter((r) => r.action === "mfa.codigo" && r.result === "negado").length).toBeGreaterThanOrEqual(6);
    expect(audit.find((r) => r.detail.motivo === "bloqueado por tentativas")?.detail.ip).toBe("10.3.0.2");
    expect(audit.find((r) => r.detail.erros_seguidos === 5)?.detail.bloqueado_ate).toBeTruthy();

    // passado o bloqueio, o código certo entra, zera o contador e encerra a outra sessão aberta
    await sql`update office.mfa set locked_until = now() - interval '1 second'`;
    const ok = await other.post("/api/office/mfa/verify", { data: { code: code() } });
    expect(ok.status(), await ok.text()).toBe(200);
    expect(Number((await sql`select failed_count from office.mfa`)[0].failed_count)).toBe(0);
    expect((await other.get("/api/office/overview")).status()).toBe(200);
    const first = await admin.get("/api/office/overview");
    expect(first.status()).toBe(403); // a primeira sessão perdeu a elevação
    expect((await first.json()).data.codigo).toBe("MFA_NECESSARIA");
    expect(Number((await sql`select count(*)::int as n from office.elevations`)[0].n)).toBe(1);
  } finally {
    await sql.end();
  }
});
