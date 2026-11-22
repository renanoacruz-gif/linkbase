// LinkBase Office — motor de orquestração (Fases 3 e 4): coletas dos agentes, ciclos idempotentes com etapas retomáveis
// e achados do orquestrador. Nada aqui altera dados do LinkBase: as ferramentas só leem.
import { sql } from "./db";
import { auditTx, audit } from "./office-audit";
import { ensureOfficeMigrated } from "./office-migrate";
import { INTEGRATIONS, integrationById, noteBuild, toolById, type Metric } from "./office-tools";
import { applyRetention, consolidate, generateReport, reportSettings } from "./office-reports";

const MAX_ATTEMPTS = 3;
const BACKOFF_S = [60, 300]; // espera antes da 2ª e da 3ª tentativa
const LOCK_S = 45; // validade da trava de uma etapa em execução (maior que o tempo máximo da ferramenta)
const TOOL_TIMEOUT_MS = 12_000;
const STALE_HOURS = 72; // pendência parada há mais de um ciclo de prestação de contas
export const collectHours = () => Math.min(72, Math.max(1, Math.floor(Number(process.env.OFFICE_COLLECT_HOURS)) || 6));

export type CollectResult = { department_id: string; tool_id: string; status: "ok" | "erro" | "nao_conectado"; metrics: number; error?: string; needs?: string; run_id?: string };
const withTimeout = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("Tempo esgotado.")), ms))]);

// Executa uma ferramenta para um agente. Fonte não conectada não gera número nem execução: o indicador continua "Sem dados".
export async function runTool(department_id: string, tool_id: string, trigger: "manual" | "agendado"): Promise<CollectResult | null> {
  const tool = toolById(tool_id);
  const integ = tool && integrationById(tool.integration);
  if (!tool || !integ) return null;
  if (!integ.connected()) return { department_id, tool_id, status: "nao_conectado", metrics: 0, needs: integ.needs };
  const started = new Date(), t0 = performance.now();
  let metrics: Metric[] = [], error: string | null = null;
  try { metrics = await withTimeout(tool.run(), TOOL_TIMEOUT_MS); } catch (e) { error = String((e as Error).message || e).slice(0, 300); }
  const finished = new Date(), ms = Math.round(performance.now() - t0);
  const run_id = await sql.begin(async (tx) => {
    const [run] = await tx`insert into office.runs (department_id, tool_id, trigger, status, started_at, finished_at, duration_ms, error, metrics_count)
                           values (${department_id}, ${tool_id}, ${trigger}, ${error ? "erro" : "ok"}, ${started}, ${finished}, ${ms}, ${error}, ${metrics.length}) returning id`;
    for (const m of metrics)
      await tx`insert into office.metrics (run_id, department_id, tool_id, key, label, indicator, value, text_value, unit, kind, source, period_start, period_end, collected_at)
               values (${run.id}, ${department_id}, ${tool_id}, ${m.key}, ${m.label}, ${m.indicator ?? null}, ${m.value ?? null}, ${m.text ?? null}, ${m.unit ?? null}, ${m.kind || "real"}, ${tool.source}, ${m.period?.[0] ?? null}, ${m.period?.[1] ?? null}, ${finished})`;
    await auditTx(tx, { actorKind: "agente", actor: department_id, action: "coleta.executar", tool: tool_id, target: department_id, result: error ? "erro" : "ok", evidence: `coleta ${run.id}`, detail: { metricas: metrics.length, ms, origem: trigger, ...(error ? { erro: error } : {}) } });
    return run.id as string;
  });
  return { department_id, tool_id, status: error ? "erro" : "ok", metrics: metrics.length, run_id, ...(error ? { error } : {}) };
}

export async function collect(pairs: { department_id: string; tool_id: string }[], trigger: "manual" | "agendado") {
  const out: CollectResult[] = [];
  for (const p of pairs) {
    const r = await runTool(p.department_id, p.tool_id, trigger);
    if (r) out.push(r);
  }
  return out;
}

// Retrato mais recente: métricas da última coleta bem-sucedida de cada ferramenta, com o valor anterior para comparação.
export const latestMetrics = (where: ReturnType<typeof sql>) => sql`
  select m.department_id, m.tool_id, m.key, m.label, m.indicator, m.value::float8 as value, m.text_value, m.unit, m.kind, m.source, m.period_start, m.period_end, m.collected_at,
    (select p.value::float8 from office.metrics p where p.department_id = m.department_id and p.key = m.key and p.id < m.id order by p.id desc limit 1) as prev_value,
    (select p.collected_at from office.metrics p where p.department_id = m.department_id and p.key = m.key and p.id < m.id order by p.id desc limit 1) as prev_at
  from office.metrics m
  where m.run_id in (select distinct on (r.department_id, r.tool_id) r.id from office.runs r where r.status = 'ok' order by r.department_id, r.tool_id, r.finished_at desc) and ${where}
  order by m.id`;
export const HEADLINE = ["contas", "contas_ativas_3d", "lista_espera", "versao", "banco_bytes", "fila_pendentes", "deploys_mes", "cron_min"];
export const integrations = () => INTEGRATIONS.map((i) => ({ id: i.id, name: i.name, connected: i.connected(), needs: i.needs }));

// ---------------- Ciclos ----------------

// Abre o ciclo da janela, ou devolve o que já existe: dois disparos na mesma janela não criam dois ciclos.
// Coleta: uma etapa por agente e ferramenta. Prestação de contas: uma etapa por departamento (o relatório dele), com o período coberto.
export async function openCycle(trigger: "manual" | "agendado", key: string, report?: { start: Date; end: Date }) {
  const kind = report ? "prestacao" : "coleta";
  return sql.begin(async (tx) => {
    const [c] = await tx`insert into office.cycles (kind, window_key, trigger, period_start, period_end) values (${kind}, ${key}, ${trigger}, ${report?.start ?? null}, ${report?.end ?? null})
                         on conflict (kind, window_key) do nothing returning id`;
    if (!c) {
      const [e] = await tx`select id from office.cycles where kind = ${kind} and window_key = ${key}`;
      return { id: e.id as string, created: false };
    }
    if (report) await tx`insert into office.cycle_steps (cycle_id, department_id, tool_id) select ${c.id}, id, 'relatorio' from office.departments`;
    else await tx`insert into office.cycle_steps (cycle_id, department_id, tool_id) select ${c.id}, department_id, tool_id from office.agent_tools`;
    await auditTx(tx, { actorKind: "agente", actor: "orquestracao", action: report ? "reuniao.abrir" : "ciclo.abrir", target: key, evidence: `ciclo ${c.id}`, detail: { origem: trigger, ...(report ? { de: report.start.toISOString(), ate: report.end.toISOString() } : {}) } });
    return { id: c.id as string, created: true };
  });
}

// Processa etapas pendentes dentro do orçamento de tempo. Etapa cuja trava venceu (execução interrompida) é retomada.
export async function processSteps(budgetMs: number) {
  const deadline = Date.now() + budgetMs;
  let done = 0;
  while (Date.now() < deadline) {
    const [s] = await sql`
      update office.cycle_steps set status = 'executando', attempts = attempts + 1, locked_until = now() + ${LOCK_S + " seconds"}::interval
      where id = (select st.id from office.cycle_steps st join office.cycles c on c.id = st.cycle_id
                  where c.status = 'em_andamento' and ((st.status = 'pendente' and st.run_after <= now()) or (st.status = 'executando' and st.locked_until < now()))
                  order by st.run_after limit 1 for update of st skip locked)
      returning id, cycle_id, department_id, tool_id, attempts`;
    if (!s) break;
    done++;
    const end = (status: string, extra: { error?: string | null; run_id?: string | null; retryIn?: number } = {}) => sql`
      update office.cycle_steps set status = ${status}, locked_until = null, last_error = ${extra.error ?? null}, run_id = coalesce(${extra.run_id ?? null}, run_id),
        run_after = now() + ${(extra.retryIn ?? 0) + " seconds"}::interval, finished_at = ${status === "pendente" ? null : new Date()} where id = ${s.id}`;
    const cyc = (await sql`select trigger, kind from office.cycles where id = ${s.cycle_id}`)[0];
    if (cyc.kind === "prestacao") {
      // Etapa de relatório: mesmas regras de tentativa e espera das coletas.
      if (s.attempts > MAX_ATTEMPTS) { await end("erro", { error: "Geração interrompida repetidas vezes." }); continue; }
      try { await generateReport(s.cycle_id, s.department_id); await end("ok"); } catch (e) {
        const error = String((e as Error).message || e).slice(0, 300);
        if (s.attempts < MAX_ATTEMPTS) await end("pendente", { error, retryIn: BACKOFF_S[s.attempts - 1] ?? 300 }); else await end("erro", { error });
      }
      continue;
    }
    // A permissão é conferida na hora de executar: se saiu da lista do agente depois de aberto o ciclo, a etapa é barrada.
    const [perm] = await sql`select 1 from office.agent_tools where department_id = ${s.department_id} and tool_id = ${s.tool_id}`;
    if (!perm) {
      await audit({ actorKind: "agente", actor: s.department_id, action: "coleta.executar", tool: s.tool_id, target: s.department_id, result: "negado", evidence: `ciclo ${s.cycle_id}`, detail: { motivo: "ferramenta não permitida para este agente" } });
      await end("negado", { error: "Ferramenta não permitida para este agente." });
      continue;
    }
    if (s.attempts > MAX_ATTEMPTS) { await end("erro", { error: "Execução interrompida repetidas vezes." }); continue; }
    const trig = cyc.trigger as "manual" | "agendado";
    const r = await runTool(s.department_id, s.tool_id, trig);
    if (!r || r.status === "nao_conectado") await end("nao_conectado", { error: r?.needs ?? "Ferramenta desconhecida." });
    else if (r.status === "ok") await end("ok", { run_id: r.run_id });
    else if (s.attempts < MAX_ATTEMPTS) await end("pendente", { error: r.error, run_id: r.run_id, retryIn: BACKOFF_S[s.attempts - 1] ?? 300 }); // nova tentativa depois da espera
    else await end("erro", { error: r.error, run_id: r.run_id });
  }
  // Fecha os ciclos sem etapa pendente: completo, ou parcial quando houve erro ou etapa barrada.
  const closed = await sql`
    update office.cycles c set finished_at = now(),
      status = case when exists (select 1 from office.cycle_steps st where st.cycle_id = c.id and st.status in ('erro', 'negado')) then 'parcial' else 'completo' end
    where c.status = 'em_andamento' and not exists (select 1 from office.cycle_steps st where st.cycle_id = c.id and st.status in ('pendente', 'executando'))
    returning c.id, c.window_key, c.status, c.kind`;
  for (const c of closed) {
    if (c.kind === "prestacao") {
      const [f] = await sql`select count(*)::int as n from office.cycle_steps where cycle_id = ${c.id} and status = 'erro'`;
      await consolidate(c.id, f.n);
      continue;
    }
    const [n] = await sql`select count(*) filter (where status = 'ok')::int as ok, count(*) filter (where status = 'erro')::int as erro, count(*) filter (where status = 'negado')::int as negado, count(*) filter (where status = 'nao_conectado')::int as sem_fonte from office.cycle_steps where cycle_id = ${c.id}`;
    await audit({ actorKind: "agente", actor: "orquestracao", action: "ciclo.concluir", target: c.window_key, result: c.status === "completo" ? "ok" : "erro", evidence: `ciclo ${c.id}`, detail: { estado: c.status, ...n } });
  }
  return done;
}

export const cycleSummary = (where: ReturnType<typeof sql>, limit = 20) => sql`
  select c.id, c.kind, c.window_key, c.trigger, c.status, c.started_at, c.finished_at, c.period_start, c.period_end, c.summary,
    count(st.id) filter (where st.status = 'ok')::int as ok, count(st.id) filter (where st.status = 'erro')::int as erro, count(st.id) filter (where st.status = 'negado')::int as negado,
    count(st.id) filter (where st.status = 'nao_conectado')::int as sem_fonte, count(st.id) filter (where st.status in ('pendente', 'executando'))::int as pendentes
  from office.cycles c left join office.cycle_steps st on st.cycle_id = c.id where ${where} group by c.id order by c.started_at desc limit ${limit}`;

// ---------------- Achados do orquestrador ----------------

type Finding = { fingerprint: string; kind: string; severity: "info" | "atencao" | "critico"; department_id?: string | null; task_id?: string | null; title: string; detail: string };
const day = (d: Date | string) => new Date(d).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Sao_Paulo" });

async function currentFindings(): Promise<Finding[]> {
  const out: Finding[] = [];
  const stale = sql`now() - ${STALE_HOURS + " hours"}::interval`;
  const tasks = await sql`select id, code, department_id, status, level, priority, due_at, updated_at, due_at < now() as late, updated_at < ${stale} as parada from office.tasks
                          where status not in ('concluida', 'cancelada') and (due_at < now() or (updated_at < ${stale} and (status in ('bloqueada', 'em_validacao') or (status = 'planejada' and level >= 2))))`;
  for (const t of tasks) {
    const base = { department_id: t.department_id, task_id: t.id };
    if (t.late) out.push({ ...base, fingerprint: `tarefa.atrasada:${t.id}`, kind: "tarefa.atrasada", severity: t.priority === "critica" ? "critico" : "atencao", title: `${t.code} está atrasada`, detail: `Prazo: ${day(t.due_at)}.` });
    if (t.parada && t.status === "bloqueada") out.push({ ...base, fingerprint: `tarefa.parada:${t.id}`, kind: "tarefa.parada", severity: "atencao", title: `${t.code} está bloqueada há mais de ${STALE_HOURS} h`, detail: `Bloqueada desde ${day(t.updated_at)}.` });
    if (t.parada && t.status !== "bloqueada") out.push({ ...base, fingerprint: `decisao.pendente:${t.id}`, kind: "decisao.pendente", severity: t.level === 3 ? "critico" : "atencao", title: `${t.code} espera sua decisão há mais de ${STALE_HOURS} h`, detail: t.status === "em_validacao" ? `Em validação desde ${day(t.updated_at)}.` : `Aguardando autorização desde ${day(t.updated_at)}.` });
  }
  // Etapas que esgotaram as tentativas ou foram barradas, olhando o ciclo mais recente de cada agente e ferramenta.
  const steps = await sql`select distinct on (st.department_id, st.tool_id) st.department_id, st.tool_id, st.status, st.last_error from office.cycle_steps st join office.cycles c on c.id = st.cycle_id order by st.department_id, st.tool_id, c.started_at desc`;
  for (const s of steps) {
    if (s.status === "erro" && s.tool_id === "relatorio") out.push({ fingerprint: `relatorio.falha:${s.department_id}`, kind: "relatorio.falha", severity: "atencao", department_id: s.department_id, title: `O relatório de ${s.department_id} não foi gerado depois de ${MAX_ATTEMPTS} tentativas`, detail: String(s.last_error || "Sem detalhe.") });
    else if (s.status === "erro") out.push({ fingerprint: `coleta.falha:${s.department_id}:${s.tool_id}`, kind: "coleta.falha", severity: "atencao", department_id: s.department_id, title: `A coleta ${s.tool_id} falhou ${MAX_ATTEMPTS} vezes`, detail: String(s.last_error || "Sem detalhe.") });
    if (s.status === "negado") out.push({ fingerprint: `coleta.negada:${s.department_id}:${s.tool_id}`, kind: "coleta.negada", severity: "critico", department_id: s.department_id, title: `Etapa barrada: ${s.tool_id} não é permitida para este agente`, detail: "A lista de ferramentas do agente mudou depois de aberto o ciclo." });
  }
  const [h] = await sql`select last_at, last_at < now() - ${collectHours() * 2 + 1 + " hours"}::interval as parado from office.heartbeats where name = 'cron'`;
  if (h?.parado) out.push({ fingerprint: "agendador.parado", kind: "agendador.parado", severity: "critico", department_id: "operacoes", title: "O agendador não executa há mais de dois intervalos", detail: `Última execução: ${day(h.last_at)}.` });
  const [acc] = await sql`select count(*)::int as n, max(at) as ultima from office.audit_log where action = 'acesso.negado' and at > now() - ${STALE_HOURS + " hours"}::interval`;
  if (acc.n > 0) out.push({ fingerprint: "acesso.negado", kind: "acesso.negado", severity: "critico", department_id: "seguranca", title: `Outra conta tentou abrir o Office (${acc.n} ${acc.n === 1 ? "registro" : "registros"} em ${STALE_HOURS} h)`, detail: `Última tentativa: ${day(acc.ultima)}. Veja o Arquivo Corporativo.` });
  // Segurança: só o que o CEO atestou. Postura crítica e atestado vencido (30 dias ou data de revisão passada) viram alerta, sem detalhe técnico.
  const [att] = await sql`select posture, created_at, created_at < now() - interval '30 days' as velho, next_review_on < (now() at time zone 'America/Sao_Paulo')::date as revisar from office.attestations order by created_at desc limit 1`;
  if (att?.posture === "critica") out.push({ fingerprint: "seguranca.postura", kind: "seguranca.postura", severity: "critico", department_id: "seguranca", title: "Postura de segurança atestada como crítica", detail: `Atestado de ${day(att.created_at)}. Veja o Centro de Segurança.` });
  if (att && (att.velho || att.revisar)) out.push({ fingerprint: "seguranca.atestado", kind: "seguranca.atestado", severity: "atencao", department_id: "seguranca", title: "O atestado de segurança está vencido", detail: `Último atestado: ${day(att.created_at)}.` });
  // Consistência entre métricas do retrato mais recente.
  const m = Object.fromEntries((await latestMetrics(sql`m.key in ${sql(["contas", "contas_ativas_3d", "contas_cobradas", "fila_erros", "fila_espera_min", "versao", "gh_ultimo_commit"])}`)).map((x) => [x.key, x]));
  const num = (k: string) => (m[k]?.value ?? null) as number | null;
  if (num("contas") !== null && num("contas_ativas_3d") !== null && num("contas_ativas_3d")! > num("contas")!) out.push({ fingerprint: "inconsistencia.contas_ativas", kind: "inconsistencia", severity: "atencao", department_id: "dados", title: "Contas ativas maior que o total de contas", detail: `Ativas em 3 dias: ${num("contas_ativas_3d")}. Total: ${num("contas")}.` });
  if (num("contas") !== null && num("contas_cobradas") !== null && num("contas_cobradas")! > num("contas")!) out.push({ fingerprint: "inconsistencia.contas_cobradas", kind: "inconsistencia", severity: "atencao", department_id: "dados", title: "Contas cobradas maior que o total de contas", detail: `Cobradas: ${num("contas_cobradas")}. Total: ${num("contas")}.` });
  if ((num("fila_erros") ?? 0) > 0) out.push({ fingerprint: "fila.erros", kind: "fila", severity: "atencao", department_id: "operacoes", title: `${num("fila_erros")} ${num("fila_erros") === 1 ? "item com erro" : "itens com erro"} na fila de processamento`, detail: "Itens que esgotaram as tentativas de análise ou verificação." });
  if ((num("fila_espera_min") ?? 0) > 60) out.push({ fingerprint: "fila.espera", kind: "fila", severity: "atencao", department_id: "operacoes", title: "Fila de processamento parada há mais de uma hora", detail: `Item mais antigo espera há ${num("fila_espera_min")} minutos.` });
  const build = m.versao?.text_value as string | undefined, head = m.gh_ultimo_commit?.text_value as string | undefined;
  if (build && head && !build.startsWith(head)) out.push({ fingerprint: "producao.atras", kind: "producao.atras", severity: "info", department_id: "engenharia", title: "A produção não está no último commit do ramo principal", detail: `Em execução: ${build.slice(0, 7)}. Ramo principal: ${head}.` });
  return out;
}

// Compara o que existe agora com os achados abertos: abre os novos, atualiza os que continuam e fecha os que deixaram de existir.
export async function evaluateFindings() {
  const list = await currentFindings();
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(727276)`;
    const open = await tx`select id, fingerprint, task_id from office.findings where status = 'aberto'`;
    const known = new Set(open.map((o) => o.fingerprint as string)), now = new Set(list.map((f) => f.fingerprint));
    let opened = 0, resolved = 0;
    for (const f of list) {
      if (known.has(f.fingerprint)) { await tx`update office.findings set last_seen_at = now(), severity = ${f.severity}, title = ${f.title}, detail = ${f.detail} where fingerprint = ${f.fingerprint} and status = 'aberto'`; continue; }
      await tx`insert into office.findings (fingerprint, kind, severity, department_id, task_id, title, detail) values (${f.fingerprint}, ${f.kind}, ${f.severity}, ${f.department_id ?? null}, ${f.task_id ?? null}, ${f.title}, ${f.detail})`;
      await auditTx(tx, { actorKind: "agente", actor: "orquestracao", action: "achado.abrir", taskId: f.task_id ?? null, target: f.fingerprint.slice(0, 120), result: "ok", detail: { gravidade: f.severity, titulo: f.title } });
      opened++;
    }
    for (const o of open) {
      if (now.has(o.fingerprint)) continue;
      await tx`update office.findings set status = 'resolvido', resolved_at = now() where id = ${o.id}`;
      await auditTx(tx, { actorKind: "agente", actor: "orquestracao", action: "achado.resolver", taskId: o.task_id ?? null, target: String(o.fingerprint).slice(0, 120), result: "ok" });
      resolved++;
    }
    return { open: list.length, opened, resolved };
  });
}

// Período que a próxima prestação de contas agendada cobre, ou null se ainda não fechou um intervalo desde o início configurado.
export async function reportWindow() {
  const cfg = await reportSettings();
  const anchor = new Date(cfg.anchor).getTime(), span = cfg.hours * 3_600_000;
  const n = Math.floor((Date.now() - anchor) / span);
  return { cfg, n, next_due: new Date(anchor + (Math.max(n, 0) + 1) * span), due: n >= 1 ? { key: `prestacao:${cfg.anchor}:${n}`, start: new Date(anchor + (n - 1) * span), end: new Date(anchor + n * span) } : null };
}

// Chamado por /api/cron: batimento, ciclo de coleta da janela, cobrança de pendências e, quando fecha o intervalo, a prestação de contas.
// Quem chama trata a falha: o agendador nunca para por causa do Office. Gerar relatório não autoriza nem executa nenhuma ação.
export async function officeCron(budgetMs = 8000) {
  await ensureOfficeMigrated();
  await sql`insert into office.heartbeats (name, last_at) values ('cron', now()) on conflict (name) do update set last_at = now(), beats = office.heartbeats.beats + 1`;
  await noteBuild();
  await openCycle("agendado", `agendado:${Math.floor(Date.now() / (collectHours() * 3_600_000))}`);
  await processSteps(budgetMs);
  await evaluateFindings();
  const { due } = await reportWindow();
  if (due) {
    await openCycle("agendado", due.key, { start: due.start, end: due.end });
    await processSteps(budgetMs);
  }
  await applyRetention().catch((e) => console.error("[office] retenção", e));
}
