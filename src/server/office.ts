// LinkBase Office — Fase 2 (segundo fator, tarefas, evidências, trilha de auditoria) e Fase 3 (coletas dos agentes).
// Tudo aqui exige administrador; fora das rotas de segundo fator, exige também sessão elevada por TOTP.
import { createHash } from "node:crypto";
import type postgres from "postgres";
import { sql } from "./db";
import { ApiError, json, readJson, v } from "./http";
import { requireAdmin } from "./access";
import { decrypt, encrypt, rateLimit, sha, verifyPassword, SESSION_COOKIE, type User } from "./auth";
import { matchStep, newSecret, otpauthUri } from "./totp";
import { INTEGRATIONS, integrationById, noteBuild, toolById, type Metric } from "./office-tools";
import type { Ctx } from "./routes";

type Q = postgres.TransactionSql;
type On = (method: string, path: string, handler: (ctx: Ctx) => Promise<Response>) => unknown;

export const STATUSES = ["backlog", "planejada", "autorizada", "em_execucao", "em_validacao", "concluida", "bloqueada", "cancelada", "falha"] as const;
export type Status = (typeof STATUSES)[number];
const PRIORITIES = ["critica", "alta", "media", "baixa"] as const;
const TERMINAL: Status[] = ["concluida", "cancelada"];
// BACKLOG → PLANEJADA → AUTORIZADA → EM EXECUÇÃO → EM VALIDAÇÃO → CONCLUÍDA, com BLOQUEADA, CANCELADA e FALHA como desvios.
const FLOW: Record<Status, Status[]> = {
  backlog: ["planejada", "cancelada"],
  planejada: ["autorizada", "backlog", "bloqueada", "cancelada"],
  autorizada: ["em_execucao", "bloqueada", "cancelada"],
  em_execucao: ["em_validacao", "bloqueada", "falha", "cancelada"],
  em_validacao: ["concluida", "em_execucao", "falha"],
  bloqueada: ["cancelada"], // + retorno ao estado anterior ao bloqueio (resume_status)
  falha: ["planejada", "cancelada"],
  concluida: [],
  cancelada: [],
};
const NOTE_REQUIRED: Status[] = ["bloqueada", "cancelada", "falha"];
const sessionMinutes = () => Math.min(240, Math.max(5, Math.floor(Number(process.env.OFFICE_SESSION_MIN)) || 30));

function sessionId(req: Request) {
  const m = (req.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  if (!m) throw new ApiError(401, "Sessão expirada. Entre novamente.");
  return sha(decodeURIComponent(m[1]));
}

// ---------------- Trilha de auditoria (só inserção, hash encadeado) ----------------

type AuditIn = { actorKind?: "ceo" | "agente" | "sistema"; actor: string; action: string; tool?: string | null; taskId?: string | null; target?: string | null; result?: "ok" | "negado" | "erro"; evidence?: string | null; detail?: Record<string, unknown> };
type AuditRow = { at: string; actor_kind: string; actor: string; action: string; tool: string | null; task_id: string | null; target: string | null; result: string; evidence: string | null; detail: unknown };

// JSON com chaves ordenadas: o jsonb do Postgres não preserva a ordem, e o hash precisa ser recalculável.
const stable = (x: unknown): string =>
  x === null || typeof x !== "object" ? JSON.stringify(x ?? null)
  : Array.isArray(x) ? `[${x.map(stable).join(",")}]`
  : `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${stable((x as Record<string, unknown>)[k])}`).join(",")}}`;

const auditHash = (prev: string | null, r: AuditRow) =>
  createHash("sha256").update(stable([prev, r.at, r.actor_kind, r.actor, r.action, r.tool, r.task_id, r.target, r.result, r.evidence, r.detail])).digest("hex");

async function auditTx(tx: Q, a: AuditIn) {
  await tx`select pg_advisory_xact_lock(727275)`; // uma inserção por vez: cada linha assina a anterior
  const [last] = await tx`select hash from office.audit_log order by id desc limit 1`;
  const row: AuditRow = {
    at: new Date().toISOString(), actor_kind: a.actorKind || "ceo", actor: a.actor, action: a.action, tool: a.tool ?? null, task_id: a.taskId ?? null,
    target: a.target ?? null, result: a.result || "ok", evidence: a.evidence ?? null, detail: JSON.parse(JSON.stringify(a.detail || {})),
  };
  await tx`insert into office.audit_log (at, actor_kind, actor, action, tool, task_id, target, result, evidence, detail, prev_hash, hash)
           values (${row.at}, ${row.actor_kind}, ${row.actor}, ${row.action}, ${row.tool}, ${row.task_id}, ${row.target}, ${row.result}, ${row.evidence}, ${tx.json(row.detail as never)}, ${last?.hash ?? null}, ${auditHash(last?.hash ?? null, row)})`;
}
const audit = (a: AuditIn) => sql.begin((tx) => auditTx(tx, a));

async function verifyChain() {
  let prev: string | null = null, checked = 0, after = 0;
  for (;;) {
    const rows = await sql`select id, at, actor_kind, actor, action, tool, task_id, target, result, evidence, detail, prev_hash, hash from office.audit_log where id > ${after} order by id limit 1000`;
    if (!rows.length) return { ok: true, checked, broken_at: null };
    for (const r of rows) {
      const row: AuditRow = { at: new Date(r.at).toISOString(), actor_kind: r.actor_kind, actor: r.actor, action: r.action, tool: r.tool, task_id: r.task_id, target: r.target, result: r.result, evidence: r.evidence, detail: r.detail };
      if (r.prev_hash !== prev || r.hash !== auditHash(prev, row)) return { ok: false, checked, broken_at: Number(r.id) };
      prev = r.hash;
      after = Number(r.id);
      checked++;
    }
  }
}

// ---------------- Segundo fator e sessão elevada ----------------

// Valida e consome um código TOTP: cada código vale uma única vez (last_step só avança).
async function consumeCode(user: User, code: unknown, pending = false) {
  await rateLimit("office-totp:" + user.id, 10, 300);
  const [m] = await sql`select secret_enc, confirmed_at from office.mfa where user_id = ${user.id}`;
  if (!m || (!pending && !m.confirmed_at)) throw new ApiError(403, "Segundo fator não configurado.", { codigo: "MFA_AUSENTE" });
  const step = matchStep(decrypt(m.secret_enc) || "", String(code ?? "").replace(/\s/g, ""));
  const used = step !== null && (await sql`update office.mfa set last_step = ${step}, confirmed_at = coalesce(confirmed_at, now()) where user_id = ${user.id} and last_step < ${step} returning 1`).length > 0;
  if (!used) {
    await audit({ actor: user.id, action: "mfa.codigo", result: "negado" });
    throw new ApiError(403, "Código inválido ou já usado. Aguarde o próximo código do aplicativo autenticador.", { codigo: "MFA_CODIGO" });
  }
}

async function elevate(req: Request) {
  const [e] = await sql`insert into office.elevations (session_id, expires_at) values (${sessionId(req)}, now() + ${sessionMinutes() + " minutes"}::interval)
                        on conflict (session_id) do update set expires_at = excluded.expires_at returning expires_at`;
  return e.expires_at as Date;
}

async function requireOffice(ctx: Ctx) {
  await requireAdmin(ctx.user);
  const [e] = await sql`select 1 from office.elevations where session_id = ${sessionId(ctx.req)} and expires_at > now()`;
  if (!e) throw new ApiError(403, "Confirme o segundo fator para abrir o Office.", { codigo: "MFA_NECESSARIA" });
}

// ---------------- Tarefas ----------------

const taskCols = () => sql`t.id, t.code, t.department_id, d.name as department, t.title, t.description, t.objective, t.priority, t.level, t.status, t.resume_status, t.due_at, t.next_action, t.created_at, t.updated_at,
  (select count(*)::int from office.task_evidence e where e.task_id = t.id) as evidence_count,
  (select count(*)::int from office.task_deps x join office.tasks dt on dt.id = x.depends_on where x.task_id = t.id and dt.status <> 'concluida') as open_deps`;

type Task = { id: string; code: string; department_id: string; title: string; description: string | null; objective: string | null; priority: string; level: number; status: Status; resume_status: Status | null; due_at: Date | null; next_action: string | null };

const allowed = (t: Pick<Task, "status" | "resume_status">): Status[] => (t.status === "bloqueada" && t.resume_status ? [t.resume_status, ...FLOW.bloqueada] : FLOW[t.status]);
const dateOrNull = (x: unknown) => {
  if (x === undefined || x === null || x === "") return null;
  const d = new Date(String(x));
  if (Number.isNaN(d.getTime())) throw new ApiError(400, "Prazo inválido.");
  return d;
};
const levelOf = (x: unknown) => {
  const n = Number(x ?? 1);
  if (![1, 2, 3].includes(n)) throw new ApiError(400, "Nível de autonomia: 1, 2 ou 3.");
  return n;
};
async function department(id: unknown) {
  const [d] = await sql`select id, name from office.departments where id = ${v.req(id, 40, "Departamento")}`;
  if (!d) throw new ApiError(400, "Departamento inexistente.");
  return d;
}
async function taskById(q: Q, id: string, lock = false) {
  const [t] = await q`select t.* from office.tasks t where t.id = ${v.uuid(id)} ${lock ? q`for update` : q``}`;
  if (!t) throw new ApiError(404, "Tarefa não encontrada.");
  return t as unknown as Task;
}

async function transition(ctx: Ctx) {
  const b = await readJson(ctx.req);
  const to = v.oneOf<Status>(b.to, STATUSES, "to");
  const note = v.str(b.note, 1000, "Observação")?.trim() || null;
  const peek = await taskById(sql as unknown as Q, ctx.params.id);
  if (!to || !allowed(peek).includes(to)) throw new ApiError(409, `Transição inválida: ${peek.status} → ${to || "?"}.`, { codigo: "TRANSICAO_INVALIDA", permitidas: allowed(peek) });
  if (NOTE_REQUIRED.includes(to) && !note) throw new ApiError(400, "Informe o motivo.", { codigo: "MOTIVO_OBRIGATORIO" });

  const approving = to === "autorizada" && peek.level >= 2;
  const rejecting = peek.status === "planejada" && to === "backlog" && peek.level >= 2;
  if (rejecting && !note) throw new ApiError(400, "Informe o motivo da rejeição.", { codigo: "MOTIVO_OBRIGATORIO" });
  if (approving) {
    // Nível 3: além do código novo, o CEO confirma digitando o identificador da tarefa. Nada crítico é autorizado por implicação.
    if (peek.level === 3 && String(b.confirm ?? "").trim() !== peek.code) throw new ApiError(400, `Para autorizar uma tarefa crítica, digite ${peek.code}.`, { codigo: "CONFIRMACAO_OBRIGATORIA" });
    await consumeCode(ctx.user, b.code);
  }

  const task = await sql.begin(async (tx) => {
    const t = await taskById(tx, ctx.params.id, true);
    if (t.status !== peek.status || t.level !== peek.level) throw new ApiError(409, "A tarefa mudou enquanto você decidia. Recarregue.", { codigo: "CONFLITO" });
    if (to === "em_execucao") {
      const [{ n }] = await tx`select count(*)::int as n from office.task_deps x join office.tasks dt on dt.id = x.depends_on where x.task_id = ${t.id} and dt.status <> 'concluida'`;
      if (n > 0) throw new ApiError(409, `Há ${n} ${n === 1 ? "dependência não concluída" : "dependências não concluídas"}.`, { codigo: "DEPENDENCIA_ABERTA" });
    }
    if (to === "concluida") {
      // Concluir exige comprovação verificável: um link ou um registro. Nota sozinha não comprova.
      const [{ n }] = await tx`select count(*)::int as n from office.task_evidence where task_id = ${t.id} and kind in ('link', 'registro')`;
      if (n === 0) throw new ApiError(409, "Anexe ao menos uma evidência (link ou registro) antes de concluir.", { codigo: "EVIDENCIA_OBRIGATORIA" });
    }
    const [u] = await tx`update office.tasks set status = ${to}, resume_status = ${to === "bloqueada" ? t.status : null}, updated_at = now() where id = ${t.id} returning *`;
    await auditTx(tx, {
      actor: ctx.user.id, action: approving ? "tarefa.autorizar" : rejecting ? "tarefa.rejeitar" : "tarefa.transicao", taskId: t.id, target: t.code,
      detail: { de: t.status, para: to, nivel: t.level, ...(note ? { observacao: note } : {}), ...(approving ? { segundo_fator: true } : {}) },
    });
    return u;
  });
  return json({ task });
}

// ---------------- Agentes: coletas só de leitura (Fase 3) ----------------

type CollectResult = { department_id: string; tool_id: string; status: "ok" | "erro" | "nao_conectado"; metrics: number; error?: string; needs?: string };
const withTimeout = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("Tempo esgotado.")), ms))]);

// Executa as ferramentas permitidas. Fonte não conectada não gera número nem execução: o indicador continua "Sem dados".
async function collect(pairs: { department_id: string; tool_id: string }[], trigger: "manual" | "agendado"): Promise<CollectResult[]> {
  const out: CollectResult[] = [];
  for (const { department_id, tool_id } of pairs) {
    const tool = toolById(tool_id);
    const integ = tool && integrationById(tool.integration);
    if (!tool || !integ) continue;
    if (!integ.connected()) { out.push({ department_id, tool_id, status: "nao_conectado", metrics: 0, needs: integ.needs }); continue; }
    const started = new Date(), t0 = performance.now();
    let metrics: Metric[] = [], error: string | null = null;
    try { metrics = await withTimeout(tool.run(), 12_000); } catch (e) { error = String((e as Error).message || e).slice(0, 300); }
    const finished = new Date(), ms = Math.round(performance.now() - t0);
    await sql.begin(async (tx) => {
      const [run] = await tx`insert into office.runs (department_id, tool_id, trigger, status, started_at, finished_at, duration_ms, error, metrics_count)
                             values (${department_id}, ${tool_id}, ${trigger}, ${error ? "erro" : "ok"}, ${started}, ${finished}, ${ms}, ${error}, ${metrics.length}) returning id`;
      for (const m of metrics)
        await tx`insert into office.metrics (run_id, department_id, tool_id, key, label, indicator, value, text_value, unit, kind, source, period_start, period_end, collected_at)
                 values (${run.id}, ${department_id}, ${tool_id}, ${m.key}, ${m.label}, ${m.indicator ?? null}, ${m.value ?? null}, ${m.text ?? null}, ${m.unit ?? null}, ${m.kind || "real"}, ${tool.source}, ${m.period?.[0] ?? null}, ${m.period?.[1] ?? null}, ${finished})`;
      await auditTx(tx, { actorKind: "agente", actor: department_id, action: "coleta.executar", tool: tool_id, target: department_id, result: error ? "erro" : "ok", evidence: `coleta ${run.id}`, detail: { metricas: metrics.length, ms, origem: trigger, ...(error ? { erro: error } : {}) } });
    });
    out.push({ department_id, tool_id, status: error ? "erro" : "ok", metrics: metrics.length, ...(error ? { error } : {}) });
  }
  return out;
}

// Retrato mais recente: métricas da última coleta bem-sucedida de cada ferramenta, com o valor anterior para comparação.
const latestMetrics = (where: ReturnType<typeof sql>) => sql`
  select m.department_id, m.tool_id, m.key, m.label, m.indicator, m.value::float8 as value, m.text_value, m.unit, m.kind, m.source, m.period_start, m.period_end, m.collected_at,
    (select p.value::float8 from office.metrics p where p.department_id = m.department_id and p.key = m.key and p.id < m.id order by p.id desc limit 1) as prev_value,
    (select p.collected_at from office.metrics p where p.department_id = m.department_id and p.key = m.key and p.id < m.id order by p.id desc limit 1) as prev_at
  from office.metrics m
  where m.run_id in (select distinct on (r.department_id, r.tool_id) r.id from office.runs r where r.status = 'ok' order by r.department_id, r.tool_id, r.finished_at desc) and ${where}
  order by m.id`;
const HEADLINE = ["contas", "contas_ativas_3d", "lista_espera", "versao", "banco_bytes", "fila_pendentes", "deploys_mes", "cron_min"];
const integrations = () => INTEGRATIONS.map((i) => ({ id: i.id, name: i.name, connected: i.connected(), needs: i.needs }));

// Chamado por /api/cron: registra que o agendador rodou e qual build está no ar. Nunca derruba o agendador.
export async function cronBeat() {
  await sql`insert into office.heartbeats (name, last_at) values ('cron', now()) on conflict (name) do update set last_at = now(), beats = office.heartbeats.beats + 1`;
  await noteBuild();
}

export function registerOffice(on: On) {
  // --- segundo fator ---
  on("GET", "office/status", async (ctx) => {
    await requireAdmin(ctx.user);
    const [m] = await sql`select confirmed_at from office.mfa where user_id = ${ctx.user.id}`;
    const [e] = await sql`select expires_at from office.elevations where session_id = ${sessionId(ctx.req)} and expires_at > now()`;
    return json({ mfa: !m ? "ausente" : m.confirmed_at ? "ativa" : "pendente", elevated: !!e, expires_at: e?.expires_at ?? null, session_minutes: sessionMinutes() });
  });
  on("POST", "office/mfa/setup", async (ctx) => {
    await requireAdmin(ctx.user);
    await rateLimit("office-setup:" + ctx.user.id, 5, 900);
    const b = await readJson(ctx.req);
    const [u] = await sql`select password_hash from users where id = ${ctx.user.id}`;
    if (!(await verifyPassword(String(b.password ?? ""), u.password_hash))) throw new ApiError(403, "Senha incorreta.");
    const [m] = await sql`select confirmed_at from office.mfa where user_id = ${ctx.user.id}`;
    if (m?.confirmed_at) throw new ApiError(409, "O segundo fator já está ativo.");
    const secret = newSecret();
    await sql`insert into office.mfa (user_id, secret_enc) values (${ctx.user.id}, ${encrypt(secret)}) on conflict (user_id) do update set secret_enc = excluded.secret_enc, last_step = 0, created_at = now()`;
    await audit({ actor: ctx.user.id, action: "mfa.configurar" });
    return json({ secret, uri: otpauthUri(secret, ctx.user.email) });
  });
  on("POST", "office/mfa/confirm", async (ctx) => {
    await requireAdmin(ctx.user);
    await consumeCode(ctx.user, (await readJson(ctx.req)).code, true);
    const expires_at = await elevate(ctx.req);
    await audit({ actor: ctx.user.id, action: "mfa.ativar" });
    return json({ ok: true, expires_at });
  });
  on("POST", "office/mfa/verify", async (ctx) => {
    await requireAdmin(ctx.user);
    await consumeCode(ctx.user, (await readJson(ctx.req)).code);
    const expires_at = await elevate(ctx.req);
    await audit({ actor: ctx.user.id, action: "office.entrar" });
    return json({ ok: true, expires_at });
  });
  on("POST", "office/lock", async (ctx) => {
    await requireAdmin(ctx.user);
    const gone = await sql`delete from office.elevations where session_id = ${sessionId(ctx.req)} returning 1`;
    if (gone.length) await audit({ actor: ctx.user.id, action: "office.bloquear" });
    return json({ ok: true });
  });

  // --- visão geral: Recepção e Mesa do CEO ---
  on("GET", "office/overview", async (ctx) => {
    await requireOffice(ctx);
    const [departments, totals, approvals, validations, blocked, overdue, failed, activity] = await Promise.all([
      sql`select d.id, d.ord, d.name, d.agent_name, d.agent_role, d.wave,
            count(t.id) filter (where t.status not in ('concluida', 'cancelada'))::int as open,
            count(t.id) filter (where t.status = 'bloqueada')::int as blocked,
            count(t.id) filter (where t.status not in ('concluida', 'cancelada') and t.due_at < now())::int as overdue,
            count(t.id) filter (where (t.status = 'planejada' and t.level >= 2) or t.status = 'em_validacao')::int as awaiting
          from office.departments d left join office.tasks t on t.department_id = d.id group by d.id order by d.ord`,
      sql`select status, count(*)::int as n from office.tasks group by status`,
      sql`select ${taskCols()} from office.tasks t join office.departments d on d.id = t.department_id where t.status = 'planejada' and t.level >= 2 order by t.level desc, t.updated_at limit 50`,
      sql`select ${taskCols()} from office.tasks t join office.departments d on d.id = t.department_id where t.status = 'em_validacao' order by t.updated_at limit 50`,
      sql`select ${taskCols()} from office.tasks t join office.departments d on d.id = t.department_id where t.status = 'bloqueada' order by t.updated_at limit 50`,
      sql`select ${taskCols()} from office.tasks t join office.departments d on d.id = t.department_id where t.status not in ('concluida', 'cancelada') and t.due_at < now() order by t.due_at limit 50`,
      sql`select ${taskCols()} from office.tasks t join office.departments d on d.id = t.department_id where t.status = 'falha' order by t.updated_at limit 50`,
      sql`select id, at, actor_kind, action, target, result, detail from office.audit_log order by id desc limit 12`,
    ]);
    const headline = await latestMetrics(sql`m.key in ${sql(HEADLINE)}`);
    return json({ departments, totals: Object.fromEntries(totals.map((r) => [r.status, r.n])), desk: { approvals, validations, blocked, overdue, failed }, activity, headline, integrations: integrations() });
  });
  on("GET", "office/departments/:id", async (ctx) => {
    await requireOffice(ctx);
    const [dept] = await sql`select * from office.departments where id = ${ctx.params.id}`;
    if (!dept) throw new ApiError(404, "Departamento não encontrado.");
    const tasks = await sql`select ${taskCols()} from office.tasks t join office.departments d on d.id = t.department_id where t.department_id = ${dept.id} order by t.updated_at desc limit 200`;
    const perms = await sql`select tool_id from office.agent_tools where department_id = ${dept.id} order by tool_id`;
    const tools = perms.flatMap((p) => {
      const t = toolById(p.tool_id), i = t && integrationById(t.integration);
      return t && i ? [{ id: t.id, name: t.name, source: t.source, integration: i.name, connected: i.connected(), needs: i.needs }] : [];
    });
    const metrics = await latestMetrics(sql`m.department_id = ${dept.id}`);
    const runs = await sql`select id, tool_id, trigger, status, finished_at, duration_ms, error, metrics_count from office.runs where department_id = ${dept.id} order by finished_at desc limit 10`;
    return json({ department: dept, tasks, tools, metrics, runs });
  });

  // --- coletas dos agentes ---
  on("POST", "office/collect", async (ctx) => {
    await requireOffice(ctx);
    await rateLimit("office-collect:" + ctx.user.id, 30, 3600);
    const b = await readJson(ctx.req);
    const dept = b.department_id ? (await department(b.department_id)).id as string : null;
    const tool = v.str(b.tool_id, 60, "Ferramenta");
    if (tool && !dept) throw new ApiError(400, "Informe o departamento da ferramenta.");
    const pairs = await sql`select department_id, tool_id from office.agent_tools where true ${dept ? sql`and department_id = ${dept}` : sql``} ${tool ? sql`and tool_id = ${tool}` : sql``} order by department_id, tool_id`;
    if (dept && tool && !pairs.length) {
      // Ferramenta fora da lista do agente: barrado e registrado.
      await audit({ actorKind: "agente", actor: dept, action: "coleta.executar", tool: tool.slice(0, 60), target: dept, result: "negado", detail: { motivo: "ferramenta não permitida para este agente" } });
      throw new ApiError(403, "Este agente não tem permissão para usar essa ferramenta.", { codigo: "FERRAMENTA_NAO_PERMITIDA" });
    }
    return json({ results: await collect(pairs as unknown as { department_id: string; tool_id: string }[], "manual") });
  });

  // --- tarefas ---
  on("GET", "office/tasks", async (ctx) => {
    await requireOffice(ctx);
    const dept = ctx.url.searchParams.get("dept");
    const status = v.oneOf<Status>(ctx.url.searchParams.get("status"), STATUSES, "status");
    const tasks = await sql`select ${taskCols()} from office.tasks t join office.departments d on d.id = t.department_id
                            where true ${dept ? sql`and t.department_id = ${dept}` : sql``} ${status ? sql`and t.status = ${status}` : sql``}
                            order by t.updated_at desc limit 300`;
    return json({ tasks });
  });
  on("POST", "office/tasks", async (ctx) => {
    await requireOffice(ctx);
    const b = await readJson(ctx.req);
    const dept = await department(b.department_id);
    const task = await sql.begin(async (tx) => {
      const [t] = await tx`insert into office.tasks (department_id, title, description, objective, priority, level, due_at, next_action, created_by)
                           values (${dept.id}, ${v.req(b.title, 200, "Título")}, ${v.str(b.description, 4000, "Descrição")}, ${v.str(b.objective, 1000, "Objetivo")},
                                   ${v.oneOf(b.priority, PRIORITIES, "Prioridade") || "media"}, ${levelOf(b.level)}, ${dateOrNull(b.due_at)}, ${v.str(b.next_action, 500, "Próxima ação")}, ${ctx.user.id}) returning *`;
      await auditTx(tx, { actor: ctx.user.id, action: "tarefa.criar", taskId: t.id, target: t.code, detail: { departamento: dept.id, nivel: t.level, prioridade: t.priority } });
      return t;
    });
    return json({ task }, 201);
  });
  on("GET", "office/tasks/:id", async (ctx) => {
    await requireOffice(ctx);
    const [task] = await sql`select ${taskCols()} from office.tasks t join office.departments d on d.id = t.department_id where t.id = ${v.uuid(ctx.params.id)}`;
    if (!task) throw new ApiError(404, "Tarefa não encontrada.");
    const [deps, dependents, evidence, history] = await Promise.all([
      sql`select dt.id, dt.code, dt.title, dt.status from office.task_deps x join office.tasks dt on dt.id = x.depends_on where x.task_id = ${task.id} order by dt.code`,
      sql`select dt.id, dt.code, dt.title, dt.status from office.task_deps x join office.tasks dt on dt.id = x.task_id where x.depends_on = ${task.id} order by dt.code`,
      sql`select id, kind, ref, note, created_at from office.task_evidence where task_id = ${task.id} order by created_at`,
      sql`select id, at, actor_kind, action, result, detail from office.audit_log where task_id = ${task.id} order by id desc limit 200`,
    ]);
    return json({ task, deps, dependents, evidence, history, allowed: allowed(task as unknown as Task) });
  });
  on("PATCH", "office/tasks/:id", async (ctx) => {
    await requireOffice(ctx);
    const b = await readJson(ctx.req);
    const task = await sql.begin(async (tx) => {
      const t = await taskById(tx, ctx.params.id, true);
      if (TERMINAL.includes(t.status)) throw new ApiError(409, "Tarefa encerrada não pode ser editada.", { codigo: "TAREFA_ENCERRADA" });
      // Depois de autorizada, o escopo fica travado: mudar o que foi aprovado exigiria nova aprovação.
      const scopeOpen = t.status === "backlog" || t.status === "planejada";
      const set: Record<string, unknown> = {};
      const scope: Record<string, unknown> = {};
      if (b.title !== undefined) scope.title = v.req(b.title, 200, "Título");
      if (b.description !== undefined) scope.description = v.str(b.description, 4000, "Descrição");
      if (b.objective !== undefined) scope.objective = v.str(b.objective, 1000, "Objetivo");
      if (b.level !== undefined) scope.level = levelOf(b.level);
      if (b.department_id !== undefined) scope.department_id = (await department(b.department_id)).id;
      for (const [k, val] of Object.entries(scope)) if (val !== (t as unknown as Record<string, unknown>)[k]) set[k] = val;
      if (Object.keys(set).length && !scopeOpen) throw new ApiError(409, "Título, descrição, objetivo, nível e departamento só mudam antes da autorização.", { codigo: "ESCOPO_TRAVADO" });
      if (b.priority !== undefined) set.priority = v.oneOf(b.priority, PRIORITIES, "Prioridade") || t.priority;
      if (b.due_at !== undefined) set.due_at = dateOrNull(b.due_at);
      if (b.next_action !== undefined) set.next_action = v.str(b.next_action, 500, "Próxima ação");
      if (!Object.keys(set).length) return t;
      const [u] = await tx`update office.tasks set ${tx(set as never)}, updated_at = now() where id = ${t.id} returning *`;
      // Toda mudança de responsabilidade gera registro próprio.
      if (set.department_id) await auditTx(tx, { actor: ctx.user.id, action: "tarefa.responsavel", taskId: t.id, target: t.code, detail: { de: t.department_id, para: set.department_id } });
      const fields = Object.keys(set).filter((k) => k !== "department_id");
      if (fields.length) await auditTx(tx, { actor: ctx.user.id, action: "tarefa.editar", taskId: t.id, target: t.code, detail: { campos: fields, ...(set.level ? { nivel_de: t.level, nivel_para: set.level } : {}) } });
      return u;
    });
    return json({ task });
  });
  on("POST", "office/tasks/:id/transition", async (ctx) => {
    await requireOffice(ctx);
    return transition(ctx);
  });
  on("POST", "office/tasks/:id/evidence", async (ctx) => {
    await requireOffice(ctx);
    const b = await readJson(ctx.req);
    const kind = v.oneOf<"link" | "registro" | "nota">(b.kind, ["link", "registro", "nota"], "Tipo");
    if (!kind) throw new ApiError(400, "Tipo de evidência: link, registro ou nota.");
    const ref = v.req(b.ref, 2000, "Evidência");
    if (kind === "link") {
      let ok = false;
      try { ok = ["http:", "https:"].includes(new URL(ref).protocol); } catch { /* inválida */ }
      if (!ok) throw new ApiError(400, "O link precisa começar com http:// ou https://.");
    }
    if (kind === "registro" && ref.length > 300) throw new ApiError(400, "Registro: até 300 caracteres (identificador de commit, deploy, consulta, documento).");
    const evidence = await sql.begin(async (tx) => {
      const t = await taskById(tx, ctx.params.id, true);
      if (TERMINAL.includes(t.status)) throw new ApiError(409, "Tarefa encerrada não recebe evidência.", { codigo: "TAREFA_ENCERRADA" });
      const [e] = await tx`insert into office.task_evidence (task_id, kind, ref, note, created_by) values (${t.id}, ${kind}, ${ref}, ${v.str(b.note, 1000, "Observação")}, ${ctx.user.id}) returning id, kind, ref, note, created_at`;
      await auditTx(tx, { actor: ctx.user.id, action: "tarefa.evidencia", taskId: t.id, target: t.code, evidence: kind === "nota" ? null : ref.slice(0, 300), detail: { tipo: kind } });
      return e;
    });
    return json({ evidence }, 201);
  });
  on("POST", "office/tasks/:id/deps", async (ctx) => {
    await requireOffice(ctx);
    const b = await readJson(ctx.req);
    const code = v.req(b.depends_on, 40, "Dependência").toUpperCase();
    await sql.begin(async (tx) => {
      const t = await taskById(tx, ctx.params.id, true);
      if (t.status !== "backlog" && t.status !== "planejada") throw new ApiError(409, "Dependências só mudam antes da autorização.", { codigo: "ESCOPO_TRAVADO" });
      const [dep] = await tx`select id, code from office.tasks where code = ${code}`;
      if (!dep) throw new ApiError(404, `Tarefa ${code} não encontrada.`);
      if (dep.id === t.id) throw new ApiError(400, "Uma tarefa não depende dela mesma.");
      const [cycle] = await tx`with recursive up(id) as (select ${dep.id}::uuid union select x.depends_on from office.task_deps x join up on x.task_id = up.id) select 1 from up where id = ${t.id}`;
      if (cycle) throw new ApiError(409, `${dep.code} já depende de ${t.code}: a ligação criaria um ciclo.`, { codigo: "CICLO" });
      const added = await tx`insert into office.task_deps (task_id, depends_on) values (${t.id}, ${dep.id}) on conflict do nothing returning 1`;
      if (added.length) await auditTx(tx, { actor: ctx.user.id, action: "tarefa.dependencia", taskId: t.id, target: t.code, detail: { depende_de: dep.code } });
    });
    return json({ ok: true }, 201);
  });
  on("DELETE", "office/tasks/:id/deps/:dep", async (ctx) => {
    await requireOffice(ctx);
    await sql.begin(async (tx) => {
      const t = await taskById(tx, ctx.params.id, true);
      if (t.status !== "backlog" && t.status !== "planejada") throw new ApiError(409, "Dependências só mudam antes da autorização.", { codigo: "ESCOPO_TRAVADO" });
      const gone = await tx`delete from office.task_deps x using office.tasks dt where x.task_id = ${t.id} and x.depends_on = ${v.uuid(ctx.params.dep)} and dt.id = x.depends_on returning dt.code`;
      if (gone.length) await auditTx(tx, { actor: ctx.user.id, action: "tarefa.dependencia.remover", taskId: t.id, target: t.code, detail: { dependia_de: gone[0].code } });
    });
    return json({ ok: true });
  });

  // --- Arquivo Corporativo: registro de atividades ---
  on("GET", "office/audit", async (ctx) => {
    await requireOffice(ctx);
    const before = Number(ctx.url.searchParams.get("before")) || null;
    const limit = Math.min(200, Math.max(1, Number(ctx.url.searchParams.get("limit")) || 50));
    const rows = await sql`select id, at, actor_kind, action, tool, target, result, evidence, detail from office.audit_log ${before ? sql`where id < ${before}` : sql``} order by id desc limit ${limit}`;
    const [{ n }] = await sql`select count(*)::int as n from office.audit_log`;
    return json({ rows, total: n });
  });
  on("GET", "office/audit/verify", async (ctx) => {
    await requireOffice(ctx);
    return json(await verifyChain());
  });
}
