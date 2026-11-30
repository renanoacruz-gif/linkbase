// LinkBase Office — rotas: segundo fator, tarefas, evidências, coletas dos agentes, ciclos, achados, prestação de contas e inteligência (Fases 2 a 6).
// Só o criador entra (primeiro e-mail de OWNER_EMAIL, preso à conta que ativou o segundo fator), sempre por sessão de navegador.
// Para qualquer outra pessoa, com ou sem login, estas rotas respondem 404, como se não existissem.
import { sql } from "./db";
import { clientIp } from "../lib/client-ip";
import { ApiError, json, readJson, v } from "./http";
import { isCreatorEmail } from "./office-access";
import { ensureOfficeMigrated } from "./office-migrate";
import { decrypt, encrypt, rateLimit, sha, verifyPassword, SESSION_COOKIE, type User } from "./auth";
import { matchStep, newSecret, otpauthUri } from "./totp";
import { integrationById, toolById } from "./office-tools";
import { audit, auditTx, verifyChain, type Q } from "./office-audit";
import { collect, collectHours, cycleSummary, evaluateFindings, integrations, latestMetrics, HEADLINE, openCycle, processSteps, reportWindow } from "./office-engine";
import { answer, askAgent, match, panel } from "./office-intel";
import { registerCenters } from "./office-centers";
import type { Ctx } from "./routes";

type Handler = (ctx: Ctx) => Promise<Response>;
type On = (method: string, path: string, handler: Handler, opts?: { public?: boolean; scope?: "any" }) => unknown;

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

// ---------------- Segundo fator e sessão elevada ----------------

const notFound = () => new ApiError(404, "Rota não encontrada.");
const clientOf = (req: Request) => ({ ip: clientIp(req.headers, process.env, "desconhecido"), agente: (req.headers.get("user-agent") || "").slice(0, 120) });

// Outra conta tentou alcançar o Office: fica registrado (no máximo 5 registros por hora por conta) e vira alerta para o criador.
async function denied(ctx: Ctx, motivo: string) {
  try {
    // Antes do criador abrir o Office pela primeira vez (ou do agendador rodar) as tabelas não existem: não há onde registrar.
    if (!(await sql`select to_regclass('office.audit_log') as t`)[0].t) return;
    await rateLimit("office-negado:" + ctx.user.id, 5, 3600);
    await audit({ actorKind: "sistema", actor: ctx.user.id, action: "acesso.negado", target: ctx.url.pathname.slice(0, 120), result: "negado", detail: { motivo, ...clientOf(ctx.req) } });
  } catch { /* limite de registros atingido: a resposta continua 404 */ }
}

// Portão único de todas as rotas do Office.
async function gate(ctx: Ctx, level: "criador" | "office") {
  // Só sessão de navegador: token da extensão ou qualquer cabeçalho Authorization não entra.
  if (!ctx.user || ctx.req.headers.get("authorization")) throw notFound();
  if (!isCreatorEmail(ctx.user.email)) { await denied(ctx, "conta não é a do criador"); throw notFound(); }
  // E-mail do criador precisa estar confirmado: a conta de um endereço não confirmado não prova que é dele.
  if (!(await sql`select 1 from users where id = ${ctx.user.id} and email_verified_at is not null`).length) { await denied(ctx, "e-mail do criador não confirmado"); throw notFound(); }
  if (!["GET", "HEAD"].includes(ctx.req.method)) {
    // Escrita exige o cabeçalho Origin do próprio site (o restante do app aceita a ausência dele).
    const origin = ctx.req.headers.get("origin"), host = ctx.req.headers.get("x-forwarded-host") || ctx.req.headers.get("host");
    let same = false;
    try { same = !!origin && !!host && new URL(origin).host === host; } catch { /* origem malformada */ }
    if (!same) throw new ApiError(403, "Origem não permitida.");
  }
  await ensureOfficeMigrated();
  // O Office fica preso à conta que ativou o segundo fator, mesmo que OWNER_EMAIL mude depois.
  const [pin] = await sql`select user_id from office.mfa limit 1`;
  if (pin && pin.user_id !== ctx.user.id) { await denied(ctx, "segundo fator pertence a outra conta"); throw notFound(); }
  if (level === "office") {
    const [e] = await sql`select 1 from office.elevations where session_id = ${sessionId(ctx.req)} and expires_at > now()`;
    if (!e) throw new ApiError(403, "Confirme o segundo fator para abrir o Office.", { codigo: "MFA_NECESSARIA" });
  }
}

// Valida e consome um código TOTP: cada código vale uma única vez (last_step só avança).
// Cinco erros seguidos bloqueiam o Office por 15 minutos; dez, por 1 hora; daí em diante, 24 horas a cada cinco.
async function consumeCode(ctx: Ctx, code: unknown, pending = false) {
  const user = ctx.user;
  await rateLimit("office-totp:" + user.id, 10, 300);
  const [m] = await sql`select secret_enc, confirmed_at, locked_until, locked_until > now() as locked from office.mfa where user_id = ${user.id}`;
  if (!m || (!pending && !m.confirmed_at)) throw new ApiError(403, "Segundo fator não configurado.", { codigo: "MFA_AUSENTE" });
  if (m.locked) {
    await audit({ actor: user.id, action: "mfa.codigo", result: "negado", detail: { motivo: "bloqueado por tentativas", ...clientOf(ctx.req) } });
    throw new ApiError(403, "Office bloqueado por excesso de códigos errados. Tente de novo mais tarde.", { codigo: "MFA_BLOQUEADA", ate: m.locked_until });
  }
  const step = matchStep(decrypt(m.secret_enc) || "", String(code ?? "").replace(/\s/g, ""));
  const used = step !== null && (await sql`update office.mfa set last_step = ${step}, failed_count = 0, locked_until = null, confirmed_at = coalesce(confirmed_at, now()) where user_id = ${user.id} and last_step < ${step} returning 1`).length > 0;
  if (!used) {
    const [f] = await sql`update office.mfa set failed_count = failed_count + 1,
        locked_until = case when (failed_count + 1) % 5 <> 0 then locked_until when failed_count + 1 = 5 then now() + interval '15 minutes' when failed_count + 1 = 10 then now() + interval '1 hour' else now() + interval '24 hours' end
      where user_id = ${user.id} returning failed_count, locked_until`;
    await audit({ actor: user.id, action: "mfa.codigo", result: "negado", detail: { erros_seguidos: f.failed_count, ...(f.locked_until ? { bloqueado_ate: new Date(f.locked_until).toISOString() } : {}), ...clientOf(ctx.req) } });
    throw new ApiError(403, "Código inválido ou já usado. Aguarde o próximo código do aplicativo autenticador.", { codigo: "MFA_CODIGO" });
  }
}

// Uma entrada por vez: abrir o Office numa sessão encerra a elevação de qualquer outra.
async function elevate(req: Request) {
  const sid = sessionId(req);
  await sql`delete from office.elevations where session_id <> ${sid}`;
  const [e] = await sql`insert into office.elevations (session_id, expires_at) values (${sid}, now() + ${sessionMinutes() + " minutes"}::interval)
                        on conflict (session_id) do update set expires_at = excluded.expires_at returning expires_at`;
  return e.expires_at as Date;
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
    await consumeCode(ctx, b.code);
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
    if (to === "concluida") {
      // Encadeamento: avisa, no histórico de cada tarefa que dependia desta, que ela ficou liberada.
      const freed = await tx`select dt.id, dt.code from office.task_deps x join office.tasks dt on dt.id = x.task_id
                             where x.depends_on = ${t.id} and dt.status not in ('concluida', 'cancelada')
                               and not exists (select 1 from office.task_deps y join office.tasks o on o.id = y.depends_on where y.task_id = dt.id and o.status <> 'concluida')`;
      for (const f of freed) await auditTx(tx, { actorKind: "agente", actor: "orquestracao", action: "tarefa.liberada", taskId: f.id, target: f.code, detail: { concluida: t.code } });
    }
    await auditTx(tx, {
      actor: ctx.user.id, action: approving ? "tarefa.autorizar" : rejecting ? "tarefa.rejeitar" : "tarefa.transicao", taskId: t.id, target: t.code,
      detail: { de: t.status, para: to, nivel: t.level, ...(note ? { observacao: note } : {}), ...(approving ? { segundo_fator: true } : {}) },
    });
    return u;
  });
  return json({ task });
}

export function registerOffice(register: On) {
  // Toda rota passa pelo portão antes do próprio código; não existe forma de registrar uma rota do Office sem ele.
  // "public" e "scope any" só tiram a rota das checagens genéricas do roteador (que responderiam 401 ou 403 e revelariam a rota):
  // quem decide o acesso é o portão.
  const guarded = (level: "criador" | "office") => (method: string, path: string, handler: Handler) =>
    register(method, path, async (ctx) => { await gate(ctx, level); return handler(ctx); }, { public: true, scope: "any" });
  const open = guarded("criador"), on = guarded("office");
  registerCenters(on); // Centro Financeiro, Roadmap e Centro de Segurança (2ª onda)
  // --- segundo fator ---
  open("GET", "office/status", async (ctx) => {
    const [m] = await sql`select confirmed_at from office.mfa where user_id = ${ctx.user.id}`;
    const [e] = await sql`select expires_at from office.elevations where session_id = ${sessionId(ctx.req)} and expires_at > now()`;
    return json({ mfa: !m ? "ausente" : m.confirmed_at ? "ativa" : "pendente", elevated: !!e, expires_at: e?.expires_at ?? null, session_minutes: sessionMinutes() });
  });
  open("POST", "office/mfa/setup", async (ctx) => {
    await rateLimit("office-setup:" + ctx.user.id, 5, 900);
    const b = await readJson(ctx.req);
    const [u] = await sql`select password_hash from users where id = ${ctx.user.id}`;
    if (!(await verifyPassword(String(b.password ?? ""), u.password_hash))) throw new ApiError(403, "Senha incorreta.");
    const [m] = await sql`select confirmed_at from office.mfa where user_id = ${ctx.user.id}`;
    if (m?.confirmed_at) throw new ApiError(409, "O segundo fator já está ativo.");
    const secret = newSecret();
    await sql`insert into office.mfa (user_id, secret_enc) values (${ctx.user.id}, ${encrypt(secret)}) on conflict (user_id) do update set secret_enc = excluded.secret_enc, last_step = 0, created_at = now()`;
    await audit({ actor: ctx.user.id, action: "mfa.configurar", detail: clientOf(ctx.req) });
    return json({ secret, uri: otpauthUri(secret, ctx.user.email) });
  });
  open("POST", "office/mfa/confirm", async (ctx) => {
    await consumeCode(ctx, (await readJson(ctx.req)).code, true);
    const expires_at = await elevate(ctx.req);
    await audit({ actor: ctx.user.id, action: "mfa.ativar", detail: clientOf(ctx.req) });
    return json({ ok: true, expires_at });
  });
  open("POST", "office/mfa/verify", async (ctx) => {
    await consumeCode(ctx, (await readJson(ctx.req)).code);
    const expires_at = await elevate(ctx.req);
    await audit({ actor: ctx.user.id, action: "office.entrar", detail: clientOf(ctx.req) });
    return json({ ok: true, expires_at });
  });
  open("POST", "office/lock", async (ctx) => {
    const gone = await sql`delete from office.elevations where session_id = ${sessionId(ctx.req)} returning 1`;
    if (gone.length) await audit({ actor: ctx.user.id, action: "office.bloquear" });
    return json({ ok: true });
  });

  // --- visão geral: Recepção e Mesa do CEO ---
  on("GET", "office/overview", async (ctx) => {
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
    const findings = await sql`select f.id, f.kind, f.severity, f.department_id, f.task_id, f.title, f.detail, f.first_seen_at, f.last_seen_at from office.findings f where f.status = 'aberto'
                               order by case f.severity when 'critico' then 0 when 'atencao' then 1 else 2 end, f.first_seen_at limit 100`;
    return json({ departments, totals: Object.fromEntries(totals.map((r) => [r.status, r.n])), desk: { approvals, validations, blocked, overdue, failed }, activity, headline, integrations: integrations(), findings });
  });
  on("GET", "office/departments/:id", async (ctx) => {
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
    const results = await collect(pairs as unknown as { department_id: string; tool_id: string }[], "manual");
    await evaluateFindings();
    return json({ results });
  });

  // --- orquestração: ciclos, achados e encadeamentos ---
  on("GET", "office/cycles", async (ctx) => {
    return json({ cycles: await cycleSummary(sql`c.kind = 'coleta'`), interval_hours: collectHours() });
  });
  on("GET", "office/cycles/:id", async (ctx) => {
    const [cycle] = await cycleSummary(sql`c.id = ${v.uuid(ctx.params.id)}`, 1);
    if (!cycle) throw new ApiError(404, "Ciclo não encontrado.");
    const steps = await sql`select st.id, st.department_id, d.name as department, st.tool_id, st.status, st.attempts, st.run_after, st.last_error, st.finished_at
                            from office.cycle_steps st join office.departments d on d.id = st.department_id where st.cycle_id = ${cycle.id} order by d.ord, st.tool_id`;
    return json({ cycle, steps });
  });
  // Ciclo manual: a chave é o minuto, então dois cliques seguidos não abrem dois ciclos.
  on("POST", "office/cycles", async (ctx) => {
    await rateLimit("office-cycle:" + ctx.user.id, 20, 3600);
    const { id, created } = await openCycle("manual", `manual:${Math.floor(Date.now() / 60_000)}`);
    await processSteps(20_000);
    await evaluateFindings();
    return json({ cycle: (await cycleSummary(sql`c.id = ${id}`, 1))[0], created }, created ? 201 : 200);
  });
  // Retoma etapas pendentes ou interrompidas de ciclos em andamento, sem abrir ciclo novo.
  on("POST", "office/cycles/resume", async (ctx) => {
    await rateLimit("office-cycle:" + ctx.user.id, 20, 3600);
    const processed = await processSteps(20_000);
    await evaluateFindings();
    return json({ processed });
  });
  // --- prestação de contas e Reunião de Diretoria ---
  on("GET", "office/meetings", async () => {
    const w = await reportWindow();
    return json({ meetings: await cycleSummary(sql`c.kind = 'prestacao'`, 60), settings: w.cfg, next_due: w.next_due });
  });
  on("GET", "office/meetings/:id", async (ctx) => {
    const [cycle] = await cycleSummary(sql`c.kind = 'prestacao' and c.id = ${v.uuid(ctx.params.id)}`, 1);
    if (!cycle) throw new ApiError(404, "Reunião não encontrada.");
    const [reports, notes, decisions, steps] = await Promise.all([
      sql`select r.id, r.department_id, r.status, r.content, r.generated_at from office.reports r join office.departments d on d.id = r.department_id where r.cycle_id = ${cycle.id} order by d.ord`,
      sql`select n.id, n.department_id, n.body, n.created_at from office.meeting_notes n where n.cycle_id = ${cycle.id} order by n.created_at`,
      // decisões pendentes agora (o relatório guarda as do momento da geração)
      sql`select ${taskCols()} from office.tasks t join office.departments d on d.id = t.department_id where (t.status = 'planejada' and t.level >= 2) or t.status = 'em_validacao' order by t.level desc, t.updated_at limit 100`,
      sql`select st.department_id, st.status, st.attempts, st.last_error from office.cycle_steps st where st.cycle_id = ${cycle.id} and st.status <> 'ok'`,
    ]);
    return json({ cycle, reports, notes, decisions, steps });
  });
  // Execução manual: coleta tudo agora e presta contas do período desde a última reunião (ou do último intervalo, se for a primeira).
  on("POST", "office/meetings", async (ctx) => {
    await rateLimit("office-meeting:" + ctx.user.id, 10, 3600);
    const w = await reportWindow();
    const [last] = await sql`select max(period_end) as t from office.cycles where kind = 'prestacao'`;
    const end = new Date(), start = last?.t && new Date(last.t) < end ? new Date(last.t) : new Date(end.getTime() - w.cfg.hours * 3_600_000);
    const key = `prestacao:manual:${Math.floor(end.getTime() / 60_000)}`;
    const [exists] = await sql`select 1 from office.cycles where kind = 'prestacao' and window_key = ${key}`;
    if (!exists) {
      await collect((await sql`select department_id, tool_id from office.agent_tools order by department_id, tool_id`) as unknown as { department_id: string; tool_id: string }[], "manual");
      await evaluateFindings();
    }
    const { id, created } = await openCycle("manual", key, { start, end: new Date() });
    await processSteps(25_000);
    return json({ meeting: (await cycleSummary(sql`c.id = ${id}`, 1))[0], created }, created ? 201 : 200);
  });
  on("PUT", "office/meetings/settings", async (ctx) => {
    const b = await readJson(ctx.req);
    const w = await reportWindow();
    const anchor = b.anchor === undefined ? new Date(w.cfg.anchor) : new Date(String(b.anchor));
    if (Number.isNaN(anchor.getTime())) throw new ApiError(400, "Data de início inválida.");
    const hours = b.hours === undefined ? w.cfg.hours : Math.floor(Number(b.hours));
    if (!(hours >= 6 && hours <= 720)) throw new ApiError(400, "Intervalo: de 6 a 720 horas.");
    const next = { ...w.cfg, anchor: anchor.toISOString(), hours };
    await sql.begin(async (tx) => {
      await tx`update office.settings set value = ${tx.json(next as never)}, updated_at = now() where key = 'prestacao'`;
      await auditTx(tx, { actor: ctx.user.id, action: "reuniao.configurar", detail: { inicio: next.anchor, intervalo_horas: hours, antes: { inicio: w.cfg.anchor, intervalo_horas: w.cfg.hours } } });
    });
    const after = await reportWindow();
    return json({ settings: after.cfg, next_due: after.next_due });
  });
  on("POST", "office/meetings/:id/notes", async (ctx) => {
    const b = await readJson(ctx.req);
    const [cycle] = await sql`select id from office.cycles where kind = 'prestacao' and id = ${v.uuid(ctx.params.id)}`;
    if (!cycle) throw new ApiError(404, "Reunião não encontrada.");
    const dept = b.department_id ? ((await department(b.department_id)).id as string) : null;
    const note = await sql.begin(async (tx) => {
      const [n] = await tx`insert into office.meeting_notes (cycle_id, department_id, body) values (${cycle.id}, ${dept}, ${v.req(b.body, 2000, "Texto")}) returning id, department_id, body, created_at`;
      await auditTx(tx, { actor: ctx.user.id, action: "reuniao.nota", target: dept, evidence: `ciclo ${cycle.id}` });
      return n;
    });
    return json({ note }, 201);
  });

  // --- Inteligência do LinkBase: respostas montadas com registros, sem modelo de linguagem. Só leitura: perguntar não autoriza nem executa nada. ---
  on("GET", "office/intel", async () => json(await panel()));
  on("POST", "office/intel/ask", async (ctx) => {
    await rateLimit("office-intel:" + ctx.user.id, 240, 3600);
    const b = await readJson(ctx.req);
    const text = v.str(b.text, 300, "Pergunta");
    const m = b.q ? { q: String(b.q).slice(0, 40) } : b.dept ? { dept: String(b.dept).slice(0, 40) } : text ? await match(text) : null;
    const a = m?.q ? await answer(m.q) : m?.dept ? await askAgent(m.dept) : null;
    if (!a && (b.q || b.dept)) throw new ApiError(404, "Pergunta não encontrada.");
    return json({ answer: a, matched: !!a });
  });

  on("POST", "office/findings/evaluate", async (ctx) => {
    return json(await evaluateFindings());
  });
  // Encadeamento entre departamentos: cada etapa vira uma tarefa que depende da anterior.
  on("POST", "office/chains", async (ctx) => {
    const b = await readJson(ctx.req);
    const title = v.req(b.title, 160, "Título");
    const raw = Array.isArray(b.steps) ? (b.steps as Record<string, unknown>[]) : [];
    if (raw.length < 2 || raw.length > 8) throw new ApiError(400, "Um encadeamento tem de 2 a 8 etapas.");
    const steps: { dept: string; title: string }[] = [];
    for (const st of raw) steps.push({ dept: (await department(st?.department_id)).id as string, title: v.req(st?.title, 200, "Título da etapa") });
    const level = levelOf(b.level), objective = v.str(b.objective, 1000, "Objetivo"), priority = v.oneOf(b.priority, PRIORITIES, "Prioridade") || "media";
    const tasks = await sql.begin(async (tx) => {
      const made: { id: string; code: string; department_id: string }[] = [];
      for (const [i, st] of steps.entries()) {
        const [t] = await tx`insert into office.tasks (department_id, title, objective, priority, level, created_by) values (${st.dept}, ${`${title}: ${st.title}`.slice(0, 200)}, ${objective}, ${priority}, ${level}, ${ctx.user.id}) returning id, code, department_id`;
        await auditTx(tx, { actor: ctx.user.id, action: "tarefa.criar", taskId: t.id, target: t.code, detail: { departamento: st.dept, nivel: level, prioridade: priority, encadeamento: title, etapa: i + 1 } });
        if (i > 0) {
          await tx`insert into office.task_deps (task_id, depends_on) values (${t.id}, ${made[i - 1].id})`;
          await auditTx(tx, { actor: ctx.user.id, action: "tarefa.dependencia", taskId: t.id, target: t.code, detail: { depende_de: made[i - 1].code } });
        }
        made.push(t as unknown as { id: string; code: string; department_id: string });
      }
      return made;
    });
    return json({ tasks }, 201);
  });

  // --- tarefas ---
  on("GET", "office/tasks", async (ctx) => {
    const dept = ctx.url.searchParams.get("dept");
    const status = v.oneOf<Status>(ctx.url.searchParams.get("status"), STATUSES, "status");
    const tasks = await sql`select ${taskCols()} from office.tasks t join office.departments d on d.id = t.department_id
                            where true ${dept ? sql`and t.department_id = ${dept}` : sql``} ${status ? sql`and t.status = ${status}` : sql``}
                            order by t.updated_at desc limit 300`;
    return json({ tasks });
  });
  on("POST", "office/tasks", async (ctx) => {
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
    ctx.defer(evaluateFindings);
    return json({ task });
  });
  on("POST", "office/tasks/:id/transition", async (ctx) => {
    const res = await transition(ctx);
    ctx.defer(evaluateFindings); // a mudança pode abrir ou fechar um achado
    return res;
  });
  on("POST", "office/tasks/:id/evidence", async (ctx) => {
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
    const before = Number(ctx.url.searchParams.get("before")) || null;
    const limit = Math.min(200, Math.max(1, Number(ctx.url.searchParams.get("limit")) || 50));
    const rows = await sql`select id, at, actor_kind, action, tool, target, result, evidence, detail from office.audit_log ${before ? sql`where id < ${before}` : sql``} order by id desc limit ${limit}`;
    const [{ n }] = await sql`select count(*)::int as n from office.audit_log`;
    return json({ rows, total: n });
  });
  on("GET", "office/audit/verify", async (ctx) => {
    return json(await verifyChain());
  });
}
