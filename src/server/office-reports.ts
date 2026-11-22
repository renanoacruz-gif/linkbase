// LinkBase Office — prestação de contas (Fase 5): relatório por departamento no formato padrão, montado só com registros existentes.
// Nada é redigido por modelo de linguagem e nada é estimado: seção sem registro aparece vazia e o relatório sai como parcial ou sem dados.
import { sql } from "./db";
import { auditTx, type Q } from "./office-audit";
import { integrationById, toolById } from "./office-tools";

const HOURS_DEFAULT = 72;
export type ReportSettings = { anchor: string; hours: number; reports_months: number; metrics_months: number };

// Na primeira leitura grava o início do ciclo como "agora": o primeiro relatório sai um intervalo depois.
export async function reportSettings(): Promise<ReportSettings> {
  const [row] = await sql`insert into office.settings (key, value) values ('prestacao', ${sql.json({ anchor: new Date().toISOString(), hours: HOURS_DEFAULT, reports_months: 24, metrics_months: 12 })})
                          on conflict (key) do update set key = excluded.key returning value`;
  const v = row.value as Partial<ReportSettings>;
  return { anchor: v.anchor || new Date().toISOString(), hours: Math.min(720, Math.max(6, Number(v.hours) || HOURS_DEFAULT)), reports_months: Math.max(1, Number(v.reports_months) || 24), metrics_months: Math.max(1, Number(v.metrics_months) || 12) };
}

type Row = Record<string, unknown>;
const pct = (now: number | null, prev: number | null) => (now === null || prev === null || prev === 0 || now === prev ? null : Math.round(((now - prev) / Math.abs(prev)) * 100));

// Indicadores da sala de Segurança tirados do próprio registro de atividades (sem tocar no registro isolado da auditoria).
async function securityIndicators(start: Date, end: Date) {
  const [r] = await sql`select count(*) filter (where action = 'office.entrar')::int as entradas, count(*) filter (where action = 'mfa.codigo' and result = 'negado')::int as recusados,
                          count(*) filter (where action = 'acesso.negado')::int as negados from office.audit_log where at >= ${start} and at < ${end}`;
  const base = { unit: null, kind: "real", source: "Registro de atividades do Office", collected_at: end.toISOString(), prev_value: null, prev_at: null, change_pct: null, text: null, in_period: true };
  return [
    { ...base, indicator: "Entradas no Office", key: "sec_entradas", label: "Entradas no período", value: r.entradas },
    { ...base, indicator: "Códigos do segundo fator recusados", key: "sec_recusados", label: "Códigos recusados no período", value: r.recusados },
    { ...base, indicator: "Tentativas de acesso de outras contas", key: "sec_negados", label: "Tentativas registradas no período", value: r.negados },
  ];
}

export async function buildReport(deptId: string, start: Date, end: Date) {
  const [dept] = await sql`select id, name, agent_name, agent_role, indicators from office.departments where id = ${deptId}`;
  const asOf = (limit: Date) => sql`select distinct on (m.key) m.key, m.label, m.indicator, m.value::float8 as value, m.text_value, m.unit, m.kind, m.source, m.collected_at, m.tool_id
                                    from office.metrics m join office.runs r on r.id = m.run_id where m.department_id = ${deptId} and r.status = 'ok' and m.collected_at <= ${limit} order by m.key, m.id desc`;
  const [now, before, perms, runs, events, tasks, findings, everActive] = await Promise.all([
    asOf(end), asOf(start),
    sql`select tool_id from office.agent_tools where department_id = ${deptId} order by tool_id`,
    sql`select tool_id, count(*) filter (where status = 'ok')::int as ok, count(*) filter (where status = 'erro')::int as erro, (array_agg(id order by finished_at desc))[1] as last_id, (array_agg(status order by finished_at desc))[1] as last_status
        from office.runs where department_id = ${deptId} and finished_at >= ${start} and finished_at < ${end} group by tool_id`,
    sql`select a.id, a.at, a.actor_kind, a.action, a.target, a.result, a.evidence, a.detail, t.code from office.audit_log a join office.tasks t on t.id = a.task_id
        where t.department_id = ${deptId} and a.at >= ${start} and a.at < ${end} order by a.id limit 200`,
    sql`select t.id, t.code, t.title, t.objective, t.status, t.priority, t.level, t.due_at, t.next_action, t.updated_at, t.due_at < ${end} as overdue,
          (select array_agg(e.ref order by e.created_at) from office.task_evidence e where e.task_id = t.id and e.kind in ('link', 'registro')) as evidence,
          (select a.detail->>'observacao' from office.audit_log a where a.task_id = t.id and a.detail->>'para' = t.status order by a.id desc limit 1) as reason,
          (select max(a.at) from office.audit_log a where a.task_id = t.id and a.detail->>'para' = 'concluida') as concluded_at
        from office.tasks t where t.department_id = ${deptId} order by t.code`,
    sql`select severity, title, detail, first_seen_at, status, resolved_at from office.findings where department_id = ${deptId} and (status = 'aberto' or resolved_at >= ${start}) order by first_seen_at`,
    sql`select exists (select 1 from office.tasks where department_id = ${deptId}) as t`,
  ]);

  const prev = new Map(before.map((m) => [m.key as string, m]));
  let indicators: Row[] = now.map((m) => {
    const p = prev.get(m.key as string);
    return { indicator: m.indicator, key: m.key, label: m.label, value: m.value, text: m.text_value, unit: m.unit, kind: m.kind, source: m.source, collected_at: m.collected_at,
      prev_value: p?.value ?? null, prev_at: p?.collected_at ?? null, change_pct: pct(m.value as number | null, (p?.value ?? null) as number | null), in_period: new Date(m.collected_at) >= start };
  });
  if (deptId === "seguranca") indicators = [...indicators, ...(await securityIndicators(start, end))];
  const declared = dept.indicators as string[];
  const missing = declared.filter((d) => !indicators.some((i) => i.indicator === d));

  const tools = perms.flatMap((p) => {
    const t = toolById(p.tool_id), i = t && integrationById(t.integration), r = runs.find((x) => x.tool_id === p.tool_id);
    return t && i ? [{ tool: t.id, name: t.name, source: t.source, connected: i.connected(), needs: i.connected() ? null : i.needs, runs_ok: r?.ok ?? 0, runs_erro: r?.erro ?? 0, last_status: r?.last_status ?? null, last_run: r?.last_id ?? null }] : [];
  });

  const open = tasks.filter((t) => !["concluida", "cancelada"].includes(t.status as string));
  const deliveries = tasks.filter((t) => t.status === "concluida" && t.concluded_at && new Date(t.concluded_at as string) >= start && new Date(t.concluded_at as string) < end)
    .map((t) => ({ code: t.code, title: t.title, concluded_at: t.concluded_at, evidence: t.evidence || [], due_at: t.due_at }));
  const pending = open.filter((t) => t.status !== "backlog").map((t) => ({ code: t.code, title: t.title, status: t.status, priority: t.priority, due_at: t.due_at, overdue: !!t.overdue, reason: ["bloqueada", "falha"].includes(t.status as string) ? t.reason : null }));
  const horizon = new Date(end.getTime() + 72 * 3_600_000);
  const rank: Record<string, number> = { critica: 0, alta: 1, media: 2, baixa: 3 };
  const plan = open.filter((t) => ["planejada", "autorizada", "em_execucao", "em_validacao"].includes(t.status as string) || (t.due_at && new Date(t.due_at as string) < horizon))
    .sort((a, b) => rank[a.priority as string] - rank[b.priority as string])
    .map((t) => ({ code: t.code, priority: t.priority, action: t.next_action || t.title, owner: dept.agent_name, due_at: t.due_at, status: t.status }));
  const decisions = open.filter((t) => (t.status === "planejada" && (t.level as number) >= 2) || t.status === "em_validacao")
    .map((t) => ({ code: t.code, task_id: t.id, title: t.title, level: t.level, kind: t.status === "em_validacao" ? "validacao" : "autorizacao", why: t.objective, waiting_since: t.updated_at }));
  const opportunities = open.filter((t) => t.status === "backlog").map((t) => ({ code: t.code, title: t.title, objective: t.objective }));
  const risks = findings.filter((f) => f.status === "aberto").map((f) => ({ severity: f.severity, title: f.title, detail: f.detail, since: f.first_seen_at }));

  const dated = deliveries.filter((d) => d.due_at);
  const scorecard = deliveries.length || findings.length
    ? { delivered: deliveries.length, on_time: dated.filter((d) => new Date(d.concluded_at as string) <= new Date(d.due_at as string)).length, late: dated.filter((d) => new Date(d.concluded_at as string) > new Date(d.due_at as string)).length,
        findings_opened: findings.filter((f) => new Date(f.first_seen_at) >= start).length, findings_resolved: findings.filter((f) => f.status === "resolvido").length }
    : null; // sem entrega e sem achado no período: sem dados para avaliação

  const operations = events.map((e) => ({ id: Number(e.id), at: e.at, who: e.actor_kind === "ceo" ? "CEO" : e.actor_kind === "agente" ? "Orquestrador" : "Sistema", action: e.action, target: e.code, result: e.result, evidence: e.evidence, detail: e.detail }));
  const stale = indicators.filter((i) => !i.in_period).length;
  const failing = tools.filter((t) => t.connected && (t.last_status === "erro" || (t.runs_ok === 0 && t.runs_erro > 0))).length;
  const silent = tools.filter((t) => t.connected && t.runs_ok + t.runs_erro === 0).length;
  const hasAny = tools.length > 0 || everActive[0].t || indicators.length > 0;
  const status = !hasAny ? "sem_dados" : tools.length > 0 && tools.every((t) => t.connected) && !failing && !silent && !missing.length && !stale ? "completo" : "parcial";
  const quality = { indicators_total: declared.length, indicators_with_data: declared.length - missing.length, stale, tools_total: tools.length, tools_connected: tools.filter((t) => t.connected).length, tools_failing: failing, tools_silent: silent };

  const n = (x: number, one: string, many: string) => `${x} ${x === 1 ? one : many}`;
  const coletas = tools.reduce((a, t) => a + t.runs_ok, 0);
  const summary = status === "sem_dados"
    ? "Departamento não forneceu dados: não tem ferramenta de coleta, tarefa nem atividade registrada."
    : [`${n(coletas, "coleta concluída", "coletas concluídas")}`, n(deliveries.length, "entrega", "entregas"), `${n(pending.length, "pendência", "pendências")}${pending.some((p) => p.overdue) ? ` (${pending.filter((p) => p.overdue).length} em atraso)` : ""}`,
        n(decisions.length, "decisão aguardando o CEO", "decisões aguardando o CEO"), n(risks.length, "risco aberto", "riscos abertos"), `${quality.indicators_with_data} de ${quality.indicators_total} indicadores com dados`].join(". ") + ".";

  return {
    status,
    content: {
      department: { id: dept.id, name: dept.name, agent_name: dept.agent_name, agent_role: dept.agent_role },
      period: { start: start.toISOString(), end: end.toISOString() }, quality, summary,
      operations, collections: tools.filter((t) => t.runs_ok + t.runs_erro > 0).map((t) => ({ tool: t.tool, name: t.name, ok: t.runs_ok, erro: t.runs_erro, evidence: t.last_run ? `coleta ${t.last_run}` : null })),
      indicators, missing_indicators: missing, deliveries, pending, risks, opportunities, plan, decisions, scorecard,
      sources: tools, audit: operations.length ? { first: operations[0].id, last: operations[operations.length - 1].id, count: operations.length } : null,
    },
  };
}

// Gera e grava o relatório de um departamento para o ciclo. Chamar duas vezes não gera dois: o primeiro vale.
export async function generateReport(cycleId: string, deptId: string) {
  const [c] = await sql`select period_start, period_end from office.cycles where id = ${cycleId}`;
  const { status, content } = await buildReport(deptId, new Date(c.period_start), new Date(c.period_end));
  return sql.begin(async (tx: Q) => {
    const [r] = await tx`insert into office.reports (cycle_id, department_id, status, content) values (${cycleId}, ${deptId}, ${status}, ${tx.json(content as never)}) on conflict (cycle_id, department_id) do nothing returning id`;
    if (r) await auditTx(tx, { actorKind: "agente", actor: deptId, action: "relatorio.gerar", target: deptId, result: "ok", evidence: `relatorio ${r.id}`, detail: { estado: status, ciclo: cycleId } });
    return status;
  });
}

// Fecha a prestação de contas: completa só se os doze relatórios saíram completos; registra quem não forneceu dados.
export async function consolidate(cycleId: string, stepsFailed: number) {
  const reps = await sql`select r.status, d.name from office.reports r join office.departments d on d.id = r.department_id where r.cycle_id = ${cycleId} order by d.ord`;
  const missing = await sql`select d.name from office.departments d where not exists (select 1 from office.reports r where r.cycle_id = ${cycleId} and r.department_id = d.id) order by d.ord`;
  const of = (s: string) => reps.filter((r) => r.status === s).map((r) => r.name as string);
  const summary = { completos: of("completo"), parciais: of("parcial"), sem_dados: of("sem_dados"), nao_gerados: missing.map((m) => m.name as string) };
  const status = !stepsFailed && !missing.length && summary.completos.length === reps.length ? "completo" : "parcial";
  await sql.begin(async (tx: Q) => {
    await tx`update office.cycles set status = ${status}, summary = ${tx.json(summary as never)} where id = ${cycleId}`;
    await auditTx(tx, { actorKind: "agente", actor: "orquestracao", action: "reuniao.consolidar", target: cycleId, result: status === "completo" ? "ok" : "erro", evidence: `ciclo ${cycleId}`,
      detail: { estado: status, completos: summary.completos.length, parciais: summary.parciais.length, sem_dados: summary.sem_dados.length, nao_gerados: summary.nao_gerados.length } });
  });
  return status;
}

// Retenção: apaga retratos de métricas e coletas além do prazo, e relatórios além do prazo deles. A trilha de auditoria não é apagada.
export async function applyRetention() {
  const s = await reportSettings();
  const mCut = sql`now() - ${s.metrics_months + " months"}::interval`, rCut = sql`now() - ${s.reports_months + " months"}::interval`;
  await sql`delete from office.metrics where collected_at < ${mCut}`;
  await sql`delete from office.cycle_steps st using office.cycles c where c.id = st.cycle_id and c.kind = 'coleta' and c.started_at < ${mCut}`;
  await sql`delete from office.cycles c where c.kind = 'coleta' and c.started_at < ${mCut} and not exists (select 1 from office.cycle_steps st where st.cycle_id = c.id)`;
  await sql`delete from office.runs r where r.finished_at < ${mCut} and not exists (select 1 from office.metrics m where m.run_id = r.id) and not exists (select 1 from office.cycle_steps st where st.run_id = r.id)`;
  await sql`delete from office.meeting_notes n using office.cycles c where c.id = n.cycle_id and c.kind = 'prestacao' and c.period_end < ${rCut}`;
  await sql`delete from office.reports r using office.cycles c where c.id = r.cycle_id and c.period_end < ${rCut}`;
  await sql`delete from office.cycle_steps st using office.cycles c where c.id = st.cycle_id and c.kind = 'prestacao' and c.period_end < ${rCut}`;
  await sql`delete from office.cycles c where c.kind = 'prestacao' and c.period_end < ${rCut} and not exists (select 1 from office.cycle_steps st where st.cycle_id = c.id) and not exists (select 1 from office.reports r where r.cycle_id = c.id)`;
}
