import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";
import { join } from "node:path";
import postgres from "postgres";
import { b32encode, stepAt, totpAt } from "../src/server/totp";

// LinkBase Office — Fases 2 a 6 e 2ª onda (centros). Requer banco novo, ALLOW_SIGNUP=false, OWNER_EMAIL="renan@exemplo.com,convidada-office@exemplo.com"
// (a convidada vira administradora do app, mas não é a criadora) e nenhuma variável OFFICE_GITHUB_* (o GitHub conectado é testado em office-github.spec.ts).
// Com CRON_SECRET igual ao do servidor, o teste 7 também verifica o batimento do agendador. O teste 8 (orquestração) exige DATABASE_URL e CRON_SECRET.
// Com DATABASE_URL no ambiente do teste, o teste 6 também tenta adulterar o registro direto no banco.
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const ADMIN = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
const GUEST = { name: "Convidada", email: "convidada-office@exemplo.com", password: "senha-forte-123" };
const SHOTS = join(__dirname, "screenshots");
test.describe.configure({ mode: "serial" });

let admin: APIRequestContext, guest: APIRequestContext, anon: APIRequestContext;
let secret = "";
let lastStep = 0;
const ip = () => `10.2.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const client = () => pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { origin: APP, "x-forwarded-for": ip() } });
const codigo = async (r: { json: () => Promise<{ data?: { codigo?: string } }> }) => (await r.json()).data?.codigo;

// Cada código vale uma vez: usa o menor passo ainda não usado dentro da tolerância (±1) e espera o próximo se preciso.
async function freshCode() {
  for (;;) {
    const cur = stepAt();
    const window = Date.now() % 30_000 > 26_000 ? [cur, cur + 1] : [cur - 1, cur, cur + 1];
    const s = window.find((x) => x > lastStep);
    if (s !== undefined) {
      lastStep = s;
      return totpAt(secret, s);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
const task = async (data: Record<string, unknown>) => {
  const r = await admin.post("/api/office/tasks", { data });
  expect(r.status(), await r.text()).toBe(201);
  return (await r.json()).task as { id: string; code: string; status: string; level: number };
};
const move = (id: string, to: string, extra: Record<string, unknown> = {}) => admin.post(`/api/office/tasks/${id}/transition`, { data: { to, ...extra } });
const moveOk = async (id: string, to: string, extra: Record<string, unknown> = {}) => {
  const r = await move(id, to, extra);
  expect(r.status(), `${to}: ${await r.text()}`).toBe(200);
};
const evidence = (id: string, data: Record<string, unknown>) => admin.post(`/api/office/tasks/${id}/evidence`, { data });

test.beforeAll(async () => {
  admin = await client();
  guest = await client();
  anon = await client();
  const st = await (await admin.get("/api/auth/status")).json();
  const r = st.hasUsers ? await admin.post("/api/auth/login", { data: ADMIN }) : await admin.post("/api/auth/register", { data: ADMIN });
  expect(r.ok(), await r.text()).toBeTruthy();
  // E-mail de administrador só entra com convite emitido para ele: sem convite ou com convite sem e-mail, ninguém registra o endereço alheio
  const aberto = await (await admin.post("/api/admin/invites", { data: { days: 1 } })).json();
  expect((await guest.post("/api/auth/register", { data: GUEST })).status()).toBe(403);
  const semEmail = await guest.post("/api/auth/register", { data: { ...GUEST, invite: aberto.token } });
  expect(semEmail.status(), await semEmail.text()).toBe(403);
  const inv = await (await admin.post("/api/admin/invites", { data: { days: 1, email: GUEST.email } })).json();
  const g = await guest.post("/api/auth/register", { data: { ...GUEST, invite: inv.token } });
  expect(g.status(), await g.text()).toBe(201);
});

test("1. blindagem: só o criador alcança o Office; para qualquer outro, com ou sem login, as rotas respondem 404 como se não existissem", async () => {
  const paths = ["status", "overview", "tasks", "audit", "audit/verify", "departments/engenharia", "cycles", "meetings", "intel", "finance", "roadmap", "security"];
  // o criador abre o Office uma vez: é isso (ou o agendador) que cria as tabelas onde as tentativas dos outros ficam registradas
  expect(await (await admin.get("/api/office/status")).json()).toMatchObject({ mfa: "ausente", elevated: false });
  const missing = await (await anon.get("/api/office/rota-que-nao-existe")).text();
  // sem sessão: mesma resposta de uma rota inexistente
  for (const path of paths) {
    const r = await anon.get(`/api/office/${path}`);
    expect(r.status(), path).toBe(404);
    expect(await r.text()).toBe(missing);
  }
  // a convidada é administradora do app (segundo e-mail de OWNER_EMAIL), mas não é a criadora: 404 em tudo
  const ga = await guest.get("/api/admin/overview");
  expect(ga.status()).toBe(200);
  expect((await ga.json()).office).toBe(false);
  for (const path of paths) {
    const r = await guest.get(`/api/office/${path}`);
    expect(r.status(), path).toBe(404);
    expect(await r.text()).toBe(missing);
  }
  for (const [path, data] of [["tasks", { department_id: "engenharia", title: "x" }], ["mfa/setup", { password: GUEST.password }], ["mfa/verify", { code: "000000" }], ["mfa/confirm", { code: "000000" }], ["collect", {}], ["cycles", {}], ["lock", {}]] as const)
    expect((await guest.post(`/api/office/${path}`, { data })).status(), path).toBe(404);

  // token da extensão, até o do criador e com permissão de análise, não entra
  for (const scopes of [["captura"], ["captura", "analise"]]) {
    const tok = await (await admin.post("/api/ext/tokens", { data: { name: "Navegador", scopes } })).json();
    const ext = await pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { authorization: `Bearer ${tok.token}` } });
    for (const path of ["status", "overview"]) expect((await ext.get(`/api/office/${path}`)).status(), `${scopes} ${path}`).toBe(404);
  }
  // sessão do criador com um cabeçalho Authorization qualquer também não
  expect((await admin.get("/api/office/status", { headers: { authorization: "Bearer qualquer-coisa" } })).status()).toBe(404);

  // criador com sessão válida, mas sem segundo fator: vê só o estado; o resto pede o segundo fator
  expect((await (await admin.get("/api/admin/overview")).json()).office).toBe(true);
  expect(await (await admin.get("/api/office/status")).json()).toMatchObject({ mfa: "ausente", elevated: false });
  for (const path of ["overview", "tasks", "audit", "audit/verify", "cycles"]) {
    const r = await admin.get(`/api/office/${path}`);
    expect(r.status(), path).toBe(403);
    expect(await codigo(r)).toBe("MFA_NECESSARIA");
  }
  expect((await admin.post("/api/office/tasks", { data: { department_id: "engenharia", title: "x" } })).status()).toBe(403);

  // escrita sem o cabeçalho Origin do próprio site é recusada, mesmo com a sessão do criador
  const noOrigin = await pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { "x-forwarded-for": ip() } });
  expect((await noOrigin.post("/api/auth/login", { data: ADMIN })).ok()).toBeTruthy();
  expect((await noOrigin.get("/api/office/status")).status()).toBe(200);
  expect((await noOrigin.post("/api/office/lock")).status()).toBe(403);
  expect((await noOrigin.post("/api/office/lock", { headers: { origin: "https://outro-site.exemplo" } })).status()).toBe(403);
});

test("2. segundo fator: vetor da RFC 6238, ativação com senha, código de uso único, elevação presa à sessão, bloqueio", async () => {
  // RFC 6238, apêndice B (SHA-1): segredo "12345678901234567890", T = 59 s → 94287082 (6 dígitos: 287082)
  const rfc = b32encode(Buffer.from("12345678901234567890"));
  expect(totpAt(rfc, 1)).toBe("287082");
  expect(totpAt(rfc, Math.floor(1111111109 / 30))).toBe("081804");

  expect((await admin.post("/api/office/mfa/setup", { data: { password: "senha-errada" } })).status()).toBe(403);
  const s = await admin.post("/api/office/mfa/setup", { data: { password: ADMIN.password } });
  expect(s.status(), await s.text()).toBe(200);
  const body = await s.json();
  secret = body.secret;
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  expect(body.uri).toContain("otpauth://totp/");
  expect((await (await admin.get("/api/office/status")).json()).mfa).toBe("pendente");
  expect((await admin.get("/api/office/overview")).status()).toBe(403); // chave gerada ainda não abre nada

  const bad = await admin.post("/api/office/mfa/confirm", { data: { code: "000000" === totpAt(secret, stepAt()) ? "111111" : "000000" } });
  expect(bad.status()).toBe(403);
  expect(await codigo(bad)).toBe("MFA_CODIGO");

  const code = await freshCode();
  const ok = await admin.post("/api/office/mfa/confirm", { data: { code } });
  expect(ok.status(), await ok.text()).toBe(200);
  expect(await (await admin.get("/api/office/status")).json()).toMatchObject({ mfa: "ativa", elevated: true });
  expect((await admin.get("/api/office/overview")).status()).toBe(200);

  // o mesmo código não vale de novo
  const replay = await admin.post("/api/office/mfa/verify", { data: { code } });
  expect(replay.status()).toBe(403);
  expect(await codigo(replay)).toBe("MFA_CODIGO");
  expect((await admin.post("/api/office/mfa/setup", { data: { password: ADMIN.password } })).status()).toBe(409);

  // outra sessão do mesmo administrador não herda a elevação
  const other = await client();
  expect((await other.post("/api/auth/login", { data: ADMIN })).ok()).toBeTruthy();
  expect(await (await other.get("/api/office/status")).json()).toMatchObject({ mfa: "ativa", elevated: false });
  expect((await other.get("/api/office/overview")).status()).toBe(403);

  // bloquear encerra a elevação; entrar de novo pede código novo
  expect((await admin.post("/api/office/lock")).ok()).toBeTruthy();
  expect((await admin.get("/api/office/overview")).status()).toBe(403);
  const back = await admin.post("/api/office/mfa/verify", { data: { code: await freshCode() } });
  expect(back.status(), await back.text()).toBe(200);
});

test("3. começa vazio; máquina de estados; concluir exige evidência verificável", async () => {
  const ov = await (await admin.get("/api/office/overview")).json();
  expect(ov.departments).toHaveLength(12);
  expect(ov.departments.every((d: { open: number }) => d.open === 0)).toBe(true);
  expect(ov.totals).toEqual({});
  for (const k of ["approvals", "validations", "blocked", "overdue", "failed"]) expect(ov.desk[k], k).toHaveLength(0);
  expect((await (await admin.get("/api/office/tasks")).json()).tasks).toHaveLength(0);

  expect((await admin.post("/api/office/tasks", { data: { title: "Sem sala" } })).status()).toBe(400);
  expect((await admin.post("/api/office/tasks", { data: { department_id: "inexistente", title: "x" } })).status()).toBe(400);
  expect((await admin.post("/api/office/tasks", { data: { department_id: "engenharia", title: "x", level: 4 } })).status()).toBe(400);

  const t = await task({ department_id: "engenharia", title: "Registrar versão em produção", objective: "Saber o que está no ar", priority: "alta" });
  expect(t).toMatchObject({ code: "LB-0001", status: "backlog", level: 1 });

  // pular etapas é recusado
  for (const to of ["concluida", "em_execucao", "autorizada", "em_validacao", "estado-que-nao-existe"]) {
    const r = await move(t.id, to);
    expect([400, 409], to).toContain(r.status());
  }
  expect(await codigo(await move(t.id, "concluida"))).toBe("TRANSICAO_INVALIDA");

  await moveOk(t.id, "planejada");
  await moveOk(t.id, "autorizada"); // nível 1: sem aprovação
  // bloqueio exige motivo e só devolve ao estado anterior
  expect((await move(t.id, "bloqueada")).status()).toBe(400);
  await moveOk(t.id, "bloqueada", { note: "Aguardando acesso ao repositório" });
  expect((await move(t.id, "em_execucao")).status()).toBe(409);
  await moveOk(t.id, "autorizada");
  await moveOk(t.id, "em_execucao");
  await moveOk(t.id, "em_validacao");

  // sem evidência não conclui; nota sozinha não comprova
  let r = await move(t.id, "concluida");
  expect(r.status()).toBe(409);
  expect(await codigo(r)).toBe("EVIDENCIA_OBRIGATORIA");
  expect((await evidence(t.id, { kind: "nota", ref: "Conferi no painel" })).status()).toBe(201);
  expect(await codigo(await move(t.id, "concluida"))).toBe("EVIDENCIA_OBRIGATORIA");
  expect((await evidence(t.id, { kind: "link", ref: "javascript:alert(1)" })).status()).toBe(400);
  expect((await evidence(t.id, { kind: "link", ref: "sem-protocolo.com" })).status()).toBe(400);
  expect((await evidence(t.id, { kind: "outro", ref: "x" })).status()).toBe(400);
  expect((await evidence(t.id, { kind: "registro", ref: "commit cc45949" })).status()).toBe(201);
  await moveOk(t.id, "concluida");

  // encerrada: nada mais muda
  for (const to of ["em_execucao", "backlog", "cancelada"]) expect((await move(t.id, to)).status(), to).toBe(409);
  r = await admin.patch(`/api/office/tasks/${t.id}`, { data: { priority: "baixa" } });
  expect(await codigo(r)).toBe("TAREFA_ENCERRADA");
  expect(await codigo(await evidence(t.id, { kind: "registro", ref: "depois" }))).toBe("TAREFA_ENCERRADA");

  const d = await (await admin.get(`/api/office/tasks/${t.id}`)).json();
  expect(d.task.status).toBe("concluida");
  expect(d.allowed).toEqual([]);
  expect(d.evidence).toHaveLength(2);
  expect(d.history.map((h: { action: string }) => h.action)).toEqual(expect.arrayContaining(["tarefa.criar", "tarefa.transicao", "tarefa.evidencia"]));

  // falha e cancelamento exigem motivo
  const f = await task({ department_id: "operacoes", title: "Verificar agendador" });
  await moveOk(f.id, "planejada");
  await moveOk(f.id, "autorizada");
  await moveOk(f.id, "em_execucao");
  expect(await codigo(await move(f.id, "falha"))).toBe("MOTIVO_OBRIGATORIO");
  await moveOk(f.id, "falha", { note: "Sem credencial de leitura" });
  expect((await (await admin.get("/api/office/overview")).json()).desk.failed).toHaveLength(1);
  expect((await move(f.id, "cancelada")).status()).toBe(400);
  await moveOk(f.id, "cancelada", { note: "Refeita na Fase 3" });
});

test("4. aprovação: nível 2 pede código novo, nível 3 pede código e confirmação; escopo trava depois de autorizado", async () => {
  const t2 = await task({ department_id: "marketing", title: "Publicar página de campanha", level: 2 });
  await moveOk(t2.id, "planejada");
  let ov = await (await admin.get("/api/office/overview")).json();
  expect(ov.desk.approvals.map((x: { code: string }) => x.code)).toContain(t2.code); // aparece na Mesa do CEO
  expect(ov.departments.find((d: { id: string }) => d.id === "marketing").awaiting).toBe(1);

  // sem código não autoriza: uma sessão aberta não basta
  const no = await move(t2.id, "autorizada");
  expect(no.status()).toBe(403);
  expect(await codigo(no)).toBe("MFA_CODIGO");
  expect((await (await admin.get(`/api/office/tasks/${t2.id}`)).json()).task.status).toBe("planejada");

  // antes de autorizar, o escopo ainda muda
  expect((await admin.patch(`/api/office/tasks/${t2.id}`, { data: { title: "Publicar página da campanha de abas" } })).status()).toBe(200);
  await moveOk(t2.id, "autorizada", { code: await freshCode(), note: "Aprovado para a campanha de dezembro" });

  // depois de autorizar: título, descrição, nível e departamento ficam travados; prioridade e prazo não
  for (const data of [{ title: "Outra coisa" }, { description: "escopo maior" }, { level: 1 }, { department_id: "vendas" }]) {
    const r = await admin.patch(`/api/office/tasks/${t2.id}`, { data });
    expect(r.status(), JSON.stringify(data)).toBe(409);
    expect(await codigo(r)).toBe("ESCOPO_TRAVADO");
  }
  expect((await admin.patch(`/api/office/tasks/${t2.id}`, { data: { priority: "critica", due_at: "2020-01-01T12:00:00.000Z" } })).status()).toBe(200);
  ov = await (await admin.get("/api/office/overview")).json();
  expect(ov.desk.overdue.map((x: { code: string }) => x.code)).toContain(t2.code);
  const h2 = (await (await admin.get(`/api/office/tasks/${t2.id}`)).json()).history as { action: string; detail: Record<string, unknown> }[];
  expect(h2.find((h) => h.action === "tarefa.autorizar")?.detail).toMatchObject({ de: "planejada", para: "autorizada", nivel: 2, segundo_fator: true });

  // rejeição exige motivo e fica registrada
  const t3 = await task({ department_id: "vendas", title: "Mudar preço do Pro", level: 2 });
  await moveOk(t3.id, "planejada");
  expect(await codigo(await move(t3.id, "backlog"))).toBe("MOTIVO_OBRIGATORIO");
  await moveOk(t3.id, "backlog", { note: "Sem dados de conversão ainda" });
  const h3 = (await (await admin.get(`/api/office/tasks/${t3.id}`)).json()).history as { action: string }[];
  expect(h3.map((h) => h.action)).toContain("tarefa.rejeitar");

  // nível 3: sem confirmação nem chega a gastar o código
  const t4 = await task({ department_id: "engenharia", title: "Deploy em produção da Fase 2", level: 3 });
  await moveOk(t4.id, "planejada");
  const c = await move(t4.id, "autorizada", { code: "000000" });
  expect(c.status()).toBe(400);
  expect(await codigo(c)).toBe("CONFIRMACAO_OBRIGATORIA");
  expect((await move(t4.id, "autorizada", { confirm: t4.code })).status()).toBe(403); // confirmação sem código
  await moveOk(t4.id, "autorizada", { confirm: t4.code, code: await freshCode() });
});

test("5. dependências entre departamentos e mudança de responsável", async () => {
  const a = await task({ department_id: "produto", title: "Analisar viabilidade" });
  const b = await task({ department_id: "engenharia", title: "Estimar esforço" });
  expect((await admin.post(`/api/office/tasks/${b.id}/deps`, { data: { depends_on: a.code } })).status()).toBe(201);
  expect((await admin.post(`/api/office/tasks/${b.id}/deps`, { data: { depends_on: b.code } })).status()).toBe(400);
  expect((await admin.post(`/api/office/tasks/${b.id}/deps`, { data: { depends_on: "LB-9999" } })).status()).toBe(404);
  const cyc = await admin.post(`/api/office/tasks/${a.id}/deps`, { data: { depends_on: b.code } });
  expect(cyc.status()).toBe(409);
  expect(await codigo(cyc)).toBe("CICLO");

  await moveOk(b.id, "planejada");
  await moveOk(b.id, "autorizada");
  const blocked = await move(b.id, "em_execucao");
  expect(blocked.status()).toBe(409);
  expect(await codigo(blocked)).toBe("DEPENDENCIA_ABERTA");
  // depois de autorizada, a dependência não pode ser removida para furar a ordem
  expect((await admin.delete(`/api/office/tasks/${b.id}/deps/${a.id}`)).status()).toBe(409);

  // responsabilidade muda de sala com registro próprio
  expect((await admin.patch(`/api/office/tasks/${a.id}`, { data: { department_id: "dados" } })).status()).toBe(200);
  const da = await (await admin.get(`/api/office/tasks/${a.id}`)).json();
  expect(da.task.department_id).toBe("dados");
  expect(da.history.find((h: { action: string }) => h.action === "tarefa.responsavel").detail).toEqual({ de: "produto", para: "dados" });
  expect(da.dependents.map((x: { code: string }) => x.code)).toEqual([b.code]);

  for (const to of ["planejada", "autorizada", "em_execucao", "em_validacao"]) await moveOk(a.id, to);
  expect((await evidence(a.id, { kind: "link", ref: "https://linkbaseapp.netlify.app/privacidade" })).status()).toBe(201);
  await moveOk(a.id, "concluida");
  await moveOk(b.id, "em_execucao");
  expect((await (await admin.get("/api/office/departments/engenharia")).json()).tasks.map((x: { code: string }) => x.code)).toContain(b.code);
  expect((await (await admin.get("/api/office/tasks?status=em_execucao&dept=engenharia")).json()).tasks.map((x: { code: string }) => x.code)).toEqual([b.code]);
});

test("6. trilha de auditoria: íntegra, sem segredo, e o banco recusa alteração e exclusão", async () => {
  const log = await (await admin.get("/api/office/audit?limit=200")).json();
  expect(log.total).toBeGreaterThan(30);
  expect(log.rows).toHaveLength(log.total);
  const actions = new Set(log.rows.map((r: { action: string }) => r.action));
  for (const a of ["acesso.negado", "mfa.configurar", "mfa.ativar", "mfa.codigo", "office.entrar", "office.bloquear", "tarefa.criar", "tarefa.autorizar", "tarefa.rejeitar", "tarefa.responsavel", "tarefa.dependencia", "tarefa.evidencia"]) expect(actions.has(a), a).toBe(true);
  expect(log.rows.filter((r: { action: string; result: string }) => r.action === "mfa.codigo").every((r: { result: string }) => r.result === "negado")).toBe(true);
  expect(JSON.stringify(log)).not.toContain(secret);
  const negados = log.rows.filter((r: { action: string }) => r.action === "acesso.negado") as { result: string; detail: { motivo: string; ip: string } }[];
  expect(negados).toHaveLength(5); // a convidada tentou mais vezes; o registro é limitado a 5 por hora por conta
  expect(negados.every((r) => r.result === "negado" && r.detail.motivo === "conta não é a do criador" && r.detail.ip.startsWith("10.2."))).toBe(true);

  const v1 = await (await admin.get("/api/office/audit/verify")).json();
  expect(v1).toEqual({ ok: true, checked: log.total, broken_at: null });

  if (!process.env.DATABASE_URL) return console.warn("office.spec 6: sem DATABASE_URL, a adulteração direta no banco não foi testada");
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1, onnotice: () => {} });
  try {
    await expect(sql`update office.audit_log set result = 'ok' where action = 'mfa.codigo'`).rejects.toThrow(/somente de inserção/);
    await expect(sql`delete from office.audit_log where id = (select min(id) from office.audit_log)`).rejects.toThrow(/somente de inserção/);
    await expect(sql`truncate office.audit_log`).rejects.toThrow(/somente de inserção/);
    await expect(sql`delete from office.task_evidence`).rejects.toThrow(/somente de inserção/);
    // se alguém desligar a proteção e adulterar, a verificação aponta o registro
    const [row] = await sql`select id from office.audit_log where action = 'tarefa.rejeitar' limit 1`;
    await sql.begin(async (tx) => {
      await tx`alter table office.audit_log disable trigger audit_append_only`;
      await tx`update office.audit_log set action = 'tarefa.autorizar' where id = ${row.id}`;
      await tx`alter table office.audit_log enable trigger audit_append_only`;
    });
    expect(await (await admin.get("/api/office/audit/verify")).json()).toMatchObject({ ok: false, broken_at: Number(row.id) });
    await sql.begin(async (tx) => {
      await tx`alter table office.audit_log disable trigger audit_append_only`;
      await tx`update office.audit_log set action = 'tarefa.rejeitar' where id = ${row.id}`;
      await tx`alter table office.audit_log enable trigger audit_append_only`;
    });
    expect((await (await admin.get("/api/office/audit/verify")).json()).ok).toBe(true);
    // o segredo do segundo fator fica cifrado no banco
    const [m] = await sql`select secret_enc from office.mfa`;
    expect(m.secret_enc).toMatch(/^v1\./);
    expect(m.secret_enc).not.toContain(secret);
  } finally {
    await sql.end();
  }
});

test("7. agentes: começam sem dados; coleta só de leitura com origem e período; fonte ausente não vira número; permissão por agente", async () => {
  // nada coletado ainda: nenhum número aparece
  let ov = await (await admin.get("/api/office/overview")).json();
  expect(ov.headline).toEqual([]);
  const by = Object.fromEntries(ov.integrations.map((i: { id: string; connected: boolean }) => [i.id, i.connected]));
  expect(by).toMatchObject({ banco: true, build: true, github: false, netlify: false, cobranca: false, uso: false, suporte: false, disponibilidade: false, backup: false, seguranca: false });
  let eng = await (await admin.get("/api/office/departments/engenharia")).json();
  expect(eng.metrics).toEqual([]);
  expect(eng.runs).toEqual([]);
  expect(eng.tools.map((t: { id: string; connected: boolean }) => [t.id, t.connected])).toEqual([["banco.migracoes", true], ["build.versao", true], ["github.repositorio", false], ["office.roadmap", true]]);
  expect((await (await admin.get("/api/office/departments/marketing")).json()).tools).toEqual([]); // 2ª onda: sem ferramenta

  // ferramenta fora da lista do agente: barrada e registrada; ferramenta inexistente idem
  for (const [department_id, tool_id] of [["marketing", "banco.contas"], ["engenharia", "banco.contas"], ["diretoria", "ferramenta.inventada"]]) {
    const r = await admin.post("/api/office/collect", { data: { department_id, tool_id } });
    expect(r.status(), `${department_id} ${tool_id}`).toBe(403);
    expect(await codigo(r)).toBe("FERRAMENTA_NAO_PERMITIDA");
  }
  expect((await admin.post("/api/office/collect", { data: { tool_id: "banco.contas" } })).status()).toBe(400);
  expect((await admin.post("/api/office/collect", { data: { department_id: "inexistente" } })).status()).toBe(400);
  expect((await guest.post("/api/office/collect", { data: {} })).status()).toBe(404);

  // coleta geral: fontes conectadas geram métricas; GitHub não conectado não gera execução nem número
  const res = (await (await admin.post("/api/office/collect", { data: {} })).json()).results as { department_id: string; tool_id: string; status: string; metrics: number }[];
  expect(res).toHaveLength(16);
  expect(res.filter((r) => r.status === "erro")).toEqual([]);
  expect(res.filter((r) => r.status === "nao_conectado").map((r) => r.tool_id)).toEqual(["github.repositorio"]);
  expect(res.find((r) => r.tool_id === "sistema.agendador")).toMatchObject({ status: "ok", metrics: 0 }); // agendador nunca rodou: sem métrica, não zero
  for (const t of ["office.financeiro", "office.roadmap", "office.atestado"]) expect(res.find((r) => r.tool_id === t), t).toMatchObject({ status: "ok", metrics: 0 }); // sem lançamento, item ou atestado: sem número
  expect(res.find((r) => r.tool_id === "banco.origem")).toMatchObject({ department_id: "produto", status: "ok", metrics: 1 }); // sem itens ainda: só o total, que é zero de verdade

  const get = async (dept: string) => {
    const d = await (await admin.get(`/api/office/departments/${dept}`)).json();
    return { d, m: Object.fromEntries(d.metrics.map((x: { key: string }) => [x.key, x])) as Record<string, { value: number | null; text_value: string | null; kind: string; source: string; collected_at: string; period_start: string | null; indicator: string; prev_value: number | null }> };
  };
  const dir = await get("diretoria");
  expect(dir.m.contas.value).toBe(2); // administrador + convidada: o número bate com o banco
  expect(dir.m.contas_cobradas.value).toBe(0);
  expect(dir.m.lista_espera.value).toBe(0);
  expect(dir.m.contas_ativas_3d.period_start).not.toBeNull();
  expect(dir.m.decisoes_pendentes.value).toBe(0);
  expect(dir.m.tarefas_atrasadas.value).toBe(1); // a tarefa com prazo vencido do teste 4
  for (const x of Object.values(dir.m)) {
    expect(x.source.length).toBeGreaterThan(5);
    expect(new Date(x.collected_at).getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(x.kind).toBe("real");
  }
  expect(dir.d.department.indicators).toContain("Receita");
  expect(dir.d.metrics.some((x: { indicator: string }) => x.indicator === "Receita")).toBe(false); // sem cobrança integrada: sem número de receita

  eng = (await get("engenharia")).d;
  const em = (await get("engenharia")).m;
  expect(em.migracoes.value).toBe(20);
  expect(em.migracao_ultima.text_value).toBe("018_pro_aviso.sql");
  expect(em.versao.text_value).toMatch(/^[0-9a-f]{40}$/);
  expect(Object.keys(em).some((k) => k.startsWith("gh_"))).toBe(false);
  expect(eng.runs.map((r: { tool_id: string }) => r.tool_id).sort()).toEqual(["banco.migracoes", "build.versao", "office.roadmap"]); // GitHub não conectado: sem execução

  const fin = await get("finops");
  expect(fin.m.banco_bytes.value).toBeGreaterThan(1_000_000);
  expect(fin.m.deploys_mes.value).toBe(1);
  expect(fin.m.creditos_deploy_mes).toMatchObject({ value: 15, kind: "estimativa" });
  expect(fin.m.ia_custo_mes.kind).toBe("estimativa");
  const ops = await get("operacoes");
  expect(ops.m.fila_pendentes.value).toBe(0);
  expect(ops.m.cron_min).toBeUndefined();
  expect((await get("orquestracao")).m.tarefas_abertas.value).toBeGreaterThan(0);

  // o agendador registra o batimento; a coleta seguinte mostra, com o valor anterior para comparação
  if (process.env.CRON_SECRET) {
    expect((await anon.post("/api/cron", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } })).status()).toBe(200);
    await admin.post("/api/office/collect", { data: { department_id: "operacoes" } });
    const o2 = await get("operacoes");
    expect(o2.m.cron_execucoes.value).toBe(1);
    expect(o2.m.cron_min.value).toBeLessThanOrEqual(1);
    expect(o2.m.fila_pendentes.prev_value).toBe(0);
  }

  // visão geral passa a mostrar os números, e tudo ficou na trilha de auditoria como ação do agente
  ov = await (await admin.get("/api/office/overview")).json();
  expect(ov.headline.map((m: { key: string }) => m.key)).toEqual(expect.arrayContaining(["contas", "versao", "banco_bytes", "fila_pendentes", "deploys_mes"]));
  const log = (await (await admin.get("/api/office/audit?limit=200")).json()).rows as { action: string; actor_kind: string; result: string; tool: string; evidence: string | null }[];
  const coletas = log.filter((r) => r.action === "coleta.executar");
  expect(coletas.every((r) => r.actor_kind === "agente")).toBe(true);
  expect(coletas.filter((r) => r.result === "negado")).toHaveLength(3);
  expect(coletas.filter((r) => r.result === "ok").every((r) => /^coleta [0-9a-f-]{36}$/.test(r.evidence || ""))).toBe(true);
  expect((await (await admin.get("/api/office/audit/verify")).json()).ok).toBe(true);
});

test("8. orquestração: ciclo único por janela, sem coleta repetida, etapa interrompida retomada, permissão conferida na execução, achados e encadeamento", async () => {
  test.skip(!process.env.DATABASE_URL || !process.env.CRON_SECRET, "exige DATABASE_URL e CRON_SECRET para simular interrupção e disparo do agendador");
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1, onnotice: () => {} });
  type C = { id: string; trigger: string; status: string; ok: number; erro: number; negado: number; sem_fonte: number; pendentes: number };
  const cron = () => anon.post("/api/cron", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  const cycles = async () => (await (await admin.get("/api/office/cycles")).json()).cycles as C[];
  const cycle = async (id: string) => (await (await admin.get(`/api/office/cycles/${id}`)).json()) as { cycle: C; steps: { id: string; tool_id: string; status: string; attempts: number; last_error: string | null }[] };
  const resume = async () => (await (await admin.post("/api/office/cycles/resume")).json()).processed as number;
  const findings = async () => (await (await admin.get("/api/office/overview")).json()).findings as { kind: string; severity: string; task_id: string | null; title: string }[];
  const evaluate = async () => (await (await admin.post("/api/office/findings/evaluate")).json()) as { open: number; opened: number; resolved: number };
  const count = async (q: ReturnType<typeof sql>) => (await sql`select count(*)::int as n from ${q}`)[0].n as number;
  try {
    // a) o agendador do teste 7 abriu um ciclo: 15 coletas, 1 fonte não conectada
    let cs = await cycles();
    expect(cs.filter((c) => c.trigger === "agendado")).toHaveLength(1);
    expect(cs[0]).toMatchObject({ trigger: "agendado", status: "completo", ok: 15, sem_fonte: 1, erro: 0, negado: 0, pendentes: 0 });
    expect(await count(sql`office.runs where trigger = 'agendado'`)).toBe(15);
    // três disparos simultâneos na mesma janela: continua um ciclo, nenhuma coleta repetida
    expect((await Promise.all([cron(), cron(), cron()])).map((r) => r.status())).toEqual([200, 200, 200]);
    cs = await cycles();
    expect(cs.filter((c) => c.trigger === "agendado")).toHaveLength(1);
    expect(await count(sql`office.runs where trigger = 'agendado'`)).toBe(15);
    expect(Number((await sql`select beats from office.heartbeats where name = 'cron'`)[0].beats)).toBe(4);

    // b) ciclo manual: dois pedidos simultâneos abrem um só e cada etapa roda uma vez
    while (new Date().getSeconds() > 50) await new Promise((r) => setTimeout(r, 500));
    const before = await count(sql`office.runs where trigger = 'manual'`);
    const [m1, m2] = await Promise.all([admin.post("/api/office/cycles"), admin.post("/api/office/cycles")]);
    const id = (await m1.json()).cycle.id as string;
    expect((await m2.json()).cycle.id).toBe(id);
    expect([m1.status(), m2.status()].sort()).toEqual([200, 201]);
    expect((await cycle(id)).cycle).toMatchObject({ status: "completo", ok: 15, sem_fonte: 1, pendentes: 0 });
    expect((await count(sql`office.runs where trigger = 'manual'`)) - before).toBe(15);

    // c) etapa interrompida (trava vencida) é retomada; trava ainda válida não é tomada
    const stepId = (await cycle(id)).steps.find((x) => x.tool_id === "banco.saude")!.id;
    const reopen = async (set: ReturnType<typeof sql>) => {
      await sql`update office.cycle_steps set ${set}, finished_at = null where id = ${stepId}`;
      await sql`update office.cycles set status = 'em_andamento', finished_at = null where id = ${id}`;
    };
    const step = async () => (await cycle(id)).steps.find((x) => x.id === stepId)!;
    await reopen(sql`status = 'executando', locked_until = now() + interval '30 seconds'`);
    expect((await cycle(id)).cycle).toMatchObject({ status: "em_andamento", pendentes: 1 });
    expect(await resume()).toBe(0);
    expect((await step()).status).toBe("executando");
    await reopen(sql`status = 'executando', locked_until = now() - interval '1 minute'`);
    expect(await resume()).toBe(1);
    expect(await step()).toMatchObject({ status: "ok", attempts: 2 });
    expect((await cycle(id)).cycle.status).toBe("completo");

    // d) permissão retirada depois de aberto o ciclo: etapa barrada, ciclo parcial, achado crítico, tudo auditado
    await sql`delete from office.agent_tools where department_id = 'operacoes' and tool_id = 'banco.saude'`;
    await reopen(sql`status = 'pendente', attempts = 0, run_after = now()`);
    expect(await resume()).toBe(1);
    expect((await step()).status).toBe("negado");
    expect((await cycle(id)).cycle).toMatchObject({ status: "parcial", negado: 1 });
    expect((await findings()).find((f) => f.kind === "coleta.negada")).toMatchObject({ severity: "critico" });
    const denied = (await (await admin.get("/api/office/audit?limit=20")).json()).rows as { action: string; result: string; evidence: string | null; tool: string }[];
    expect(denied.find((r) => r.action === "coleta.executar" && r.result === "negado")).toMatchObject({ tool: "banco.saude", evidence: `ciclo ${id}` });
    expect(denied.find((r) => r.action === "ciclo.concluir")).toMatchObject({ result: "erro" });
    // permissão devolvida e etapa refeita: ciclo completo e o achado se resolve sozinho
    await sql`insert into office.agent_tools (department_id, tool_id) values ('operacoes', 'banco.saude')`;
    await reopen(sql`status = 'pendente', attempts = 0, run_after = now()`);
    expect(await resume()).toBe(1);
    expect((await cycle(id)).cycle.status).toBe("completo");
    expect((await findings()).some((f) => f.kind === "coleta.negada")).toBe(false);

    // tentativa de outra conta virou alerta crítico para o criador
    expect((await findings()).find((f) => f.kind === "acesso.negado")).toMatchObject({ severity: "critico" });
    // e) achados: atraso (aberto pelo agendador), decisão parada há mais de 72 h, inconsistência entre métricas
    expect((await findings()).some((f) => f.kind === "tarefa.atrasada")).toBe(true);
    const dec = await task({ department_id: "financeiro", title: "Aprovar orçamento de anúncios", level: 2 });
    await moveOk(dec.id, "planejada");
    await evaluate();
    expect((await findings()).some((f) => f.task_id === dec.id)).toBe(false); // ainda dentro do prazo de um ciclo
    await sql`update office.tasks set updated_at = now() - interval '4 days' where id = ${dec.id}`;
    expect((await evaluate()).opened).toBe(1);
    expect((await findings()).find((f) => f.task_id === dec.id)).toMatchObject({ kind: "decisao.pendente", severity: "atencao" });
    await moveOk(dec.id, "backlog", { note: "Sem verba neste ciclo" });
    expect((await evaluate()).open).toBe((await findings()).length);
    expect((await findings()).some((f) => f.task_id === dec.id)).toBe(false);
    const hist = ((await (await admin.get(`/api/office/tasks/${dec.id}`)).json()).history as { action: string }[]).map((h) => h.action);
    expect(hist).toEqual(expect.arrayContaining(["achado.abrir", "achado.resolver", "tarefa.rejeitar"]));

    await sql`update office.metrics set value = 99 where id = (select max(id) from office.metrics where key = 'contas_ativas_3d')`;
    await evaluate();
    expect((await findings()).find((f) => f.kind === "inconsistencia")?.title).toBe("Contas ativas maior que o total de contas");
    expect((await admin.post("/api/office/collect", { data: { department_id: "diretoria" } })).status()).toBe(200); // nova coleta corrige o retrato
    expect((await findings()).some((f) => f.kind === "inconsistencia")).toBe(false);

    const late = ((await (await admin.get("/api/office/tasks?dept=marketing")).json()).tasks as { id: string; due_at: string | null }[]).find((x) => x.due_at)!;
    await moveOk(late.id, "cancelada", { note: "Campanha adiada" });
    await evaluate();
    expect((await findings()).some((f) => f.kind === "tarefa.atrasada")).toBe(false);

    // f) encadeamento entre departamentos: cada etapa depende da anterior e é liberada quando ela conclui
    expect((await admin.post("/api/office/chains", { data: { title: "x", steps: [{ department_id: "marketing", title: "só uma" }] } })).status()).toBe(400);
    expect((await admin.post("/api/office/chains", { data: { title: "x", steps: [{ department_id: "marketing", title: "a" }, { department_id: "nao-existe", title: "b" }] } })).status()).toBe(400);
    const ch = await admin.post("/api/office/chains", { data: { title: "Selo de já salvo", steps: [{ department_id: "marketing", title: "Identificar oportunidade" }, { department_id: "produto", title: "Analisar viabilidade" }, { department_id: "engenharia", title: "Estimar esforço" }] } });
    expect(ch.status(), await ch.text()).toBe(201);
    const [c1, c2, c3] = (await ch.json()).tasks as { id: string; code: string; department_id: string }[];
    expect([c1.department_id, c2.department_id, c3.department_id]).toEqual(["marketing", "produto", "engenharia"]);
    await moveOk(c2.id, "planejada");
    await moveOk(c2.id, "autorizada");
    expect(await codigo(await move(c2.id, "em_execucao"))).toBe("DEPENDENCIA_ABERTA");
    for (const to of ["planejada", "autorizada", "em_execucao", "em_validacao"]) await moveOk(c1.id, to);
    expect((await evidence(c1.id, { kind: "registro", ref: "ata da reunião de 22/11" })).status()).toBe(201);
    await moveOk(c1.id, "concluida");
    const actions = async (tid: string) => ((await (await admin.get(`/api/office/tasks/${tid}`)).json()).history as { action: string; detail: Record<string, unknown> }[]);
    expect((await actions(c2.id)).find((h) => h.action === "tarefa.liberada")?.detail).toEqual({ concluida: c1.code });
    expect((await actions(c3.id)).some((h) => h.action === "tarefa.liberada")).toBe(false); // a terceira ainda depende da segunda
    await moveOk(c2.id, "em_execucao");

    expect((await (await admin.get("/api/office/audit/verify")).json()).ok).toBe(true);
  } finally {
    await sql.end();
  }
});

test("9. prestação de contas: ciclo de 72 h sem duplicata, relatório por departamento só com registros, parcial e sem dados declarados, reprocesso, retenção", async () => {
  test.skip(!process.env.DATABASE_URL || !process.env.CRON_SECRET, "exige DATABASE_URL e CRON_SECRET para adiantar o relógio do ciclo");
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1, onnotice: () => {} });
  type M = { id: string; trigger: string; status: string; period_start: string; period_end: string; pendentes: number; summary: { completos: string[]; parciais: string[]; sem_dados: string[]; nao_gerados: string[] } | null };
  type R = { department_id: string; status: string; content: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const cron = () => anon.post("/api/cron", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  const meetings = async () => (await (await admin.get("/api/office/meetings")).json()) as { meetings: M[]; settings: { anchor: string; hours: number }; next_due: string };
  const meeting = async (id: string) => (await (await admin.get(`/api/office/meetings/${id}`)).json()) as { cycle: M; reports: R[]; notes: { body: string }[]; decisions: { code: string }[]; steps: { department_id: string; status: string; attempts: number; last_error: string | null }[] };
  const rep = (m: { reports: R[] }, d: string) => m.reports.find((r) => r.department_id === d)!;
  const setAnchor = (ms: number) => sql`update office.settings set value = value || ${sql.json({ anchor: new Date(ms).toISOString() })} where key = 'prestacao'`;
  try {
    // começa vazio; o início da contagem foi gravado na primeira execução do agendador e o primeiro relatório sai 72 h depois
    let ms = await meetings();
    expect(ms.meetings).toEqual([]);
    expect(ms.settings.hours).toBe(72);
    expect(new Date(ms.next_due).getTime() - new Date(ms.settings.anchor).getTime()).toBe(72 * 3_600_000);
    expect((await cron()).status()).toBe(200);
    expect((await meetings()).meetings).toEqual([]); // antes de fechar o intervalo, nada é gerado

    // uma decisão pendente, para conferir que gerar relatório não autoriza nada
    const dec = await task({ department_id: "vendas", title: "Abrir vagas do plano Fundador", objective: "Validar disposição a pagar", level: 2 });
    await moveOk(dec.id, "planejada");

    // fechou o intervalo: três disparos simultâneos do agendador geram uma prestação de contas só, com os 12 relatórios
    // o período termina meio segundo atrás; a espera garante que as coletas dos testes anteriores caiam dentro dele
    await new Promise((r) => setTimeout(r, 1500));
    await setAnchor(Date.now() - 72 * 3_600_000 - 500);
    expect((await Promise.all([cron(), cron(), cron()])).map((r) => r.status())).toEqual([200, 200, 200]);
    ms = await meetings();
    expect(ms.meetings).toHaveLength(1);
    const first = ms.meetings[0];
    expect(first).toMatchObject({ trigger: "agendado", status: "parcial", pendentes: 0 });
    expect(new Date(first.period_end).getTime() - new Date(first.period_start).getTime()).toBe(72 * 3_600_000);
    expect(Number((await sql`select count(*)::int as n from office.reports where cycle_id = ${first.id}`)[0].n)).toBe(12);
    expect((await cron()).status()).toBe(200);
    expect((await meetings()).meetings).toHaveLength(1); // mesma janela: não repete

    // completo, parcial e sem dados são declarados; quem não forneceu dados aparece pelo nome
    let m = await meeting(first.id);
    expect(m.cycle.summary!.completos).toEqual(["Orquestração & Governança de IA"]);
    expect(m.cycle.summary!.sem_dados).toEqual(["Atendimento & Customer Success"]);
    expect(m.cycle.summary!.parciais).toHaveLength(10);
    expect(m.cycle.summary!.nao_gerados).toEqual([]);
    expect(rep(m, "atendimento")).toMatchObject({ status: "sem_dados", content: { summary: "Departamento não forneceu dados: não tem ferramenta de coleta, tarefa nem atividade registrada.", indicators: [], scorecard: null } });

    // conteúdo vem só de registros: indicadores com origem, entrega com evidência, falta de fonte declarada
    const dir = rep(m, "diretoria").content;
    expect(rep(m, "diretoria").status).toBe("parcial");
    expect(dir.missing_indicators).toEqual(["Receita"]); // sem cobrança integrada, não há número de receita
    const contas = dir.indicators.find((i: { key: string }) => i.key === "contas");
    expect(contas).toMatchObject({ value: 2, kind: "real", in_period: true });
    expect(contas.source).toContain("Banco do LinkBase");
    const eng = rep(m, "engenharia").content;
    expect(eng.deliveries.find((d: { code: string }) => d.code === "LB-0001")).toMatchObject({ evidence: ["commit cc45949"] });
    expect(eng.scorecard.delivered).toBeGreaterThanOrEqual(1);
    expect(eng.sources.find((x: { tool: string }) => x.tool === "github.repositorio")).toMatchObject({ connected: false, runs_ok: 0 });
    expect(eng.missing_indicators).toEqual(expect.arrayContaining(["Commits", "Testes automatizados"]));
    expect(eng.operations.every((o: { id: number; at: string }) => o.id > 0 && !!o.at)).toBe(true);
    expect(rep(m, "seguranca").content.indicators.find((i: { key: string }) => i.key === "sec_negados").value).toBe(5);
    expect(rep(m, "financeiro").content.indicators).toEqual([]); // nada estimado onde não há fonte
    const ven = rep(m, "vendas").content;
    expect(ven.decisions.map((d: { code: string }) => d.code)).toEqual([dec.code]);
    expect(ven.decisions[0]).toMatchObject({ kind: "autorizacao", level: 2, why: "Validar disposição a pagar" });
    expect(m.decisions.map((d) => d.code)).toContain(dec.code);
    // o relatório propõe, não autoriza: a tarefa continua esperando o segundo fator
    expect((await (await admin.get(`/api/office/tasks/${dec.id}`)).json()).task.status).toBe("planejada");
    const acts = ((await (await admin.get("/api/office/audit?limit=60")).json()).rows as { action: string }[]).map((r) => r.action);
    expect(acts).toEqual(expect.arrayContaining(["reuniao.abrir", "relatorio.gerar", "reuniao.consolidar"]));
    expect(acts).not.toContain("tarefa.autorizar");

    // execução manual: cobre do fim da reunião anterior até agora, compara com o ciclo anterior, e dois cliques não geram duas
    while (new Date().getSeconds() > 50) await new Promise((r) => setTimeout(r, 500));
    const [p1, p2] = await Promise.all([admin.post("/api/office/meetings"), admin.post("/api/office/meetings")]);
    const second = (await p1.json()).meeting as M;
    expect((await p2.json()).meeting.id).toBe(second.id);
    expect(second.trigger).toBe("manual");
    expect(new Date(second.period_start).getTime()).toBe(new Date(first.period_end).getTime());
    expect((await meetings()).meetings).toHaveLength(2);
    const m2 = await meeting(second.id);
    expect(m2.reports).toHaveLength(12);
    expect(rep(m2, "diretoria").content.indicators.find((i: { key: string }) => i.key === "contas")).toMatchObject({ value: 2, prev_value: 2, change_pct: null });
    expect(rep(m2, "engenharia").content.deliveries).toEqual([]); // a entrega do período anterior não é contada de novo

    // falha na geração de um relatório: fica registrada, a reunião mostra, e o reprocesso conclui sem refazer os outros
    const [st] = await sql`select id from office.cycle_steps where cycle_id = ${second.id} and department_id = 'produto'`;
    await sql`delete from office.reports where cycle_id = ${second.id} and department_id = 'produto'`;
    await sql`update office.cycle_steps set status = 'pendente', attempts = 0, run_after = now(), finished_at = null where id = ${st.id}`;
    await sql`update office.cycles set status = 'em_andamento' where id = ${second.id}`;
    await sql`alter table office.task_evidence rename to task_evidence_fora`;
    try {
      expect((await (await admin.post("/api/office/cycles/resume")).json()).processed).toBe(1);
    } finally {
      await sql`alter table office.task_evidence_fora rename to task_evidence`;
    }
    const broken = await meeting(second.id);
    expect(broken.cycle.status).toBe("em_andamento");
    expect(broken.reports).toHaveLength(11);
    expect(broken.steps).toHaveLength(1);
    expect(broken.steps[0]).toMatchObject({ department_id: "produto", status: "pendente", attempts: 1 });
    expect(broken.steps[0].last_error).toContain("task_evidence");
    await sql`update office.cycle_steps set run_after = now() where id = ${st.id}`;
    expect((await (await admin.post("/api/office/cycles/resume")).json()).processed).toBe(1);
    const fixed = await meeting(second.id);
    expect(fixed.reports).toHaveLength(12);
    expect(fixed.steps).toEqual([]);
    expect(fixed.cycle.status).toBe("parcial");
    expect(Number((await sql`select count(*)::int as n from office.audit_log where action = 'relatorio.gerar' and evidence like 'relatorio %' and detail->>'ciclo' = ${second.id}`)[0].n)).toBe(13); // 12 + o refeito

    // perguntas e encaminhamentos ficam na reunião
    expect((await admin.post(`/api/office/meetings/${second.id}/notes`, { data: { body: "" } })).status()).toBe(400);
    expect((await admin.post(`/api/office/meetings/${second.id}/notes`, { data: { body: "Por que a fila parou na terça?", department_id: "operacoes" } })).status()).toBe(201);
    expect((await meeting(second.id)).notes.map((x) => x.body)).toEqual(["Por que a fila parou na terça?"]);

    // retenção: retratos e coletas além do prazo saem; relatórios dentro do prazo e o registro de atividades ficam
    const [old] = await sql`select r.id from office.runs r where r.trigger = 'manual' and not exists (select 1 from office.cycle_steps st where st.run_id = r.id) order by r.finished_at limit 1`;
    await sql`update office.metrics set collected_at = now() - interval '13 months' where run_id = ${old.id}`;
    await sql`update office.runs set started_at = now() - interval '13 months', finished_at = now() - interval '13 months' where id = ${old.id}`;
    const auditBefore = Number((await sql`select count(*)::int as n from office.audit_log`)[0].n);
    expect((await cron()).status()).toBe(200);
    expect(Number((await sql`select count(*)::int as n from office.runs where id = ${old.id}`)[0].n)).toBe(0);
    expect(Number((await sql`select count(*)::int as n from office.metrics where run_id = ${old.id}`)[0].n)).toBe(0);
    expect(Number((await sql`select count(*)::int as n from office.reports`)[0].n)).toBe(24);
    expect(Number((await sql`select count(*)::int as n from office.audit_log`)[0].n)).toBeGreaterThanOrEqual(auditBefore);

    // início e intervalo configuráveis, com validação e registro
    expect((await admin.put("/api/office/meetings/settings", { data: { hours: 2 } })).status()).toBe(400);
    expect((await admin.put("/api/office/meetings/settings", { data: { anchor: "não é data" } })).status()).toBe(400);
    const start = new Date(Date.now() + 86_400_000).toISOString();
    const cfg = await (await admin.put("/api/office/meetings/settings", { data: { anchor: start, hours: 48 } })).json();
    expect(cfg.settings).toMatchObject({ anchor: start, hours: 48 });
    expect(new Date(cfg.next_due).getTime()).toBe(new Date(start).getTime() + 48 * 3_600_000);
    expect((await cron()).status()).toBe(200);
    expect((await meetings()).meetings).toHaveLength(2); // com o início no futuro, o agendador não gera nada
    expect(((await (await admin.get("/api/office/audit?limit=30")).json()).rows as { action: string }[]).some((r) => r.action === "reuniao.configurar")).toBe(true);
    expect((await (await admin.get("/api/office/audit/verify")).json()).ok).toBe(true);
  } finally {
    await sql.end();
  }
});

test("10. inteligência: doze perguntas respondidas só com registros, lacunas declaradas, busca por palavra-chave, agentes, tendência e somente leitura", async () => {
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1, onnotice: () => {} });
  type Fact = { label: string; value?: number | null; text?: string | null; note?: string | null; source: string; at?: string | null; task_id?: string | null; kind?: string };
  type Answer = { id: string; question: string; status: string; summary: string; facts: Fact[]; lists: { title: string; items: string[] }[]; unavailable: { what: string; why: string; kind: string }[]; links: { label: string; href: string }[]; as_of: string };
  const ask = async (data: Record<string, unknown>) => {
    const r = await admin.post("/api/office/intel/ask", { data });
    expect(r.status(), await r.text()).toBe(200);
    return (await r.json()) as { answer: Answer | null; matched: boolean };
  };
  const fact = (a: Answer, label: string | RegExp) => a.facts.find((f) => (typeof label === "string" ? f.label === label : label.test(f.label)));
  try {
    // blindagem: para quem não é o criador, a rota de pergunta responde o mesmo 404 de uma rota inexistente
    const missing = await (await anon.post("/api/office/rota-que-nao-existe", { data: {} })).text();
    for (const c of [anon, guest]) {
      const r = await c.post("/api/office/intel/ask", { data: { q: "hoje" } });
      expect(r.status()).toBe(404);
      expect(await r.text()).toBe(missing);
    }

    // massa: uma tarefa atrasada, uma decisão de nível 2 esperando e uma coleta nova
    const late = await task({ department_id: "produto", title: "Entrega com prazo vencido", priority: "alta", due_at: new Date(Date.now() - 2 * 86_400_000).toISOString() });
    await moveOk(late.id, "planejada");
    const dec = await task({ department_id: "financeiro", title: "Decisão de nível 2 para a inteligência", level: 2 });
    await moveOk(dec.id, "planejada");
    expect((await admin.post("/api/office/collect", { data: {} })).status()).toBe(200);
    const [before] = await sql`select (select count(*)::int from office.audit_log) as logs, (select count(*)::int from office.tasks) as tasks, (select count(*)::int from office.metrics) as metrics, (select count(*)::int from office.findings) as findings`;

    // painel: doze perguntas e doze agentes; com todas as coletas no mesmo dia, nenhuma tendência é afirmada
    const panel = await (await admin.get("/api/office/intel")).json();
    expect(panel.questions).toHaveLength(12);
    expect(panel.agents).toHaveLength(12);
    expect(panel.trends.length).toBeGreaterThan(0);
    expect((panel.trends as { direction: string | null }[]).every((t) => t.direction === null)).toBe(true);

    // as doze perguntas: toda resposta tem resumo, todo fato tem origem, toda lacuna tem motivo e nenhuma inventa receita
    const answers: Record<string, Answer> = {};
    for (const q of panel.questions as { id: string; question: string }[]) {
      const { answer: a, matched } = await ask({ q: q.id });
      expect(matched).toBe(true);
      expect(a!.id).toBe(q.id);
      expect(a!.question).toBe(q.question);
      expect(["respondida", "parcial", "sem_dados"]).toContain(a!.status);
      expect(a!.summary.length, q.id).toBeGreaterThan(10);
      for (const f of a!.facts) expect(f.source, `${q.id}: ${f.label}`).toBeTruthy();
      for (const u of a!.unavailable) { expect(u.why, `${q.id}: ${u.what}`).toBeTruthy(); expect(["nao_conectado", "sem_coleta", "sem_fonte"]).toContain(u.kind); }
      expect(a!.status === "respondida").toBe(a!.unavailable.length === 0);
      expect(a!.facts.some((f) => /receita|mrr|churn|faturamento/i.test(f.label)), q.id).toBe(false);
      expect(JSON.stringify(a)).not.toMatch(/segredo-de-teste|secret_enc|postgres:\/\//);
      answers[q.id] = a!;
    }

    // fidelidade: os números batem com o banco e com as tarefas
    const [db] = await sql`select (select count(*)::int from users) as contas, (select count(*)::int from office.tasks where status not in ('concluida', 'cancelada')) as abertas,
                             (select count(*)::int from office.tasks where status not in ('concluida', 'cancelada') and due_at < now()) as atrasadas,
                             (select count(*)::int from office.tasks where (status = 'planejada' and level >= 2) or status = 'em_validacao') as aguardando`;
    expect(fact(answers.hoje, "Contas")?.value).toBe(db.contas);
    expect(fact(answers.crescimento, "Contas")?.value).toBe(db.contas);
    expect(fact(answers.hoje, "Tarefas abertas")?.value).toBe(db.abertas);
    expect(fact(answers.hoje, "Tarefas atrasadas")?.value).toBe(db.atrasadas);
    expect(fact(answers.hoje, "Aguardando sua decisão")?.value).toBe(db.aguardando);
    expect(answers.atrasadas.facts).toHaveLength(db.atrasadas);
    expect(answers.atrasadas.facts.find((f) => f.task_id === late.id)?.label).toBe(`${late.code} Entrega com prazo vencido`);
    expect(answers.decisoes.facts).toHaveLength(db.aguardando);
    expect(answers.decisoes.facts.find((f) => f.task_id === dec.id)?.note).toContain("Nível 2 · autorização");
    // prioridades: a decisão vem antes do atraso, cada item aponta a tarefa que o motivou, no máximo dez
    const pr = answers.prioridades.facts;
    expect(pr.length).toBeLessThanOrEqual(10);
    expect(pr.findIndex((f) => f.task_id === dec.id)).toBeGreaterThanOrEqual(0);
    expect(pr.findIndex((f) => f.task_id === dec.id)).toBeLessThan(pr.findIndex((f) => f.task_id === late.id));
    expect(new Set(pr.filter((f) => f.task_id).map((f) => f.task_id)).size).toBe(pr.filter((f) => f.task_id).length);
    // lacunas declaradas: sem cobrança não há receita; sem acesso à conta do fornecedor não há fatura; GitHub desconectado
    expect(answers.hoje.unavailable.find((u) => u.what.startsWith("Receita"))?.kind).toBe("nao_conectado");
    expect(answers.gastos.status).toBe("parcial");
    expect(answers.gastos.unavailable.some((u) => /faturas/.test(u.what))).toBe(true);
    expect(fact(answers.gastos, /Créditos de deploy/)?.kind).toBe("estimativa");
    expect(answers.ultima_alteracao.unavailable.some((u) => /último commit/.test(u.what) && u.kind === "nao_conectado")).toBe(true);
    expect(fact(answers.ultima_alteracao, "Última migração")?.text).toBe("018_pro_aviso.sql");
    expect(answers.impedimentos.summary).toContain("não infere causas");
    expect(answers.tres_dias.links.some((l) => l.href.startsWith("#reuniao-"))).toBe(true);
    expect(answers.entregas.lists.some((l) => l.title.startsWith("Sem entrega registrada"))).toBe(true);

    // pergunta digitada: casa por palavra-chave; cada pergunta pronta casa com ela mesma; sem correspondência não responde
    for (const q of panel.questions as { id: string; question: string }[]) expect((await ask({ text: q.question })).answer?.id, q.question).toBe(q.id);
    expect((await ask({ text: "quanto a gente está GASTANDO por mês?" })).answer?.id).toBe("gastos");
    expect((await ask({ text: "tem como economizar?" })).answer?.id).toBe("reduzir_custos");
    expect((await ask({ text: "o que faz o marketing" })).answer?.id).toBe("agente:marketing");
    expect((await ask({ text: "responsabilidades do FinOps" })).answer?.id).toBe("agente:finops");
    expect(await ask({ text: "xyzzy qwerty plugh" })).toEqual({ answer: null, matched: false });
    expect((await admin.post("/api/office/intel/ask", { data: { text: "a".repeat(301) } })).status()).toBe(400);
    expect((await admin.post("/api/office/intel/ask", { data: { q: "nao-existe" } })).status()).toBe(404);
    expect((await admin.post("/api/office/intel/ask", { data: { dept: "nao-existe" } })).status()).toBe(404);

    // agentes: quem tem ferramenta mostra métricas com origem; quem não tem declara que não fornece dados
    const eng = (await ask({ dept: "engenharia" })).answer!;
    expect(eng.lists.find((l) => l.title === "Responsabilidades")!.items.length).toBeGreaterThan(2);
    expect(eng.facts.some((f) => f.label === "Commit em execução")).toBe(true);
    expect(eng.unavailable.some((u) => u.what === "Repositório" && u.kind === "nao_conectado")).toBe(true);
    expect(eng.links[0].href).toBe("#sala-engenharia");
    const mk = (await ask({ dept: "marketing" })).answer!;
    expect(mk.lists.find((l) => l.title.startsWith("Ferramentas"))!.items).toEqual(["Nenhuma."]);
    expect(mk.unavailable.some((u) => u.kind === "sem_fonte")).toBe(true);
    expect(mk.facts.every((f) => f.source === "Tarefas do Office")).toBe(true);

    // somente leitura: perguntar não grava registro, não cria tarefa nem coleta, e não autoriza a decisão pendente
    const [after] = await sql`select (select count(*)::int from office.audit_log) as logs, (select count(*)::int from office.tasks) as tasks, (select count(*)::int from office.metrics) as metrics, (select count(*)::int from office.findings) as findings`;
    expect(after).toEqual(before);
    expect((await (await admin.get(`/api/office/tasks/${dec.id}`)).json()).task.status).toBe("planejada");

    // tendência: só com três coletas ou mais em pelo menos um dia. Recuando a primeira coleta de contas em dois dias, a tendência passa a existir
    const [first] = await sql`select id from office.metrics where key = 'contas' order by id limit 1`;
    await sql`update office.metrics set collected_at = collected_at - interval '2 days' where id = ${first.id}`;
    const tr = ((await (await admin.get("/api/office/intel")).json()).trends as { key: string; direction: string | null; points: number; first: number; last: number; delta: number; series: number[] }[]);
    const contas = tr.find((t) => t.key === "contas")!;
    expect(contas.points).toBeGreaterThanOrEqual(3);
    expect(contas.direction).toBe(contas.delta > 0 ? "subindo" : contas.delta < 0 ? "caindo" : "estavel");
    expect(contas.series[contas.series.length - 1]).toBe(db.contas);
    expect(tr.find((t) => t.key === "banco_bytes")!.direction).toBeNull();
    await sql`update office.metrics set collected_at = collected_at + interval '2 days' where id = ${first.id}`;
    expect((await (await admin.get("/api/office/audit/verify")).json()).ok).toBe(true);
  } finally {
    await sql.end();
  }
});

test("11. centros: lançamentos com natureza e evidência, roadmap com conclusão comprovada, atestado de segurança executivo; nada é apagado", async () => {
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1, onnotice: () => {} });
  const today = new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10); // dia em Brasília
  const shift = (days: number) => new Date(Date.now() - 3 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
  const nextMonth = (() => { const d = new Date(Date.now() - 3 * 3_600_000); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 10)).toISOString().slice(0, 10); })();
  const fin = async () => (await (await admin.get("/api/office/finance")).json());
  const metrics = async (dept: string) => Object.fromEntries(((await (await admin.get(`/api/office/departments/${dept}`)).json()).metrics as { key: string; value: number | null; text_value: string | null; kind: string }[]).map((m) => [m.key, m]));
  const post = (path: string, data: Record<string, unknown>) => admin.post(`/api/office/${path}`, { data });
  try {
    // blindagem: outra conta e visitante recebem o mesmo 404 de rota inexistente, inclusive na escrita
    const missing = await (await anon.post("/api/office/rota-que-nao-existe", { data: {} })).text();
    for (const c of [anon, guest]) for (const path of ["finance", "roadmap", "security/attestations"]) {
      const r = await c.post(`/api/office/${path}`, { data: { kind: "despesa" } });
      expect(r.status(), path).toBe(404);
      expect(await r.text()).toBe(missing);
    }

    // ---------- Centro Financeiro ----------
    const f0 = await fin();
    expect(f0).toMatchObject({ entries: [], dre: [], cash: [], months: [] }); // começa vazio
    expect(f0.categories.despesa).toContain("Hospedagem e banco");
    const base = { kind: "despesa", nature: "real", category: "Hospedagem e banco", description: "Plano do banco", amount: "1.234,56", occurred_on: today, evidence: "Fatura 2026-11", recurring: true };
    expect(await codigo(await post("finance", { ...base, evidence: "" }))).toBe("EVIDENCIA_OBRIGATORIA"); // real sem evidência
    expect(await codigo(await post("finance", { ...base, occurred_on: shift(3) }))).toBe("REAL_NO_FUTURO");
    for (const bad of [{ amount: "0" }, { amount: "abc" }, { amount: "-5" }, { category: "Assinaturas" }, { occurred_on: "2026-02-30" }, { nature: "chute" }])
      expect((await post("finance", { ...base, ...bad })).status(), JSON.stringify(bad)).toBe(400);
    const e1 = await post("finance", base);
    expect(e1.status(), await e1.text()).toBe(201);
    expect((await e1.json()).entry).toMatchObject({ amount: 1234.56, nature: "real", recurring: true });
    const rec = (await (await post("finance", { kind: "receita", nature: "real", category: "Serviços", description: "Consultoria", amount: 500, occurred_on: today, evidence: "Pix 778" })).json()).entry;
    expect((await post("finance", { kind: "despesa", nature: "estimativa", category: "Marketing e anúncios", description: "Campanha prevista", amount: "300", occurred_on: nextMonth })).status()).toBe(201);
    expect((await post("finance", { kind: "despesa", nature: "hipotese", category: "Ferramentas e assinaturas", description: "Se assinar a ferramenta", amount: "200,00", occurred_on: today })).status()).toBe(201);

    const f1 = await fin();
    expect(f1.entries).toHaveLength(4);
    const dre = (kind: string, nature: string) => (f1.dre as { kind: string; nature: string; total: number }[]).filter((r) => r.kind === kind && r.nature === nature).reduce((a, r) => a + r.total, 0);
    expect(dre("despesa", "real")).toBe(1234.56);
    expect(dre("receita", "real")).toBe(500);
    expect(dre("despesa", "hipotese")).toBe(200); // separada; não entra no real
    expect(f1.cash).toEqual([{ month: f1.current, receita: 500, despesa: 1234.56, acumulado: -734.56 }]); // fluxo de caixa só com valores reais
    expect((f1.months as { month: string; nature: string; total: number }[]).find((r) => r.nature === "estimativa")).toMatchObject({ month: nextMonth.slice(0, 7), total: 300 });
    // os indicadores da sala acompanham o lançamento, com valores reais apenas
    let fm = await metrics("financeiro");
    expect(fm.resultado_real_mes.value).toBe(-734.56);
    expect(fm.despesa_recorrente_mes.value).toBe(1234.56);
    expect(fm.receita_real_mes.kind).toBe("real");
    expect(fm.despesa_prevista_mes).toBeUndefined(); // a estimativa é do mês que vem

    // anular: exige motivo, vale uma vez, o lançamento continua visível; o banco recusa editar ou apagar
    expect((await post(`finance/${rec.id}/void`, {})).status()).toBe(400);
    expect((await post(`finance/${rec.id}/void`, { reason: "lançado em duplicidade" })).status()).toBe(200);
    expect((await post(`finance/${rec.id}/void`, { reason: "de novo" })).status()).toBe(404);
    expect(((await fin()).entries as { id: string; voided_at: string | null; void_reason: string }[]).find((e) => e.id === rec.id)).toMatchObject({ void_reason: "lançado em duplicidade" });
    fm = await metrics("financeiro");
    expect(fm.resultado_real_mes.value).toBe(-1234.56);
    await expect(sql`update office.ledger set amount_cents = 1 where id = ${rec.id}`).rejects.toThrow(/só é permitido anular/);
    await expect(sql`delete from office.ledger where id = ${rec.id}`).rejects.toThrow(/não é apagado/);
    await expect(sql`insert into office.ledger (kind, nature, category, description, amount_cents, occurred_on, created_by) values ('despesa', 'real', 'Domínio', 'sem prova', 100, current_date, gen_random_uuid())`).rejects.toThrow(/check/);
    // o registro de atividades guarda o fato, sem descrição nem valor
    const log = ((await (await admin.get("/api/office/audit?limit=60")).json()).rows as { action: string; detail: Record<string, unknown> }[]).filter((r) => r.action.startsWith("financeiro."));
    expect(log.map((r) => r.action).sort()).toEqual(["financeiro.anular", "financeiro.lancar", "financeiro.lancar", "financeiro.lancar", "financeiro.lancar"]);
    expect(log.find((r) => r.action === "financeiro.anular")).toMatchObject({ evidence: `lancamento ${rec.id}`, detail: {} });
    expect(JSON.stringify(log)).not.toMatch(/1234|Plano do banco|Consultoria|lançado em duplicidade/);
    // a inteligência passa a usar os lançamentos
    const gastos = (await (await admin.post("/api/office/intel/ask", { data: { q: "gastos" } })).json()).answer;
    expect(gastos.facts.find((x: { label: string }) => x.label === "Despesa real lançada").value).toBe(1234.56);
    expect(gastos.summary).toContain("1.234,56");
    const cortar = (await (await admin.post("/api/office/intel/ask", { data: { q: "reduzir_custos" } })).json()).answer;
    expect(cortar.lists[0].items.some((i: string) => i.startsWith("Rever Hospedagem e banco"))).toBe(true);

    // ---------- Sala de Desenvolvimento (roadmap) ----------
    expect((await (await admin.get("/api/office/roadmap")).json()).items).toEqual([]);
    expect((await post("roadmap", { kind: "funcionalidade", title: "Já nasce pronta", status: "concluida" })).status()).toBe(400); // concluir só com evidência
    expect((await post("roadmap", { kind: "bug", title: "Bug sem tarefa", task_code: "LB-9999" })).status()).toBe(400);
    const feat = (await (await post("roadmap", { kind: "funcionalidade", title: "Busca por frase exata", target_on: shift(20) })).json()).item;
    expect(feat).toMatchObject({ status: "planejada", target_on: shift(20), evidence: null });
    const fix = await task({ department_id: "engenharia", title: "Corrigir importação duplicada" });
    const bug = (await (await post("roadmap", { kind: "bug", title: "Importação duplica itens", status: "em_desenvolvimento", task_code: fix.code.toLowerCase() })).json()).item;
    expect(bug).toMatchObject({ task_code: fix.code, status: "em_desenvolvimento" });
    expect((await metrics("engenharia")).bugs_abertos.value).toBe(1);
    expect(await codigo(await admin.patch(`/api/office/roadmap/${feat.id}`, { data: { status: "concluida" } }))).toBe("EVIDENCIA_OBRIGATORIA");
    expect(await codigo(await admin.patch(`/api/office/roadmap/${bug.id}`, { data: { status: "concluida" } }))).toBe("EVIDENCIA_OBRIGATORIA"); // tarefa vinculada ainda aberta
    const done = (await (await admin.patch(`/api/office/roadmap/${feat.id}`, { data: { status: "concluida", evidence: "commit abc1234" } })).json()).item;
    expect(done.concluded_at).toBeTruthy();
    for (const to of ["planejada", "autorizada", "em_execucao", "em_validacao"]) await moveOk(fix.id, to);
    expect((await evidence(fix.id, { kind: "link", ref: "https://github.com/renanoacruz-gif/linkbase/pull/99" })).status()).toBe(201);
    await moveOk(fix.id, "concluida");
    const closed = (await (await admin.patch(`/api/office/roadmap/${bug.id}`, { data: { status: "concluida" } })).json()).item; // a tarefa concluída é a evidência
    expect(closed).toMatchObject({ status: "concluida", evidence: `tarefa ${fix.code} concluída` });
    expect(await codigo(await admin.patch(`/api/office/roadmap/${feat.id}`, { data: { evidence: "" } }))).toBe("EVIDENCIA_OBRIGATORIA"); // concluído sem tarefa vinculada não perde a evidência
    const em = await metrics("engenharia");
    expect([em.bugs_abertos.value, em.roadmap_concluidas_30d.value, em.roadmap_planejadas.value]).toEqual([0, 2, 0]);
    await expect(sql`update office.roadmap set evidence = null where id = ${feat.id}`).rejects.toThrow(/check/);

    // ---------- Centro de Segurança ----------
    const s0 = await (await admin.get("/api/office/security")).json();
    expect(s0.current).toBeNull();
    expect((s0.activity as { label: string; entradas: number }[]).map((r) => r.label)).toEqual(["72 horas", "30 dias"]);
    expect((s0.activity as { entradas: number }[])[0].entradas).toBeGreaterThan(0);
    const att = { posture: "critica", summary: "Dois achados críticos abertos no ciclo de novembro.", open_critical: 2, open_high: 1, reference: "ciclo de novembro, entrada 3", last_audit_on: shift(-2) };
    for (const leak of [{ summary: "Falha em https://linkbaseapp.netlify.app/api/x" }, { summary: "Ver /api/office/status" }, { reference: "origem 203.0.113.9" }, { summary: "Corrigir CVE-2026-1234" }])
      expect(await codigo(await post("security/attestations", { ...att, ...leak })), JSON.stringify(leak)).toBe("DETALHE_TECNICO");
    for (const bad of [{ posture: "otima" }, { last_audit_on: shift(2) }, { open_critical: -1 }, { open_high: 1.5 }, { reference: "" }])
      expect((await post("security/attestations", { ...att, ...bad })).status(), JSON.stringify(bad)).toBe(400);
    expect((await post("security/attestations", att)).status()).toBe(201);
    let ov = await (await admin.get("/api/office/overview")).json();
    expect((ov.findings as { kind: string; severity: string }[]).find((f) => f.kind === "seguranca.postura")?.severity).toBe("critico");
    const sm = await metrics("seguranca");
    expect([sm.sec_postura.text_value, sm.sec_criticos.value, sm.sec_altos.value, sm.sec_outros.value]).toEqual(["Crítica", 2, 1, 0]);
    expect(sm.sec_ultima_auditoria.text_value.slice(0, 10)).toBe(shift(-2));
    await expect(sql`update office.attestations set posture = 'adequada'`).rejects.toThrow(/somente de inserção/);
    await expect(sql`delete from office.attestations`).rejects.toThrow(/somente de inserção/);
    // revisão vencida vira alerta; atestado novo e em dia resolve os dois alertas
    expect((await post("security/attestations", { ...att, posture: "atencao", next_review_on: shift(-1) })).status()).toBe(201);
    ov = await (await admin.get("/api/office/overview")).json();
    expect((ov.findings as { kind: string }[]).map((f) => f.kind)).toEqual(expect.arrayContaining(["seguranca.atestado"]));
    expect((ov.findings as { kind: string }[]).some((f) => f.kind === "seguranca.postura")).toBe(false);
    expect((await post("security/attestations", { posture: "adequada", summary: "Sem achado crítico ou alto aberto.", reference: "ciclo de novembro, entrada 9", next_review_on: shift(30) })).status()).toBe(201);
    ov = await (await admin.get("/api/office/overview")).json();
    expect((ov.findings as { kind: string }[]).some((f) => f.kind.startsWith("seguranca."))).toBe(false);
    const s1 = await (await admin.get("/api/office/security")).json();
    expect(s1.current).toMatchObject({ posture: "adequada", expired: false });
    expect(s1.history).toHaveLength(3);

    expect((await (await admin.get("/api/office/audit/verify")).json()).ok).toBe(true);
  } finally {
    await sql.end();
  }
});

test("12. interface: portaria, salas, tarefa, inteligência, centros e largura em celular e computador", async ({ browser }) => {
  // sem sessão: vai para o login
  const out = await browser.newContext();
  const po = await out.newPage();
  await po.goto(`${APP}/office`);
  await expect(po).toHaveURL(/\/login\?next=%2Foffice/);
  await out.close();

  // outra conta, mesmo administradora do app: a página responde 404 e não entrega nada do Office
  const gc = await browser.newContext();
  expect((await gc.request.post(`${APP}/api/auth/login`, { data: GUEST, headers: { origin: APP } })).ok()).toBeTruthy();
  const pg = await gc.newPage();
  const resp = await pg.goto(`${APP}/office`);
  expect(resp?.status()).toBe(404);
  expect(await pg.content()).not.toMatch(/Recepção|Mesa do CEO|segundo fator|of-gate/);
  const real = await pg.goto(`${APP}/pagina-que-nao-existe`);
  expect(real?.status()).toBe(404);
  await gc.close();

  // criador: a página vem sem cache e sem indexação; a portaria pede o código; depois abre a Recepção
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  expect((await ctx.request.post(`${APP}/api/auth/login`, { data: ADMIN, headers: { origin: APP } })).ok()).toBeTruthy();
  const page = await ctx.newPage();
  const own = await page.goto(`${APP}/office`);
  expect(own?.status()).toBe(200);
  expect(own?.headers()["cache-control"]).toContain("no-store");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.getByRole("heading", { name: "Confirme que é você" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Entrar no Office" })).toBeDisabled();
  await page.locator("#office-code").fill(await freshCode());
  await page.getByRole("button", { name: "Entrar no Office" }).click();
  await expect(page.getByRole("heading", { name: "Recepção" })).toBeVisible();
  await expect(page.locator(".of-org .node")).toHaveCount(12);
  await expect(page.getByText("Sessão do Office expira em")).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "office-01-recepcao.png"), fullPage: true });

  await page.locator('.side a[href="#diretoria"]').click();
  await expect(page.getByRole("heading", { name: "Mesa do CEO" })).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "office-02-mesa-do-ceo.png"), fullPage: true });

  await page.locator('.side a[href="#salas"]').click();
  await expect(page.locator(".of-room")).toHaveCount(12);
  await page.locator('.of-room[href="#sala-engenharia"]').click();
  await expect(page.getByRole("heading", { name: "Desenvolvimento & Engenharia" })).toBeVisible();
  // coleta pela interface: versão e migrações aparecem com origem; GitHub segue não conectado; o que não tem fonte fica "Sem dados"
  await expect(page.locator(".of-ind", { hasText: "Repositório" }).getByText("Não conectado")).toBeVisible();
  await page.getByRole("button", { name: "Coletar agora" }).click();
  await expect(page.locator(".of-metric", { hasText: "Commit em execução" })).toBeVisible();
  await expect(page.locator(".of-metric", { hasText: "Migrações aplicadas" }).locator("b")).toHaveText("20");
  await expect(page.locator(".of-ind", { hasText: "Testes automatizados" }).getByText("Sem dados")).toBeVisible();
  await expect(page.locator(".of-ind", { hasText: "Commits" }).getByText("Sem dados")).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "office-03-sala.png"), fullPage: true });
  await page.goto(`${APP}/office#sala-marketing`);
  await expect(page.getByText("Execução não disponível")).toBeVisible();
  await page.goto(`${APP}/office#sala-engenharia`);
  await expect(page.getByRole("heading", { name: "Desenvolvimento & Engenharia" })).toBeVisible();

  // criar tarefa pela sala, planejar e ver no Centro de Operações
  await page.getByRole("button", { name: "Nova tarefa" }).click();
  await page.locator("#office-new-title").fill("Tarefa criada pela interface");
  await page.getByRole("button", { name: "Criar no backlog" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByText("Tarefa criada pela interface")).toBeVisible();
  await dlg.getByRole("button", { name: "Planejar" }).click();
  await dlg.getByRole("button", { name: "Confirmar" }).click();
  await expect(dlg.getByRole("button", { name: "Autorizar (nível 1)" })).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "office-04-tarefa.png") });
  await page.keyboard.press("Escape");
  await page.locator('.side a[href="#operacoes"]').click();
  await expect(page.getByRole("heading", { name: "Centro de Operações" })).toBeVisible();
  await expect(page.locator(".of-task", { hasText: "Tarefa criada pela interface" })).toBeVisible();
  await page.getByRole("button", { name: "Ciclos" }).click();
  await expect(page.getByRole("button", { name: "Executar ciclo agora" })).toBeVisible();
  await page.locator(".of-task", { hasText: "Manual" }).first().click();
  await expect(page.locator(".of-steps .of-ind")).toHaveCount(16);
  await page.screenshot({ path: join(SHOTS, "office-07-ciclos.png"), fullPage: true });
  // Sala de Reuniões: abrir a reunião, ver os 11 blocos e o relatório de um departamento no formato padrão
  await page.locator('.side a[href="#reunioes"]').click();
  await expect(page.getByRole("heading", { name: "Sala de Reuniões" })).toBeVisible();
  await page.locator(".of-task", { hasText: "Manual" }).first().click();
  await expect(page.getByRole("heading", { name: "Reunião de Diretoria" })).toBeVisible();
  await expect(page.locator(".of-block")).toHaveCount(11);
  await expect(page.locator(".of-block .of-room")).toHaveCount(12);
  await page.screenshot({ path: join(SHOTS, "office-08-reuniao.png"), fullPage: true });
  await page.locator(".of-block .of-room", { hasText: "Desenvolvimento & Engenharia" }).click();
  const rd = page.getByRole("dialog");
  for (const t of ["Resumo executivo", "Operações realizadas", "Indicadores", "Entregas concluídas", "Pendências", "Riscos", "Oportunidades", "Plano dos próximos três dias", "Decisões para o CEO", "Fontes e evidências"]) await expect(rd.getByRole("heading", { name: t, exact: true })).toBeVisible();
  await expect(rd.getByText("Qualidade dos dados")).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "office-09-relatorio.png") });
  await page.keyboard.press("Escape");
  // Inteligência: abre respondendo "Como está a empresa hoje?"; pergunta pronta, pergunta digitada, agente e pergunta sem correspondência
  await page.locator('.side a[href="#inteligencia"]').click();
  await expect(page.getByRole("heading", { name: "Inteligência do LinkBase" })).toBeVisible();
  await expect(page.locator('.of-answer[data-answer="hoje"]')).toBeVisible();
  await expect(page.locator(".of-answer .of-metric", { hasText: "Tarefas abertas" })).toBeVisible();
  await expect(page.locator(".of-answer .of-ind", { hasText: "Receita por cobrança integrada" }).getByText("Não conectado")).toBeVisible();
  await expect(page.locator(".toast")).toHaveCount(0, { timeout: 15_000 });
  await page.screenshot({ path: join(SHOTS, "office-10-inteligencia.png"), fullPage: true });
  await page.getByRole("button", { name: "Quais tarefas estão atrasadas?" }).click();
  await expect(page.locator('.of-answer[data-answer="atrasadas"]')).toBeVisible();
  await page.locator(".of-answer .of-fact", { hasText: "Entrega com prazo vencido" }).click();
  await expect(page.getByRole("dialog").getByText("Entrega com prazo vencido")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator("#office-ask").fill("onde dá para economizar?");
  await page.getByRole("button", { name: "Perguntar" }).click();
  await expect(page.locator('.of-answer[data-answer="reduzir_custos"]')).toBeVisible();
  await page.locator("#office-ask").fill("qual a previsão do tempo");
  await page.getByRole("button", { name: "Perguntar" }).click();
  await expect(page.getByText("Sem correspondência.")).toBeVisible();
  await expect(page.locator(".of-answer")).toHaveCount(0);
  await page.getByRole("group", { name: "Agentes" }).getByRole("button").nth(1).click();
  await expect(page.locator('.of-answer[data-answer="agente:marketing"]')).toBeVisible();
  await expect(page.locator(".of-answer", { hasText: "Responsabilidades" })).toBeVisible();
  await expect(page.getByText("Sem dados para avaliação.", { exact: true })).toBeVisible(); // coletas todas do mesmo dia: nenhuma tendência é afirmada
  await expect(page.locator(".of-trend")).toHaveCount(0);
  // da Recepção: a pergunta digitada abre a Inteligência já respondida
  await page.locator('.side .nav a[href="#recepcao"]').first().click();
  await page.locator("#office-ask-home").fill("quais decisões precisam da minha aprovação?");
  await page.locator("#office-ask-home").press("Enter");
  await expect(page.locator('.of-answer[data-answer="decisoes"]')).toBeVisible();
  await expect(page.locator(".of-answer .of-fact", { hasText: "Decisão de nível 2 para a inteligência" })).toBeVisible();

  // Centro Financeiro: DRE, fluxo de caixa e lançamento real que só libera com evidência
  await page.locator('.side a[href="#financeiro"]').click();
  await expect(page.getByRole("heading", { name: "Centro Financeiro" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /DRE simplificada/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Fluxo de caixa" })).toBeVisible();
  await page.getByRole("button", { name: "Novo lançamento" }).click();
  await page.locator("#office-fin-category").selectOption("Domínio");
  await page.locator("#office-fin-desc").fill("Renovação do domínio");
  await page.locator("#office-fin-amount").fill("59,90");
  await expect(page.getByRole("dialog").getByRole("button", { name: "Registrar" })).toBeDisabled(); // real sem evidência
  await page.locator("#office-fin-evidence").fill("Recibo 4411");
  await page.getByRole("dialog").getByRole("button", { name: "Registrar" }).click();
  await expect(page.locator(".of-entry", { hasText: "Renovação do domínio" })).toContainText("R$ 59,90");
  await expect(page.locator(".toast")).toHaveCount(0, { timeout: 15_000 });
  await page.screenshot({ path: join(SHOTS, "office-12-financeiro.png"), fullPage: true });
  // Sala de Desenvolvimento: quatro colunas e o item concluído com evidência
  await page.locator('.side a[href="#roadmap"]').click();
  await expect(page.getByRole("heading", { name: "Sala de Desenvolvimento" })).toBeVisible();
  await expect(page.locator(".of-col")).toHaveCount(4);
  await expect(page.locator('.of-col[data-col="concluida"] .of-card', { hasText: "Busca por frase exata" })).toContainText("commit abc1234");
  await page.getByRole("button", { name: "Novo item" }).click();
  await page.locator("#office-rm-title").fill("Exportar biblioteca em CSV");
  await page.getByRole("dialog").getByRole("button", { name: "Registrar" }).click();
  await expect(page.locator('.of-col[data-col="planejada"] .of-card', { hasText: "Exportar biblioteca em CSV" })).toBeVisible();
  await expect(page.locator(".toast")).toHaveCount(0, { timeout: 15_000 });
  await page.screenshot({ path: join(SHOTS, "office-13-desenvolvimento.png"), fullPage: true });
  // Centro de Segurança: postura atestada e acesso ao Office
  await page.locator('.side a[href="#seguranca"]').click();
  await expect(page.getByRole("heading", { name: "Centro de Segurança" })).toBeVisible();
  await expect(page.locator('[data-posture="adequada"]')).toBeVisible();
  await expect(page.getByText("Auditoria ativa só depois da sua autorização.")).toBeVisible();
  await expect(page.locator(".toast")).toHaveCount(0, { timeout: 15_000 });
  await page.screenshot({ path: join(SHOTS, "office-14-seguranca.png"), fullPage: true });

  await page.locator('.side a[href="#arquivo"]').click();
  await page.getByRole("button", { name: "Verificar integridade" }).click();
  await expect(page.getByText(/Íntegro · \d+ registros/)).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "office-05-arquivo.png"), fullPage: true });

  // sem rolagem horizontal em 6 larguras × 10 telas; no celular a navegação é a barra inferior
  for (const [w, h] of [[375, 812], [390, 844], [800, 1280], [1366, 768], [1920, 1080], [2560, 1080]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const v of ["recepcao", "diretoria", "inteligencia", "reunioes", "salas", "operacoes", "financeiro", "roadmap", "seguranca", "arquivo"]) {
      await page.goto(`${APP}/office#${v}`);
      await expect(page.locator(".content h1")).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${w}px ${v}`).toBeLessThanOrEqual(1);
    }
    if (w < 768) {
      await expect(page.locator(".tabbar")).toBeVisible();
      await expect(page.locator(".side")).toBeHidden();
      await expect(page.locator(".tabbar a")).toHaveCount(5);
      await page.goto(`${APP}/office#recepcao`);
      await expect(page.locator(".of-short a")).toHaveCount(4); // centros e arquivo a um toque no celular
    } else await expect(page.locator(".side")).toBeVisible();
    if (w === 390) await page.screenshot({ path: join(SHOTS, "office-06-celular.png"), fullPage: true });
    if (w === 390) { await page.goto(`${APP}/office#inteligencia`); await expect(page.locator(".of-answer")).toBeVisible(); await page.screenshot({ path: join(SHOTS, "office-11-inteligencia-celular.png"), fullPage: true }); }
  }

  // bloquear volta para a portaria
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByRole("button", { name: "Bloquear" }).click();
  await expect(page.getByRole("heading", { name: "Confirme que é você" })).toBeVisible();
  await ctx.close();
});

test("12. o criador precisa ter o e-mail confirmado: sem isso o Office responde 404 como se não existisse", async () => {
  test.skip(!process.env.DATABASE_URL, "exige DATABASE_URL");
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1, onnotice: () => {} });
  try {
    expect((await admin.get("/api/office/status")).status()).toBe(200);
    await sql`update users set email_verified_at = null where email = ${ADMIN.email}`;
    const r = await admin.get("/api/office/status");
    expect(r.status()).toBe(404);
    expect(await r.text()).toBe(await (await anon.get("/api/office/rota-que-nao-existe")).text());
    await sql`update users set email_verified_at = now() where email = ${ADMIN.email}`;
    expect((await admin.get("/api/office/status")).status()).toBe(200);
  } finally {
    await sql`update users set email_verified_at = coalesce(email_verified_at, now()) where email = ${ADMIN.email}`;
    await sql.end();
  }
});
