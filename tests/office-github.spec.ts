import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";
import { stepAt, totpAt } from "../src/server/totp";

// Office com o GitHub conectado. Requer banco novo, ALLOW_SIGNUP=false, o servidor de fixtures (porta 4010) e, no servidor:
// OFFICE_GITHUB_TOKEN=tok-gh-teste OFFICE_GITHUB_REPO=acme/linkbase OFFICE_GITHUB_API_BASE=http://127.0.0.1:4010/office-gh
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const FX = "http://127.0.0.1:4010";
const ADMIN = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
test.describe.configure({ mode: "serial" });

let admin: APIRequestContext;
const eng = async () => {
  const d = await (await admin.get("/api/office/departments/engenharia")).json();
  return { d, m: Object.fromEntries(d.metrics.map((x: { key: string }) => [x.key, x])) as Record<string, { value: number | null; text_value: string | null; source: string; prev_value: number | null }> };
};
const collect = async () => ((await (await admin.post("/api/office/collect", { data: { department_id: "engenharia", tool_id: "github.repositorio" } })).json()).results as { status: string; metrics: number; error?: string }[])[0];

test.beforeAll(async () => {
  admin = await pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { origin: APP, "x-forwarded-for": "10.3.0.1" } });
  const st = await (await admin.get("/api/auth/status")).json();
  expect((st.hasUsers ? await admin.post("/api/auth/login", { data: ADMIN }) : await admin.post("/api/auth/register", { data: ADMIN })).ok()).toBeTruthy();
  const { secret } = await (await admin.post("/api/office/mfa/setup", { data: { password: ADMIN.password } })).json();
  const ok = await admin.post("/api/office/mfa/confirm", { data: { code: totpAt(secret, stepAt()) } });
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
