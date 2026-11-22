// LinkBase Office — Inteligência executiva (Fase 6): respostas montadas só com registros do Office (métricas coletadas, tarefas,
// achados, registro de atividades e relatórios). Não usa modelo de linguagem: a pergunta digitada é casada por palavras-chave com
// uma das perguntas conhecidas ou com um agente. O que não tem fonte aparece em "indisponível", nunca como número.
import { sql } from "./db";
import { integrationById, toolById } from "./office-tools";
import { latestMetrics } from "./office-engine";

export type Fact = { label: string; value?: number | null; text?: string | null; note?: string | null; unit?: string | null; source: string; at?: string | null; at_label?: string; kind?: string; task_id?: string | null; tone?: "bad" | "warn" | "good" };
export type Answer = {
  id: string; question: string; status: "respondida" | "parcial" | "sem_dados"; summary: string; facts: Fact[];
  lists: { title: string; items: string[] }[]; unavailable: { what: string; why: string; kind: "nao_conectado" | "sem_coleta" | "sem_fonte" }[]; links: { label: string; href: string }[]; as_of: string;
};
type Row = Record<string, unknown>;

const HOURS = 72;
const SRC_TASKS = "Tarefas do Office", SRC_LOG = "Registro de atividades do Office", SRC_FIND = "Achados do orquestrador";
const NO_RUN = "Sem coleta registrada. Rode um ciclo no Centro de Operações.";
// Rótulo usado quando a métrica ainda não foi coletada.
const LABEL: Record<string, string> = {
  contas: "Contas", contas_novas_30d: "Contas novas em 30 dias", contas_ativas_3d: "Contas com acesso em 3 dias", contas_plano_pago: "Contas em Pro ou Fundador", lista_espera: "Pedidos na lista de espera",
  lista_espera_3d: "Pedidos novos na lista de espera em 3 dias", versao: "Commit em execução", versao_build: "Data do build em execução", versao_contexto: "Contexto do build", fila_pendentes: "Itens na fila",
  fila_erros: "Itens com erro na fila", fila_espera_min: "Espera do item mais antigo da fila", fila_concluidos_3d: "Itens processados em 3 dias", banco_bytes: "Tamanho do banco", arquivos_bytes: "Arquivos enviados",
  cron_min: "Minutos desde a última execução do agendador", deploys_mes: "Deploys de produção no mês", creditos_deploy_mes: "Créditos de deploy no mês", ia_custo_mes: "Custo de IA no mês",
  coletas_falha_3d: "Coletas com falha em 3 dias", banco_latencia_ms: "Tempo de resposta do banco", migracao_ultima: "Última migração", migracao_quando: "Data da última migração",
  receita_real_mes: "Receita real lançada no mês", despesa_real_mes: "Despesa real lançada no mês", resultado_real_mes: "Resultado do mês", despesa_recorrente_mes: "Despesas recorrentes do mês", bugs_abertos: "Bugs abertos no roadmap",
  gh_ultimo_commit: "Último commit no ramo principal", gh_ultimo_commit_em: "Data do último commit", gh_commits_3d: "Commits em 3 dias",
};

export const QUESTIONS: { id: string; question: string; strong: string[]; weak: string[] }[] = [
  { id: "hoje", question: "Como está a empresa hoje?", strong: ["hoje", "resumo", "panorama", "visao geral", "como esta a empresa"], weak: ["empresa", "situacao", "geral"] },
  { id: "tres_dias", question: "O que aconteceu nos últimos três dias?", strong: ["aconteceu", "ultimos", "recente"], weak: ["tres dias", "3 dias", "72"] },
  { id: "entregas", question: "Quais departamentos entregaram resultados?", strong: ["entreg", "resultado"], weak: ["concluid", "produziu"] },
  { id: "atrasadas", question: "Quais tarefas estão atrasadas?", strong: ["atras", "vencid"], weak: ["prazo"] },
  { id: "gastos", question: "Quanto estamos gastando?", strong: ["gast", "quanto estamos", "fatura", "despesa"], weak: ["custo", "credito", "pagando"] },
  { id: "reduzir_custos", question: "Onde podemos reduzir custos?", strong: ["reduz", "econom", "cortar"], weak: ["barat"] },
  { id: "crescimento", question: "Como está o crescimento de usuários?", strong: ["usuario", "cadastro", "lista de espera", "aquisic"], weak: ["cresc", "contas"] },
  { id: "problemas", question: "Quais funcionalidades estão causando problemas?", strong: ["problema", "funcionalidade", "bug"], weak: ["erro", "falha", "quebr"] },
  { id: "ultima_alteracao", question: "Qual foi a última alteração em produção?", strong: ["alterac", "producao", "deploy", "publicac", "versao"], weak: ["commit", "mudou"] },
  { id: "impedimentos", question: "O que está impedindo o crescimento?", strong: ["imped", "trav", "bloque", "gargalo"], weak: ["limitando"] },
  { id: "decisoes", question: "Quais decisões precisam da minha aprovação?", strong: ["decis", "aprov", "autoriz"], weak: ["validar", "pendente"] },
  { id: "prioridades", question: "O que devemos priorizar nos próximos três dias?", strong: ["prioriz", "prioridade", "foco"], weak: ["proximos", "fazer agora"] },
];

const when = (d: unknown) => new Date(d as string).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const bytes = (v: number) => (v >= 1024 ** 3 ? `${(v / 1024 ** 3).toFixed(2)} GB` : `${(v / 1024 ** 2).toFixed(1)} MB`);
const n = (x: number, one: string, many: string) => `${x} ${x === 1 ? one : many}`;
const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);
const since = () => sql`now() - ${HOURS + " hours"}::interval`;
const SEV: Record<string, Fact["tone"]> = { critico: "bad", atencao: "warn" };

// Rascunho de uma resposta: fatos com origem, e o que falta com o motivo.
async function kit() {
  const rows = await latestMetrics(sql`true`);
  const metrics = new Map(rows.map((x) => [x.key as string, x as Row]));
  const d = { facts: [] as Fact[], lists: [] as Answer["lists"], unavailable: [] as Answer["unavailable"], links: [] as Answer["links"] };
  // Métrica do retrato mais recente; se não existe, entra como indisponível e devolve null.
  const m = (key: string): number | null => {
    const x = metrics.get(key);
    if (!x) { d.unavailable.push({ what: LABEL[key] ?? key, why: NO_RUN, kind: "sem_coleta" }); return null; }
    d.facts.push({ label: x.label as string, value: x.value as number | null, text: x.text_value as string | null, unit: x.unit as string | null, source: x.source as string, at: iso(x.collected_at), at_label: "coletado", kind: x.kind as string });
    return (x.value ?? null) as number | null;
  };
  const text = (key: string) => (metrics.get(key)?.text_value ?? null) as string | null;
  const has = (key: string) => metrics.has(key);
  // Lançamentos do Centro Financeiro: entram quando existe pelo menos um valor real; sem isso, a lacuna é declarada.
  const ledger = () => {
    if (!has("despesa_real_mes")) { d.unavailable.push({ what: "Receitas e despesas lançadas", why: "Nenhum lançamento real no Centro Financeiro.", kind: "sem_fonte" }); return null; }
    const receita = m("receita_real_mes"), despesa = m("despesa_real_mes");
    m("resultado_real_mes"); m("despesa_recorrente_mes");
    if (has("despesa_prevista_mes")) m("despesa_prevista_mes");
    return { receita: receita ?? 0, despesa: despesa ?? 0 };
  };
  // Fonte não conectada: declara o que fica sem resposta.
  const gap = (integration: string, what: string) => { const i = integrationById(integration); if (i && !i.connected()) d.unavailable.push({ what, why: i.needs, kind: "nao_conectado" }); };
  const connected = (integration: string) => !!integrationById(integration)?.connected();
  return { d, m, text, gap, connected, has, ledger };
}
type Kit = Awaited<ReturnType<typeof kit>>;

const taskRows = (where: ReturnType<typeof sql>, order: ReturnType<typeof sql>) => sql`
  select t.id, t.code, t.title, t.status, t.priority, t.level, t.due_at, t.updated_at, t.next_action, d.name as department from office.tasks t join office.departments d on d.id = t.department_id
  where ${where} order by ${order} limit 50`;
const OPEN = () => sql`t.status not in ('concluida', 'cancelada')`;
const AWAITING = () => sql`((t.status = 'planejada' and t.level >= 2) or t.status = 'em_validacao')`;
const PRIO = () => sql`case t.priority when 'critica' then 0 when 'alta' then 1 when 'media' then 2 else 3 end`;
const ST: Record<string, string> = { backlog: "Backlog", planejada: "Planejada", autorizada: "Autorizada", em_execucao: "Em execução", em_validacao: "Em validação", bloqueada: "Bloqueada", falha: "Falha" };
const openFindings = () => sql`select kind, severity, department_id, task_id, title, detail, first_seen_at from office.findings where status = 'aberto'
                               order by case severity when 'critico' then 0 when 'atencao' then 1 else 2 end, first_seen_at limit 100`;
const findingFact = (f: Row): Fact => ({ label: f.title as string, note: f.detail as string, source: SRC_FIND, at: iso(f.first_seen_at), at_label: "desde", task_id: (f.task_id ?? null) as string | null, tone: SEV[f.severity as string] });

// O que fazer com cada tipo de achado. Recomendação sempre presa ao registro que a motivou.
const ACTION: Record<string, string> = {
  "tarefa.atrasada": "Concluir ou replanejar", "tarefa.parada": "Destravar ou cancelar", "decisao.pendente": "Decidir na Mesa do CEO", "coleta.falha": "Verificar a fonte da coleta", "relatorio.falha": "Gerar a prestação de contas de novo",
  "coleta.negada": "Conferir a lista de ferramentas do agente", "agendador.parado": "Verificar a função agendada na hospedagem", "acesso.negado": "Revisar as tentativas no Arquivo Corporativo",
  inconsistencia: "Conferir a origem das métricas", fila: "Verificar os itens da fila de processamento", "producao.atras": "Publicar o ramo principal ou confirmar que a diferença é intencional",
};

const BUILDERS: Record<string, (k: Kit) => Promise<string>> = {
  async hoje({ d, m, gap, has }) {
    const contas = m("contas"), ativas = m("contas_ativas_3d");
    if (has("resultado_real_mes")) m("resultado_real_mes");
    m("lista_espera"); m("versao"); m("fila_pendentes"); m("fila_erros"); m("banco_bytes"); m("cron_min");
    const [t] = await sql`select count(*) filter (where ${OPEN()})::int as abertas, count(*) filter (where ${AWAITING()})::int as aguardando, count(*) filter (where ${OPEN()} and t.due_at < now())::int as atrasadas,
                            count(*) filter (where t.status = 'bloqueada')::int as bloqueadas from office.tasks t`;
    const [f] = await sql`select count(*) filter (where severity = 'critico')::int as criticos, count(*)::int as total from office.findings where status = 'aberto'`;
    const now = new Date().toISOString();
    d.facts.push({ label: "Tarefas abertas", value: t.abertas, source: SRC_TASKS, at: now }, { label: "Aguardando sua decisão", value: t.aguardando, source: SRC_TASKS, at: now, tone: t.aguardando ? "warn" : undefined },
      { label: "Tarefas atrasadas", value: t.atrasadas, source: SRC_TASKS, at: now, tone: t.atrasadas ? "bad" : undefined }, { label: "Tarefas bloqueadas", value: t.bloqueadas, source: SRC_TASKS, at: now, tone: t.bloqueadas ? "bad" : undefined },
      { label: "Alertas abertos", value: f.total, text: null, source: SRC_FIND, at: now, tone: f.criticos ? "bad" : f.total ? "warn" : undefined });
    gap("cobranca", "Receita por cobrança integrada, MRR e churn"); gap("uso", "Uso do produto e visitas"); gap("disponibilidade", "Disponibilidade medida de fora"); gap("backup", "Backup do banco");
    return [contas !== null ? `${n(contas, "conta", "contas")}${ativas !== null ? `, ${ativas} com acesso em 3 dias` : ""}.` : "", `${n(t.abertas, "tarefa aberta", "tarefas abertas")}, ${t.aguardando} aguardando sua decisão, ${t.atrasadas} em atraso.`,
      f.total ? `${n(f.total, "alerta aberto", "alertas abertos")}${f.criticos ? ` (${n(f.criticos, "crítico", "críticos")})` : ""}.` : "Nenhum alerta aberto."].filter(Boolean).join(" ");
  },

  async tres_dias({ d, m, gap, connected }) {
    const rows = await sql`select action, result, coalesce(detail->>'para', '') as para, count(*)::int as n from office.audit_log where at > ${since()} group by 1, 2, 3`;
    const c = (action: string, f: (r: Row) => boolean = () => true) => rows.filter((r) => r.action === action && f(r)).reduce((a, r) => a + (r.n as number), 0);
    const now = new Date().toISOString();
    const add = (label: string, value: number, tone?: Fact["tone"]) => { if (value) d.facts.push({ label, value, source: SRC_LOG, at: now, at_label: `últimas ${HOURS} h até`, tone }); return value; };
    const criadas = add("Tarefas criadas", c("tarefa.criar")), concluidas = add("Tarefas concluídas", c("tarefa.transicao", (r) => r.para === "concluida"));
    add("Autorizações suas", c("tarefa.autorizar")); add("Rejeições suas", c("tarefa.rejeitar"));
    const coletas = add("Coletas concluídas", c("coleta.executar", (r) => r.result === "ok"));
    add("Coletas com erro", c("coleta.executar", (r) => r.result === "erro"), "warn"); add("Ciclos concluídos", c("ciclo.concluir")); add("Relatórios gerados", c("relatorio.gerar"));
    const abertos = add("Alertas abertos pelo orquestrador", c("achado.abrir"), "warn");
    add("Alertas resolvidos", c("achado.resolver"), "good"); add("Entradas no Office", c("office.entrar")); add("Tentativas de outras contas", c("acesso.negado"), "bad");
    const builds = await sql`select commit, built_at from office.builds where built_at > ${since()} and coalesce(context, 'production') = 'production' order by built_at desc limit 10`;
    for (const b of builds) d.facts.push({ label: "Publicação em produção", text: String(b.commit).slice(0, 7), source: "Builds registrados pelo servidor", at: iso(b.built_at), at_label: "construído" });
    m("lista_espera_3d"); m("fila_concluidos_3d");
    if (connected("github")) m("gh_commits_3d"); else gap("github", "Commits, PRs e issues do repositório");
    const [last] = await sql`select id from office.cycles where kind = 'prestacao' order by period_end desc limit 1`;
    if (last) d.links.push({ label: "Última prestação de contas", href: `#reuniao-${last.id}` });
    d.links.push({ label: "Registro completo no Arquivo Corporativo", href: "#arquivo" });
    return rows.length || builds.length
      ? `Em ${HOURS} horas: ${n(criadas, "tarefa criada", "tarefas criadas")}, ${n(concluidas, "concluída", "concluídas")}, ${n(coletas, "coleta", "coletas")}, ${n(builds.length, "publicação", "publicações")} e ${n(abertos, "alerta novo", "alertas novos")}.`
      : `Nenhuma atividade registrada no Office nas últimas ${HOURS} horas.`;
  },

  async entregas({ d }) {
    const done = await sql`select d.id as dept, d.name, t.id, t.code, t.title, max(a.at) as at, (select count(*)::int from office.task_evidence e where e.task_id = t.id and e.kind in ('link', 'registro')) as ev
                           from office.audit_log a join office.tasks t on t.id = a.task_id join office.departments d on d.id = t.department_id
                           where a.detail->>'para' = 'concluida' and a.at > ${since()} and t.status = 'concluida' group by d.id, d.name, d.ord, t.id order by d.ord, max(a.at)`;
    for (const t of done) d.facts.push({ label: `${t.name} · ${t.code} ${t.title}`, note: n(t.ev as number, "evidência", "evidências"), source: SRC_TASKS, at: iso(t.at), at_label: "concluída", task_id: t.id as string, tone: "good" });
    const depts = await sql`select d.id, d.name, (select count(*)::int from office.runs r where r.department_id = d.id and r.status = 'ok' and r.finished_at > ${since()}) as coletas from office.departments d order by d.ord`;
    const with_ = new Set(done.map((t) => t.dept as string));
    const coletas = depts.filter((x) => (x.coletas as number) > 0);
    if (coletas.length) d.lists.push({ title: `Coletas de dados concluídas em ${HOURS} h`, items: coletas.map((x) => `${x.name}: ${x.coletas}`) });
    d.lists.push({ title: `Sem entrega registrada em ${HOURS} h`, items: depts.filter((x) => !with_.has(x.id as string)).map((x) => x.name as string) });
    const [last] = await sql`select id from office.cycles where kind = 'prestacao' order by period_end desc limit 1`;
    if (last) d.links.push({ label: "Relatórios por departamento", href: `#reuniao-${last.id}` });
    return done.length ? `${with_.size} de ${depts.length} departamentos registraram entrega concluída em ${HOURS} horas (${n(done.length, "entrega", "entregas")}).`
      : `Nenhum departamento registrou entrega concluída nas últimas ${HOURS} horas. Entrega é tarefa concluída com evidência.`;
  },

  async atrasadas({ d }) {
    const rows = await taskRows(sql`${OPEN()} and t.due_at < now()`, sql`t.due_at`);
    for (const t of rows) d.facts.push({ label: `${t.code} ${t.title}`, note: `${t.department} · ${ST[t.status as string] ?? t.status}`, source: SRC_TASKS, at: iso(t.due_at), at_label: "prazo", task_id: t.id as string, tone: "bad" });
    return rows.length ? `${n(rows.length, "tarefa atrasada", "tarefas atrasadas")}. A mais antiga venceu em ${when(rows[0].due_at)}.` : "Nenhuma tarefa atrasada.";
  },

  async gastos({ d, m, gap, ledger }) {
    const l = ledger();
    const deploys = m("deploys_mes"), cred = m("creditos_deploy_mes"), banco = m("banco_bytes");
    m("arquivos_bytes"); m("ia_custo_mes");
    d.unavailable.push({ what: "Valor das faturas e saldo de créditos dos fornecedores", why: "O Office não consulta as contas da hospedagem nem do banco: o token pessoal daria acesso total à conta. Confira no painel de uso de cada fornecedor.", kind: "sem_fonte" });
    gap("cobranca", "Taxas de pagamento e receita por cobrança integrada");
    d.links.push({ label: "Centro Financeiro", href: "#financeiro" });
    const brl = (x: number) => x.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    return !l && deploys === null && banco === null ? "O Office ainda não tem lançamento nem medida de consumo." : [l ? `Despesa real lançada no mês: ${brl(l.despesa)}.` : "Nenhuma despesa real lançada no Centro Financeiro.",
      deploys !== null ? `${n(deploys, "deploy de produção registrado", "deploys de produção registrados")} no mês${cred !== null ? ` (${cred} créditos, estimativa)` : ""}.` : "", banco !== null ? `Banco com ${bytes(banco)}.` : "",
      "O Office não tem acesso ao valor das faturas dos fornecedores."].filter(Boolean).join(" ");
  },

  async reduzir_custos({ d, m, ledger }) {
    const l = ledger();
    const deploys = m("deploys_mes"), cred = m("creditos_deploy_mes");
    m("banco_bytes"); m("arquivos_bytes"); m("ia_custo_mes");
    const items: string[] = [];
    if (deploys && deploys > 1) items.push(`Agrupar publicações: ${deploys} deploys de produção no mês${cred !== null ? ` consumiram cerca de ${cred} créditos (estimativa)` : ""}. Cada publicação consome créditos; juntar mudanças em menos publicações reduz o consumo.`);
    if (l && l.despesa > 0) {
      // maiores categorias de despesa real do mês: onde olhar primeiro. O Office aponta o tamanho, não decide o corte.
      const top = await sql`select category, sum(amount_cents)::float8 / 100 as total from office.ledger where voided_at is null and kind = 'despesa' and nature = 'real'
                            and occurred_on >= date_trunc('month', now() at time zone 'America/Sao_Paulo')::date and occurred_on < (date_trunc('month', now() at time zone 'America/Sao_Paulo') + interval '1 month')::date group by 1 order by 2 desc limit 3`;
      for (const c of top) items.push(`Rever ${c.category}: ${(c.total as number).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} em despesas reais no mês (${Math.round(((c.total as number) / l.despesa) * 100)}% do total lançado).`);
    }
    if (items.length) d.lists.push({ title: "Onde olhar primeiro, com evidência nos registros", items });
    d.unavailable.push({ what: "Limite do plano e saldo de créditos", why: "O Office não consulta as contas dos fornecedores. Sem o limite, não dá para dizer quanto falta para o teto.", kind: "sem_fonte" });
    d.links.push({ label: "Centro Financeiro", href: "#financeiro" });
    return items.length ? `${n(items.length, "ponto com evidência", "pontos com evidência")}. O custo de IA é pago por cada conta, não pelo LinkBase.`
      : d.facts.length ? "Os registros atuais não mostram desperdício mensurável. O custo de IA é pago por cada conta, não pelo LinkBase." : "O Office ainda não tem lançamento nem medida de consumo.";
  },

  async crescimento({ d, m, gap }) {
    const contas = m("contas"), novas = m("contas_novas_30d"), ativas = m("contas_ativas_3d");
    m("contas_plano_pago");
    const espera = m("lista_espera");
    m("lista_espera_3d");
    const tr = (await trends()).filter((t) => ["contas", "lista_espera"].includes(t.key) && t.direction);
    if (tr.length) d.lists.push({ title: "Tendência em 30 dias", items: tr.map((t) => `${t.label}: de ${t.first} (${when(t.first_at)}) para ${t.last} (${when(t.last_at)}), ${t.delta > 0 ? "+" : ""}${t.delta}.`) });
    gap("uso", "Origem dos cadastros, visitas e conversão das páginas públicas"); gap("cobranca", "Conversão para plano pago com cobrança");
    return contas === null ? "O Office ainda não tem coleta de contas." : [`${n(contas, "conta", "contas")}`, novas !== null ? `${novas} novas em 30 dias` : "", ativas !== null ? `${ativas} com acesso em 3 dias` : "", espera !== null ? `${espera} na lista de espera` : ""].filter(Boolean).join(", ") + ".";
  },

  async problemas({ d, m, gap, has }) {
    const erros = m("fila_erros");
    const bugs = has("bugs_abertos") ? m("bugs_abertos") : null;
    if (bugs) d.links.push({ label: "Roadmap de Desenvolvimento", href: "#roadmap" });
    m("fila_espera_min"); m("coletas_falha_3d"); m("banco_latencia_ms");
    const fs = (await openFindings()).filter((f) => ["fila", "coleta.falha", "relatorio.falha", "producao.atras", "agendador.parado", "inconsistencia", "coleta.negada"].includes(f.kind as string));
    for (const f of fs) d.facts.push(findingFact(f));
    const failed = await taskRows(sql`t.status = 'falha'`, sql`t.updated_at`);
    for (const t of failed) d.facts.push({ label: `${t.code} ${t.title}`, note: `${t.department} · Falha`, source: SRC_TASKS, at: iso(t.updated_at), at_label: "desde", task_id: t.id as string, tone: "bad" });
    d.unavailable.push({ what: "Erros por funcionalidade do aplicativo", why: "Não há monitor de erros conectado ao Office.", kind: "sem_fonte" });
    gap("suporte", "Relatos de usuários"); gap("disponibilidade", "Quedas e lentidão vistas de fora");
    const total = fs.length + failed.length + (erros ? 1 : 0) + (bugs ?? 0);
    return total ? `${n(total, "problema registrado", "problemas registrados")} nas fontes conectadas.` : "Nenhum problema registrado nas fontes conectadas. Isso não cobre erros por funcionalidade: não há monitor de erros.";
  },

  async ultima_alteracao({ d, m, text, gap, connected }) {
    m("versao"); m("versao_build"); m("versao_contexto"); m("migracao_ultima"); m("migracao_quando");
    if (connected("github")) { m("gh_ultimo_commit"); m("gh_ultimo_commit_em"); } else gap("github", "Mensagem, autor e arquivos do último commit");
    const builds = await sql`select commit, built_at from office.builds where coalesce(context, 'production') = 'production' order by built_at desc limit 5`;
    if (builds.length) d.lists.push({ title: "Publicações registradas pelo servidor", items: builds.map((b) => `${String(b.commit).slice(0, 7)} · construído em ${when(b.built_at)}`) });
    for (const f of (await openFindings()).filter((x) => x.kind === "producao.atras")) d.facts.push(findingFact(f));
    const v = text("versao"), at = text("versao_build"), mig = text("migracao_ultima");
    return v ? `Em produção: commit ${v.slice(0, 7)}${at ? `, construído em ${when(at)}` : ""}.${mig ? ` Última migração: ${mig}.` : ""}` : "O Office ainda não tem coleta da versão em produção.";
  },

  async impedimentos({ d, gap }) {
    const blocked = await taskRows(sql`t.status = 'bloqueada'`, sql`t.updated_at`);
    for (const t of blocked) d.facts.push({ label: `${t.code} ${t.title}`, note: `${t.department} · Bloqueada`, source: SRC_TASKS, at: iso(t.updated_at), at_label: "desde", task_id: t.id as string, tone: "bad" });
    const [c] = await sql`select count(*) filter (where ${AWAITING()})::int as aguardando, count(*) filter (where ${OPEN()} and t.due_at < now())::int as atrasadas from office.tasks t`;
    const now = new Date().toISOString();
    d.facts.push({ label: "Tarefas aguardando sua decisão", value: c.aguardando, source: SRC_TASKS, at: now, tone: c.aguardando ? "warn" : undefined }, { label: "Tarefas atrasadas", value: c.atrasadas, source: SRC_TASKS, at: now, tone: c.atrasadas ? "bad" : undefined });
    for (const f of (await openFindings()).filter((x) => x.severity === "critico" && !x.task_id)) d.facts.push(findingFact(f));
    gap("uso", "De onde vêm os visitantes e onde desistem"); gap("cobranca", "Conversão para plano pago"); gap("suporte", "Motivos de cancelamento e pedidos de usuários");
    return `O Office não infere causas. Registros que travam trabalho: ${n(blocked.length, "tarefa bloqueada", "tarefas bloqueadas")}, ${c.aguardando} aguardando sua decisão e ${c.atrasadas} em atraso.`;
  },

  async decisoes({ d }) {
    const rows = await taskRows(sql`${AWAITING()}`, sql`t.level desc, t.updated_at`);
    for (const t of rows) d.facts.push({ label: `${t.code} ${t.title}`, note: `${t.department} · Nível ${t.level} · ${t.status === "em_validacao" ? "validação" : "autorização"}`, source: SRC_TASKS, at: iso(t.updated_at), at_label: "esperando desde", task_id: t.id as string, tone: t.level === 3 ? "bad" : "warn" });
    d.links.push({ label: "Mesa do CEO", href: "#diretoria" });
    return rows.length ? `${n(rows.length, "decisão depende de você", "decisões dependem de você")}. Perguntar aqui não autoriza nada: a decisão é tomada na tarefa, com o código do segundo fator.` : "Nenhuma decisão aguarda você.";
  },

  async prioridades({ d }) {
    const seen = new Set<string>();
    const out: Fact[] = [];
    const push = (f: Fact) => { if (f.task_id) { if (seen.has(f.task_id)) return; seen.add(f.task_id); } out.push(f); };
    const fs = await openFindings();
    const rec = (f: Row): Fact => ({ ...findingFact(f), label: `${ACTION[f.kind as string] ?? "Tratar"}: ${f.title}` });
    for (const f of fs.filter((x) => x.severity === "critico")) push(rec(f));
    for (const t of await taskRows(sql`${AWAITING()}`, sql`t.level desc, t.updated_at`)) push({ label: `Decidir ${t.code}: ${t.title}`, note: `${t.department} · Nível ${t.level} · ${t.status === "em_validacao" ? "validação" : "autorização"}`, source: SRC_TASKS, at: iso(t.updated_at), at_label: "esperando desde", task_id: t.id as string, tone: "warn" });
    for (const t of await taskRows(sql`${OPEN()} and t.due_at < now()`, sql`${PRIO()}, t.due_at`)) push({ label: `Concluir ou replanejar ${t.code}: ${t.title}`, note: `${t.department} · atrasada`, source: SRC_TASKS, at: iso(t.due_at), at_label: "prazo", task_id: t.id as string, tone: "bad" });
    for (const t of await taskRows(sql`${OPEN()} and t.due_at >= now() and t.due_at < now() + ${HOURS + " hours"}::interval`, sql`${PRIO()}, t.due_at`)) push({ label: `${t.next_action || "Avançar"} · ${t.code}: ${t.title}`, note: `${t.department} · ${ST[t.status as string] ?? t.status}`, source: SRC_TASKS, at: iso(t.due_at), at_label: "prazo", task_id: t.id as string });
    for (const t of await taskRows(sql`t.status = 'bloqueada'`, sql`${PRIO()}, t.updated_at`)) push({ label: `Destravar ou cancelar ${t.code}: ${t.title}`, note: `${t.department} · bloqueada`, source: SRC_TASKS, at: iso(t.updated_at), at_label: "desde", task_id: t.id as string, tone: "bad" });
    for (const f of fs.filter((x) => x.severity === "atencao")) push(rec(f));
    d.facts.push(...out.slice(0, 10).map((f, i) => ({ ...f, label: `${i + 1}. ${f.label}` })));
    return out.length ? `${n(Math.min(out.length, 10), "item", "itens")}${out.length > 10 ? ` de ${out.length}` : ""}, nesta ordem: alertas críticos, decisões suas, atrasos, prazos em ${HOURS} horas, bloqueios e demais alertas.`
      : `Nenhum registro pede ação nos próximos três dias. A lista vem só de tarefas e alertas registrados: o Office não propõe trabalho novo.`;
  },
};

const finish = (id: string, question: string, summary: string, d: Kit["d"]): Answer => ({
  id, question, summary, ...d, status: !d.unavailable.length ? "respondida" : d.facts.length || d.lists.length ? "parcial" : "sem_dados", as_of: new Date().toISOString(),
});

export async function answer(id: string): Promise<Answer | null> {
  const q = QUESTIONS.find((x) => x.id === id);
  if (!q) return null;
  const k = await kit();
  return finish(q.id, q.question, await BUILDERS[q.id](k), k.d);
}

// Pergunta direta a um agente: responde com o cadastro do departamento, as ferramentas autorizadas e o que ele tem registrado.
export async function askAgent(deptId: string): Promise<Answer | null> {
  const [dept] = await sql`select * from office.departments where id = ${deptId}`;
  if (!dept) return null;
  const [perms, metrics, tasks, last] = await Promise.all([
    sql`select tool_id from office.agent_tools where department_id = ${deptId} order by tool_id`,
    latestMetrics(sql`m.department_id = ${deptId}`),
    sql`select count(*) filter (where ${OPEN()})::int as abertas, count(*) filter (where ${AWAITING()})::int as aguardando from office.tasks t where t.department_id = ${deptId}`,
    sql`select r.cycle_id, r.status, r.generated_at from office.reports r where r.department_id = ${deptId} order by r.generated_at desc limit 1`,
  ]);
  const d: Kit["d"] = { facts: [], lists: [], unavailable: [], links: [] };
  const tools = perms.flatMap((p) => { const t = toolById(p.tool_id as string), i = t && integrationById(t.integration); return t && i ? [{ t, i }] : []; });
  d.lists.push({ title: "Responsabilidades", items: dept.responsibilities as string[] });
  d.lists.push({ title: "Ferramentas autorizadas (só leitura)", items: tools.length ? tools.map(({ t, i }) => `${t.name}: ${i.connected() ? "conectada" : "não conectada"}`) : ["Nenhuma."] });
  d.lists.push({ title: "Limites", items: [dept.limits as string] });
  for (const x of metrics.slice(0, 16)) d.facts.push({ label: x.label, value: x.value, text: x.text_value, unit: x.unit, source: x.source, at: iso(x.collected_at), at_label: "coletado", kind: x.kind });
  const now = new Date().toISOString();
  d.facts.push({ label: "Tarefas abertas", value: tasks[0].abertas, source: SRC_TASKS, at: now }, { label: "Aguardando sua decisão", value: tasks[0].aguardando, source: SRC_TASKS, at: now, tone: tasks[0].aguardando ? "warn" : undefined });
  const missing = (dept.indicators as string[]).filter((ind) => !metrics.some((x) => x.indicator === ind) && deptId !== "seguranca");
  if (missing.length) d.lists.push({ title: "Indicadores sem dados", items: missing });
  for (const { t, i } of tools) if (!i.connected()) d.unavailable.push({ what: t.name, why: i.needs, kind: "nao_conectado" });
  if (!tools.length) d.unavailable.push({ what: "Dados coletados por este departamento", why: (dept.sources_note as string) || "Sem ferramenta de coleta.", kind: "sem_fonte" });
  else if (!metrics.length && tools.some(({ i }) => i.connected())) d.unavailable.push({ what: "Métricas deste departamento", why: NO_RUN, kind: "sem_coleta" });
  d.links.push({ label: `Abrir a sala de ${dept.name}`, href: `#sala-${dept.id}` });
  if (last[0]) d.links.push({ label: `Último relatório (${when(last[0].generated_at)})`, href: `#reuniao-${last[0].cycle_id}` });
  return finish(`agente:${dept.id}`, `${dept.agent_name}, pelo que você responde?`, dept.mission as string, d);
}

// Série de 30 dias por métrica. Tendência só com três coletas ou mais em pelo menos um dia de intervalo; abaixo disso, sem dados para avaliação.
const TREND_KEYS = ["contas", "contas_ativas_3d", "lista_espera", "fila_pendentes", "fila_erros", "banco_bytes", "arquivos_bytes", "deploys_mes", "tarefas_abertas", "achados_abertos", "banco_latencia_ms", "ia_chamadas_mes", "despesa_real_mes", "bugs_abertos"];
export async function trends() {
  const rows = await sql`select m.key, max(m.label) as label, max(m.unit) as unit, max(m.source) as source, count(*)::int as n, min(m.collected_at) as first_at, max(m.collected_at) as last_at,
                           (array_agg(m.value::float8 order by m.id))[1] as first, (array_agg(m.value::float8 order by m.id desc))[1] as last, min(m.value)::float8 as min, max(m.value)::float8 as max,
                           (array_agg(m.value::float8 order by m.id desc))[1:60] as recent
                         from office.metrics m join office.runs r on r.id = m.run_id
                         where r.status = 'ok' and m.value is not null and m.key in ${sql(TREND_KEYS)} and m.collected_at > now() - interval '30 days' group by m.key`;
  return TREND_KEYS.flatMap((key) => {
    const r = rows.find((x) => x.key === key);
    if (!r) return [];
    const enough = (r.n as number) >= 3 && new Date(r.last_at).getTime() - new Date(r.first_at).getTime() >= 24 * 3_600_000;
    const delta = (r.last as number) - (r.first as number);
    return [{ key, label: r.label as string, unit: r.unit as string | null, source: r.source as string, points: r.n as number, first: r.first as number, last: r.last as number, min: r.min as number, max: r.max as number,
      first_at: iso(r.first_at)!, last_at: iso(r.last_at)!, delta, change_pct: r.first ? Math.round((delta / Math.abs(r.first as number)) * 100) : null,
      direction: enough ? (delta > 0 ? "subindo" : delta < 0 ? "caindo" : "estavel") : null, series: [...(r.recent as number[])].reverse() }];
  });
}

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

// Casa a pergunta digitada com uma pergunta conhecida ou com um agente. Sem correspondência, devolve null: nada é respondido por aproximação.
export async function match(text: string): Promise<{ q?: string; dept?: string } | null> {
  const t = ` ${norm(text)} `;
  let best = { id: "", score: 0 };
  for (const q of QUESTIONS) {
    const score = q.strong.filter((k) => t.includes(k)).length * 3 + q.weak.filter((k) => t.includes(k)).length;
    if (score > best.score) best = { id: q.id, score };
  }
  const depts = await sql`select id, name, agent_name from office.departments order by ord`;
  const dept = depts.find((d) => [d.id as string, ...norm(d.name as string).split(" ").filter((w) => w.length >= 5), norm(d.agent_name as string)].some((w) => t.includes(` ${w} `)));
  if (dept && best.score < 3) return { dept: dept.id as string };
  return best.score ? { q: best.id } : dept ? { dept: dept.id as string } : null;
}

export async function panel() {
  const agents = await sql`select id, name, agent_name from office.departments order by ord`;
  const [c] = await sql`select count(*)::int as coletas, min(finished_at) as desde from office.runs where status = 'ok'`;
  return { questions: QUESTIONS.map(({ id, question }) => ({ id, question })), agents, trends: await trends(), collections: { total: c.coletas, since: iso(c.desde) } };
}
