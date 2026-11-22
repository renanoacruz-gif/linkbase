// LinkBase Office — 2ª onda: Centro Financeiro, Roadmap de Desenvolvimento e Centro de Segurança.
// São registros feitos pelo CEO (lançamentos, itens de roadmap, atestado de segurança). Nenhum agente escreve aqui, e nada é estimado pelo sistema.
// As rotas são registradas pelo mesmo portão das demais rotas do Office (só o criador, com a sessão elevada pelo segundo fator).
import { sql } from "./db";
import { ApiError, json, readJson, v } from "./http";
import { rateLimit } from "./auth";
import { auditTx, type Q } from "./office-audit";
import { evaluateFindings, runTool } from "./office-engine";
import type { Ctx } from "./routes";

type On = (method: string, path: string, handler: (ctx: Ctx) => Promise<Response>) => unknown;

export const CATEGORIES: Record<"receita" | "despesa", string[]> = {
  receita: ["Assinaturas", "Serviços", "Outras receitas"],
  despesa: ["Hospedagem e banco", "Domínio", "Ferramentas e assinaturas", "IA e APIs", "Marketing e anúncios", "Taxas de pagamento", "Impostos", "Serviços de terceiros", "Outras despesas"],
};
const NATURES = ["real", "estimativa", "hipotese"] as const;
const RM_KINDS = ["funcionalidade", "melhoria", "bug", "divida"] as const;
const RM_STATUS = ["planejada", "em_desenvolvimento", "concluida", "existente", "descartada"] as const;
const POSTURES = ["adequada", "atencao", "critica"] as const;
const TODAY = () => sql`(now() at time zone 'America/Sao_Paulo')::date`;
const M0 = () => sql`date_trunc('month', now() at time zone 'America/Sao_Paulo')`;

const need = <T extends string>(x: unknown, allowed: readonly string[], field: string): T => {
  const r = v.oneOf<T>(x, allowed, field);
  if (!r) throw new ApiError(400, `${field} é obrigatório.`);
  return r;
};
function date(x: unknown, field: string, required = false): string | null {
  if (x === undefined || x === null || x === "") { if (required) throw new ApiError(400, `${field} é obrigatória.`); return null; }
  if (typeof x !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(x) || Number.isNaN(Date.parse(`${x}T12:00:00Z`)) || new Date(`${x}T12:00:00Z`).toISOString().slice(0, 10) !== x) throw new ApiError(400, `${field}: data inválida.`);
  return x;
}
// Aceita 1234.56, "1234,56", "1.234,56" e "R$ 1.234,56". Devolve centavos.
function cents(x: unknown): number {
  let n = NaN;
  if (typeof x === "number") n = x;
  else if (typeof x === "string") {
    const s = x.replace(/[R$\s]/g, "");
    if (/^\d{1,3}(\.\d{3})*(,\d{1,2})?$/.test(s) || /^\d+(,\d{1,2})?$/.test(s)) n = Number(s.replace(/\./g, "").replace(",", "."));
    else if (/^\d+(\.\d{1,2})?$/.test(s)) n = Number(s);
  }
  const c = Math.round(n * 100);
  if (!Number.isFinite(c) || c <= 0 || c > 100_000_000_00) throw new ApiError(400, "Valor: informe um número maior que zero, como 1234,56.");
  return c;
}
const count = (x: unknown, field: string) => {
  const n = x === undefined || x === null || x === "" ? 0 : Number(x);
  if (!Number.isInteger(n) || n < 0 || n > 9999) throw new ApiError(400, `${field}: número inteiro de 0 a 9999.`);
  return n;
};
// O atestado é executivo: não aceita endereço, caminho de rota nem identificador de falha, para não virar um mapa do que está vulnerável.
function executive(text: string, field: string) {
  if (/https?:\/\/|www\.|\/api\/|\bCVE-\d|\b\d{1,3}(\.\d{1,3}){3}\b/i.test(text)) throw new ApiError(400, `${field}: sem endereços nem identificadores técnicos. O detalhe fica no registro isolado da auditoria.`, { codigo: "DETALHE_TECNICO" });
  return text;
}

export function registerCenters(on: On) {
  // ---------------- Centro Financeiro ----------------
  on("GET", "office/finance", async (ctx) => {
    const [cur] = await sql`select to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM') as m`;
    const q = ctx.url.searchParams.get("month") || "";
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(q) ? q : (cur.m as string);
    const [entries, months, dre, cash] = await Promise.all([
      sql`select id, kind, nature, category, description, amount_cents::float8 / 100 as amount, occurred_on::text as occurred_on, recurring, evidence, created_at, voided_at, void_reason
          from office.ledger order by occurred_on desc, created_at desc limit 300`,
      // janela: cinco meses para trás, o mês corrente e seis para frente (o que estiver lançado como previsto ou hipótese)
      sql`select to_char(occurred_on, 'YYYY-MM') as month, kind, nature, sum(amount_cents)::float8 / 100 as total from office.ledger
          where voided_at is null and occurred_on >= (${M0()} - interval '5 months')::date and occurred_on < (${M0()} + interval '7 months')::date group by 1, 2, 3 order by 1`,
      sql`select kind, category, nature, sum(amount_cents)::float8 / 100 as total, count(*)::int as n from office.ledger where voided_at is null and to_char(occurred_on, 'YYYY-MM') = ${month} group by 1, 2, 3 order by kind desc, category`,
      // fluxo de caixa: só valores reais, até hoje, com o acumulado desde o primeiro lançamento
      sql`select month, receita, despesa, sum(receita - despesa) over (order by month) as acumulado from (
            select to_char(occurred_on, 'YYYY-MM') as month, coalesce(sum(amount_cents) filter (where kind = 'receita'), 0)::float8 / 100 as receita, coalesce(sum(amount_cents) filter (where kind = 'despesa'), 0)::float8 / 100 as despesa
            from office.ledger where voided_at is null and nature = 'real' and occurred_on <= ${TODAY()} group by 1) x order by month desc limit 12`,
    ]);
    return json({ month, current: cur.m, categories: CATEGORIES, entries, months, dre, cash: [...cash].reverse() });
  });
  on("POST", "office/finance", async (ctx) => {
    await rateLimit("office-finance:" + ctx.user.id, 120, 3600);
    const b = await readJson(ctx.req);
    const kind = need<"receita" | "despesa">(b.kind, ["receita", "despesa"], "Tipo");
    const nature = need<(typeof NATURES)[number]>(b.nature, NATURES, "Natureza");
    const category = need<string>(b.category, CATEGORIES[kind], "Categoria");
    const occurred_on = date(b.occurred_on, "Data", true)!;
    const evidence = v.str(b.evidence, 300, "Evidência")?.trim() || null;
    if (nature === "real" && !evidence) throw new ApiError(400, "Valor real exige evidência: nota, fatura ou comprovante.", { codigo: "EVIDENCIA_OBRIGATORIA" });
    const [d] = await sql`select ${occurred_on}::date > ${TODAY()} as futuro, ${occurred_on}::date < ${TODAY()} - interval '10 years' or ${occurred_on}::date > ${TODAY()} + interval '5 years' as fora`;
    if (d.fora) throw new ApiError(400, "Data fora do intervalo aceito.");
    if (nature === "real" && d.futuro) throw new ApiError(400, "Valor real não pode ter data futura. Use estimativa ou hipótese.", { codigo: "REAL_NO_FUTURO" });
    const amount = cents(b.amount);
    const entry = await sql.begin(async (tx: Q) => {
      const [e] = await tx`insert into office.ledger (kind, nature, category, description, amount_cents, occurred_on, recurring, evidence, created_by)
                           values (${kind}, ${nature}, ${category}, ${v.req(b.description, 200, "Descrição")}, ${amount}, ${occurred_on}, ${b.recurring === true}, ${evidence}, ${ctx.user.id})
                           returning id, kind, nature, category, description, amount_cents::float8 / 100 as amount, occurred_on::text as occurred_on, recurring, evidence, created_at`;
      await auditTx(tx, { actor: ctx.user.id, action: "financeiro.lancar", target: "financeiro", evidence: `lancamento ${e.id}`, detail: { tipo: kind, natureza: nature, categoria: category, competencia: occurred_on.slice(0, 7) } });
      return e;
    });
    await runTool("financeiro", "office.financeiro", "manual"); // os indicadores da sala acompanham o lançamento
    return json({ entry }, 201);
  });
  on("POST", "office/finance/:id/void", async (ctx) => {
    const b = await readJson(ctx.req);
    const reason = v.req(b.reason, 300, "Motivo");
    await sql.begin(async (tx: Q) => {
      const [e] = await tx`update office.ledger set voided_at = now(), void_reason = ${reason} where id = ${v.uuid(ctx.params.id)} and voided_at is null returning id`;
      if (!e) throw new ApiError(404, "Lançamento não encontrado ou já anulado.");
      await auditTx(tx, { actor: ctx.user.id, action: "financeiro.anular", target: "financeiro", evidence: `lancamento ${e.id}`, detail: { observacao: reason } });
    });
    await runTool("financeiro", "office.financeiro", "manual");
    return json({ ok: true });
  });

  // ---------------- Roadmap de Desenvolvimento ----------------
  const rmCols = () => sql`r.id, r.kind, r.title, r.description, r.status, r.target_on::text as target_on, r.task_id, t.code as task_code, t.status as task_status, r.evidence, r.created_at, r.updated_at, r.concluded_at`;
  const taskByCode = async (code: unknown) => {
    const c = v.str(code, 20, "Tarefa")?.trim().toUpperCase();
    if (!c) return null;
    const [t] = await sql`select id, code, status from office.tasks where code = ${c}`;
    if (!t) throw new ApiError(400, `Tarefa ${c} não existe.`);
    return t;
  };
  on("GET", "office/roadmap", async () => {
    const [items, releases] = await Promise.all([
      sql`select ${rmCols()} from office.roadmap r left join office.tasks t on t.id = r.task_id order by r.updated_at desc limit 500`,
      sql`select commit, built_at, first_seen_at from office.builds where coalesce(context, 'production') = 'production' order by built_at desc limit 10`,
    ]);
    return json({ items, releases });
  });
  on("POST", "office/roadmap", async (ctx) => {
    await rateLimit("office-roadmap:" + ctx.user.id, 120, 3600);
    const b = await readJson(ctx.req);
    const kind = need<(typeof RM_KINDS)[number]>(b.kind, RM_KINDS, "Tipo");
    const status = v.oneOf<(typeof RM_STATUS)[number]>(b.status, ["planejada", "em_desenvolvimento", "existente"], "Estado") || "planejada"; // nasce sem estar concluído: concluir pede evidência
    const task = await taskByCode(b.task_code);
    const item = await sql.begin(async (tx: Q) => {
      const [r] = await tx`insert into office.roadmap (kind, title, description, status, target_on, task_id) values (${kind}, ${v.req(b.title, 200, "Título")}, ${v.str(b.description, 2000, "Descrição")}, ${status}, ${date(b.target_on, "Previsão")}, ${task?.id ?? null}) returning id`;
      await auditTx(tx, { actor: ctx.user.id, action: "roadmap.criar", target: "engenharia", evidence: `roadmap ${r.id}`, detail: { tipo: kind, estado: status } });
      return r;
    });
    await runTool("engenharia", "office.roadmap", "manual");
    const [row] = await sql`select ${rmCols()} from office.roadmap r left join office.tasks t on t.id = r.task_id where r.id = ${item.id}`;
    return json({ item: row }, 201);
  });
  on("PATCH", "office/roadmap/:id", async (ctx) => {
    const b = await readJson(ctx.req);
    const [cur] = await sql`select r.*, t.code as task_code, t.status as task_status from office.roadmap r left join office.tasks t on t.id = r.task_id where r.id = ${v.uuid(ctx.params.id)}`;
    if (!cur) throw new ApiError(404, "Item não encontrado.");
    const status = v.oneOf<(typeof RM_STATUS)[number]>(b.status, RM_STATUS, "Estado") || (cur.status as (typeof RM_STATUS)[number]);
    const task = b.task_code === undefined ? { id: cur.task_id, code: cur.task_code, status: cur.task_status } : await taskByCode(b.task_code);
    let evidence = b.evidence === undefined ? (cur.evidence as string | null) : v.str(b.evidence, 300, "Evidência")?.trim() || null;
    if (status === "concluida") {
      // Concluído exige evidência (release, commit, link) ou uma tarefa vinculada já concluída, que traz as evidências dela.
      if (!evidence && task?.status === "concluida") evidence = `tarefa ${task.code} concluída`;
      if (!evidence) throw new ApiError(409, "Concluir exige evidência: informe a release, o commit ou o link, ou vincule uma tarefa concluída.", { codigo: "EVIDENCIA_OBRIGATORIA" });
    }
    await sql.begin(async (tx: Q) => {
      await tx`update office.roadmap set status = ${status}, evidence = ${evidence}, task_id = ${task?.id ?? null}, title = ${b.title === undefined ? cur.title : v.req(b.title, 200, "Título")},
                 description = ${b.description === undefined ? cur.description : v.str(b.description, 2000, "Descrição")}, target_on = ${b.target_on === undefined ? cur.target_on : date(b.target_on, "Previsão")},
                 concluded_at = ${status === "concluida" ? (cur.concluded_at ?? new Date()) : null}, updated_at = now() where id = ${cur.id}`;
      await auditTx(tx, { actor: ctx.user.id, action: "roadmap.atualizar", target: "engenharia", evidence: status === "concluida" ? evidence : `roadmap ${cur.id}`, detail: status !== cur.status ? { de: cur.status, para: status, item: cur.id } : { item: cur.id, campos: Object.keys(b).slice(0, 8) } });
    });
    await runTool("engenharia", "office.roadmap", "manual");
    const [row] = await sql`select ${rmCols()} from office.roadmap r left join office.tasks t on t.id = r.task_id where r.id = ${cur.id}`;
    return json({ item: row });
  });

  // ---------------- Centro de Segurança ----------------
  // O Office não executa auditoria nem lê o registro isolado. Mostra o que o CEO atesta e o que o próprio registro de atividades do Office contém.
  on("GET", "office/security", async () => {
    const [history, counts] = await Promise.all([
      sql`select id, posture, summary, open_critical, open_high, open_other, last_audit_on::text as last_audit_on, next_review_on::text as next_review_on, reference, created_at,
            created_at < now() - interval '30 days' or coalesce(next_review_on < ${TODAY()}, false) as expired from office.attestations order by created_at desc limit 12`,
      sql`select p.label, count(a.id) filter (where a.action = 'office.entrar')::int as entradas, count(a.id) filter (where a.action = 'mfa.codigo' and a.result = 'negado')::int as recusados,
            count(a.id) filter (where a.action = 'acesso.negado')::int as negados
          from (values ('72 horas', interval '72 hours'), ('30 dias', interval '30 days')) as p(label, span) left join office.audit_log a on a.at > now() - p.span group by p.label, p.span order by p.span`,
    ]);
    return json({ current: history[0] ?? null, history, activity: counts });
  });
  on("POST", "office/security/attestations", async (ctx) => {
    await rateLimit("office-attest:" + ctx.user.id, 20, 3600);
    const b = await readJson(ctx.req);
    const posture = need<(typeof POSTURES)[number]>(b.posture, POSTURES, "Postura");
    const summary = executive(v.req(b.summary, 280, "Resumo"), "Resumo"), reference = executive(v.req(b.reference, 200, "Referência"), "Referência");
    const crit = count(b.open_critical, "Críticos"), high = count(b.open_high, "Altos"), other = count(b.open_other, "Demais");
    const last = date(b.last_audit_on, "Data da auditoria"), next = date(b.next_review_on, "Próxima revisão");
    if (last) { const [d] = await sql`select ${last}::date > ${TODAY()} as futuro`; if (d.futuro) throw new ApiError(400, "Data da auditoria não pode ser futura."); }
    const att = await sql.begin(async (tx: Q) => {
      const [a] = await tx`insert into office.attestations (posture, summary, open_critical, open_high, open_other, last_audit_on, next_review_on, reference, created_by)
                           values (${posture}, ${summary}, ${crit}, ${high}, ${other}, ${last}, ${next}, ${reference}, ${ctx.user.id}) returning id, posture, created_at`;
      await auditTx(tx, { actor: ctx.user.id, action: "seguranca.atestar", target: "seguranca", evidence: `atestado ${a.id}`, detail: { postura: posture, criticos: crit, altos: high, demais: other } });
      return a;
    });
    await runTool("seguranca", "office.atestado", "manual");
    await evaluateFindings(); // postura crítica vira alerta na hora
    return json({ attestation: att }, 201);
  });
}
