// LinkBase Office — ferramentas dos agentes (Fase 3 e 2ª onda). Todas só leem e devolvem números agregados:
// nenhuma lê título, endereço, texto, anotação ou conversa de usuário. Sem modelo de linguagem.
import { sql } from "./db";
import { BUILD } from "./build.gen";

export type Metric = { key: string; label: string; indicator?: string; value?: number | null; text?: string | null; unit?: string; kind?: "real" | "estimativa" | "hipotese"; period?: [Date, Date] };
export type Tool = { id: string; name: string; integration: string; source: string; run: () => Promise<Metric[]> };
export type Integration = { id: string; name: string; connected: () => boolean; needs: string };

const env = (k: string) => (process.env[k] || "").trim();
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
// Mês de referência no horário de Brasília (UTC−3, sem horário de verão desde 2019).
const monthStart = () => { const d = new Date(Date.now() - 3 * 3_600_000); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 3)); };
const DEPLOY_CREDITS = () => Math.max(0, Number(env("OFFICE_DEPLOY_CREDITS")) || 15);

export const INTEGRATIONS: Integration[] = [
  { id: "banco", name: "Banco do LinkBase", connected: () => true, needs: "" },
  { id: "build", name: "Informações do build", connected: () => !!BUILD.commit, needs: "Build feito a partir do repositório, com o commit identificado." },
  { id: "github", name: "GitHub (leitura)", connected: () => !!env("OFFICE_GITHUB_TOKEN") && /^[\w.-]+\/[\w.-]+$/.test(env("OFFICE_GITHUB_REPO")), needs: "Variáveis OFFICE_GITHUB_TOKEN (token só de leitura, restrito ao repositório) e OFFICE_GITHUB_REPO (dono/repositório)." },
  { id: "netlify", name: "Netlify (API)", connected: () => false, needs: "Não usada de propósito: o token pessoal da Netlify dá acesso total à conta. Versão e deploys vêm do próprio servidor." },
  { id: "cobranca", name: "Cobrança (Asaas)", connected: () => false, needs: "A integração de pagamento ainda não existe. Sem ela não há receita, MRR nem churn." },
  { id: "uso", name: "Uso do produto e visitas", connected: () => false, needs: "A coleta da central de comando não está publicada." },
  { id: "suporte", name: "Suporte e feedback", connected: () => false, needs: "Não há caixa de suporte nem coleta de feedback publicada." },
  { id: "disponibilidade", name: "Monitor externo de disponibilidade", connected: () => false, needs: "Nenhum monitor externo configurado." },
  { id: "backup", name: "Backup do banco", connected: () => false, needs: "Sem evidência de backup feito ou testado. O plano atual só recupera as últimas 6 horas." },
  { id: "seguranca", name: "Auditoria de segurança", connected: () => false, needs: "Registro isolado por decisão do CEO. A sala recebe só o status que ele atestar." },
];

async function github(path: string) {
  const r = await fetch(`${env("OFFICE_GITHUB_API_BASE") || "https://api.github.com"}/repos/${env("OFFICE_GITHUB_REPO")}${path}`, {
    headers: { authorization: `Bearer ${env("OFFICE_GITHUB_TOKEN")}`, accept: "application/vnd.github+json", "user-agent": "linkbase-office" },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`GitHub respondeu ${r.status}.`);
  return r.json();
}

export async function noteBuild() {
  if (BUILD.commit) await sql`insert into office.builds (commit, built_at, context) values (${BUILD.commit}, ${BUILD.builtAt}, ${BUILD.context}) on conflict do nothing`;
}

export const TOOLS: Tool[] = [
  {
    id: "banco.contas", name: "Contas e lista de espera", integration: "banco", source: "Banco do LinkBase: contagens em users, sessions e waitlist",
    run: async () => {
      const [r] = await sql`select
        (select count(*)::int from users) as contas,
        (select count(*)::int from users where created_at > now() - interval '30 days') as novas,
        (select count(distinct user_id)::int from sessions where last_seen_at > now() - interval '3 days') as ativas,
        (select count(*)::int from users where plan <> 'gratis' and (plan_expires_at is null or plan_expires_at > now())) as plano_pago,
        (select count(*)::int from users where plan_source = 'asaas') as cobrados,
        (select count(*)::int from waitlist) as espera,
        (select count(*)::int from waitlist where created_at > now() - interval '3 days') as espera_3d`;
      const now = new Date();
      return [
        { key: "contas", label: "Contas", indicator: "Contas", value: r.contas },
        { key: "contas_novas_30d", label: "Contas novas em 30 dias", indicator: "Contas", value: r.novas, period: [daysAgo(30), now] },
        { key: "contas_ativas_3d", label: "Contas com acesso em 3 dias", indicator: "Contas ativas", value: r.ativas, period: [daysAgo(3), now] },
        { key: "contas_plano_pago", label: "Contas em Pro ou Fundador (inclui liberação manual)", indicator: "Contas", value: r.plano_pago },
        { key: "contas_cobradas", label: "Contas com cobrança integrada", indicator: "Contas", value: r.cobrados },
        { key: "lista_espera", label: "Pedidos na lista de espera", indicator: "Lista de espera", value: r.espera },
        { key: "lista_espera_3d", label: "Pedidos novos em 3 dias", indicator: "Lista de espera", value: r.espera_3d, period: [daysAgo(3), now] },
      ];
    },
  },
  {
    id: "office.decisoes", name: "Pendências do Office", integration: "banco", source: "Tarefas do Office",
    run: async () => {
      const [r] = await sql`select
        count(*) filter (where (status = 'planejada' and level >= 2) or status = 'em_validacao')::int as decisoes,
        count(*) filter (where status not in ('concluida', 'cancelada') and due_at < now())::int as atrasadas,
        count(*) filter (where status = 'bloqueada')::int as bloqueadas from office.tasks`;
      return [
        { key: "decisoes_pendentes", label: "Aguardando o CEO", indicator: "Decisões pendentes", value: r.decisoes },
        { key: "tarefas_atrasadas", label: "Tarefas atrasadas", indicator: "Tarefas atrasadas", value: r.atrasadas },
        { key: "tarefas_bloqueadas", label: "Tarefas bloqueadas", indicator: "Tarefas bloqueadas", value: r.bloqueadas },
      ];
    },
  },
  {
    id: "office.operacao", name: "Operação do Office", integration: "banco", source: "Tarefas e coletas do Office",
    run: async () => {
      const [r] = await sql`select
        (select count(*)::int from office.tasks where status not in ('concluida', 'cancelada')) as abertas,
        (select count(*)::int from office.audit_log where action = 'tarefa.transicao' and detail->>'para' = 'concluida' and at > now() - interval '3 days') as concluidas,
        (select count(*)::int from office.runs where finished_at > now() - interval '3 days') as coletas,
        (select count(*)::int from office.runs where status = 'erro' and finished_at > now() - interval '3 days') as falhas,
        (select count(*)::int from office.cycles where started_at > now() - interval '3 days') as ciclos,
        (select count(*)::int from office.cycles where status = 'parcial' and started_at > now() - interval '3 days') as parciais,
        (select count(*)::int from office.findings where status = 'aberto') as achados`;
      const p: [Date, Date] = [daysAgo(3), new Date()];
      return [
        { key: "tarefas_abertas", label: "Tarefas abertas", indicator: "Tarefas abertas", value: r.abertas },
        { key: "tarefas_concluidas_3d", label: "Tarefas concluídas em 3 dias", indicator: "Tarefas abertas", value: r.concluidas, period: p },
        { key: "coletas_3d", label: "Coletas em 3 dias", indicator: "Coletas executadas", value: r.coletas, period: p },
        { key: "coletas_falha_3d", label: "Coletas com falha em 3 dias", indicator: "Coletas com falha", value: r.falhas, period: p },
        { key: "ciclos_3d", label: "Ciclos em 3 dias", indicator: "Ciclos executados", value: r.ciclos, period: p },
        { key: "ciclos_parciais_3d", label: "Ciclos parciais em 3 dias", indicator: "Ciclos executados", value: r.parciais, period: p },
        { key: "achados_abertos", label: "Achados abertos", indicator: "Pendências cobradas", value: r.achados },
      ];
    },
  },
  {
    id: "banco.saude", name: "Saúde do banco", integration: "banco", source: "Banco do LinkBase: tempo de resposta de uma consulta mínima",
    run: async () => {
      const t = performance.now();
      await sql`select 1`;
      return [{ key: "banco_latencia_ms", label: "Tempo de resposta do banco", indicator: "Saúde da API", value: Math.round(performance.now() - t), unit: "ms" }];
    },
  },
  {
    id: "banco.fila", name: "Fila de processamento", integration: "banco", source: "Banco do LinkBase: tabela jobs",
    run: async () => {
      const [r] = await sql`select
        count(*) filter (where status = 'queued')::int as fila, count(*) filter (where status = 'running')::int as rodando, count(*) filter (where status = 'error')::int as erro,
        count(*) filter (where status = 'done' and updated_at > now() - interval '3 days')::int as feitos,
        coalesce(extract(epoch from now() - min(created_at) filter (where status = 'queued')) / 60, 0)::int as espera from jobs`;
      return [
        { key: "fila_pendentes", label: "Na fila", indicator: "Fila de processamento", value: r.fila },
        { key: "fila_rodando", label: "Em processamento", indicator: "Fila de processamento", value: r.rodando },
        { key: "fila_erros", label: "Com erro", indicator: "Fila de processamento", value: r.erro },
        { key: "fila_espera_min", label: "Espera do item mais antigo", indicator: "Fila de processamento", value: r.espera, unit: "min" },
        { key: "fila_concluidos_3d", label: "Concluídos em 3 dias", indicator: "Fila de processamento", value: r.feitos, period: [daysAgo(3), new Date()] },
      ];
    },
  },
  {
    id: "sistema.agendador", name: "Agendador", integration: "banco", source: "Batimento registrado a cada execução de /api/cron",
    run: async () => {
      const [h] = await sql`select last_at, beats, (extract(epoch from now() - last_at) / 60)::int as min from office.heartbeats where name = 'cron'`;
      if (!h) return []; // sem batimento registrado: o indicador continua "Sem dados", não vira zero
      return [
        { key: "cron_ultima", label: "Última execução", indicator: "Última execução do agendador", text: new Date(h.last_at).toISOString() },
        { key: "cron_min", label: "Minutos desde a última execução", indicator: "Última execução do agendador", value: h.min, unit: "min" },
        { key: "cron_execucoes", label: "Execuções registradas", indicator: "Última execução do agendador", value: Number(h.beats) },
      ];
    },
  },
  {
    id: "banco.tamanho", name: "Armazenamento", integration: "banco", source: "Banco do LinkBase: pg_database_size e soma de files.size",
    run: async () => {
      const [r] = await sql`select pg_database_size(current_database())::bigint as db, (select coalesce(sum(size), 0)::bigint from files) as arquivos, (select count(*)::int from files) as n`;
      return [
        { key: "banco_bytes", label: "Tamanho do banco", indicator: "Uso do banco", value: Number(r.db), unit: "bytes" },
        { key: "arquivos_bytes", label: "Arquivos enviados", indicator: "Arquivos armazenados", value: Number(r.arquivos), unit: "bytes" },
        { key: "arquivos_qtd", label: "Quantidade de arquivos", indicator: "Arquivos armazenados", value: r.n },
      ];
    },
  },
  {
    id: "banco.origem", name: "Origem das capturas", integration: "banco", source: "Banco do LinkBase: contagem de items por canal de entrada (sem conteúdo nem endereços)",
    run: async () => {
      const rows = await sql`select coalesce(nullif(source, ''), 'sem_origem') as canal, count(*)::int as n from items
                             where deleted_at is null and added_at > now() - interval '30 days' group by 1 order by 2 desc`;
      const p: [Date, Date] = [daysAgo(30), new Date()];
      const total = rows.reduce((a, r) => a + r.n, 0);
      return [
        { key: "origem_total_30d", label: "Itens salvos em 30 dias", indicator: "Origem dos itens", value: total, period: p },
        ...rows.map((r) => ({ key: `origem_${String(r.canal).replace(/[^a-z0-9_]/gi, "_").toLowerCase()}_30d`, label: `Canal: ${r.canal}`, indicator: "Origem dos itens", value: r.n as number, period: p })),
      ];
    },
  },
  {
    id: "banco.ia", name: "Uso de IA", integration: "banco", source: "Banco do LinkBase: tabela ai_usage (chaves dos próprios usuários)",
    run: async () => {
      const from = monthStart();
      const [r] = await sql`select count(*) filter (where not cached)::int as chamadas, coalesce(sum(input_tokens + output_tokens), 0)::bigint as tokens, coalesce(sum(est_cost_usd), 0)::float8 as custo, count(distinct user_id)::int as contas
                            from ai_usage where created_at >= ${from}`;
      const p: [Date, Date] = [from, new Date()];
      return [
        { key: "ia_chamadas_mes", label: "Chamadas de IA", indicator: "Uso de IA no mês", value: r.chamadas, period: p },
        { key: "ia_tokens_mes", label: "Tokens", indicator: "Uso de IA no mês", value: Number(r.tokens), period: p },
        { key: "ia_custo_mes", label: "Custo estimado (pago por cada conta, não pelo LinkBase)", indicator: "Uso de IA no mês", value: r.custo, unit: "USD", kind: "estimativa", period: p },
        { key: "ia_contas_mes", label: "Contas que usaram IA", indicator: "Uso de IA no mês", value: r.contas, period: p },
      ];
    },
  },
  {
    id: "build.deploys", name: "Deploys registrados", integration: "build", source: "Builds registrados pelo próprio servidor (a cada coleta e a cada execução do agendador)",
    run: async () => {
      await noteBuild();
      const from = monthStart();
      const [r] = await sql`select count(*)::int as n from office.builds where built_at >= ${from} and coalesce(context, 'production') = 'production'`;
      const p: [Date, Date] = [from, new Date()];
      return [
        { key: "deploys_mes", label: "Deploys de produção registrados", indicator: "Deploys no mês", value: r.n, period: p },
        { key: "creditos_deploy_mes", label: `Créditos de deploy (${DEPLOY_CREDITS()} por deploy)`, indicator: "Créditos de deploy", value: r.n * DEPLOY_CREDITS(), kind: "estimativa", period: p },
      ];
    },
  },
  {
    id: "build.versao", name: "Versão em produção", integration: "build", source: "Informações gravadas no build deste servidor",
    run: async () => {
      await noteBuild();
      return [
        { key: "versao", label: "Commit em execução", indicator: "Versão em produção", text: BUILD.commit },
        { key: "versao_build", label: "Construído em", indicator: "Versão em produção", text: BUILD.builtAt },
        { key: "versao_contexto", label: "Contexto do build", indicator: "Versão em produção", text: BUILD.context || "não informado" },
      ];
    },
  },
  {
    id: "banco.migracoes", name: "Migrações", integration: "banco", source: "Banco do LinkBase: tabela schema_migrations",
    run: async () => {
      const [r] = await sql`select count(*)::int as n, max(name) as ultima, max(applied_at) as quando from schema_migrations`;
      return [
        { key: "migracoes", label: "Migrações aplicadas", indicator: "Migrações aplicadas", value: r.n },
        { key: "migracao_ultima", label: "Última migração", indicator: "Migrações aplicadas", text: r.ultima },
        { key: "migracao_quando", label: "Aplicada em", indicator: "Migrações aplicadas", text: r.quando ? new Date(r.quando).toISOString() : null },
      ];
    },
  },
  {
    id: "github.repositorio", name: "Repositório", integration: "github", source: "API do GitHub (token só de leitura)",
    run: async () => {
      const since = daysAgo(3);
      const [repo, last, recent, pulls] = await Promise.all([github(""), github("/commits?per_page=1"), github(`/commits?per_page=100&since=${since.toISOString()}`), github("/pulls?state=open&per_page=100")]);
      const head = Array.isArray(last) ? last[0] : null;
      const prs = Array.isArray(pulls) ? pulls.length : 0;
      return [
        { key: "gh_ultimo_commit", label: "Último commit no ramo principal", indicator: "Commits", text: head ? String(head.sha).slice(0, 7) : null },
        { key: "gh_ultimo_commit_em", label: "Data do último commit", indicator: "Commits", text: head?.commit?.committer?.date ?? null },
        { key: "gh_commits_3d", label: "Commits em 3 dias (até 100)", indicator: "Commits", value: Array.isArray(recent) ? recent.length : 0, period: [since, new Date()] },
        { key: "gh_prs_abertos", label: "PRs abertos", indicator: "PRs e issues abertos", value: prs },
        { key: "gh_issues_abertas", label: "Issues abertas", indicator: "PRs e issues abertos", value: Math.max(0, Number(repo?.open_issues_count ?? 0) - prs) },
      ];
    },
  },
  // --- 2ª onda: números que vêm do que o CEO registra no próprio Office. Sem registro, a ferramenta não devolve nada (o indicador fica "Sem dados"). ---
  {
    id: "office.financeiro", name: "Lançamentos financeiros", integration: "banco", source: "Centro Financeiro: lançamentos registrados pelo CEO",
    run: async () => {
      const [r] = await sql`
        with b as (select date_trunc('month', now() at time zone 'America/Sao_Paulo')::date as m0), l as (select * from office.ledger where voided_at is null)
        select (select count(*)::int from l where nature = 'real') as reais,
          coalesce(sum(amount_cents) filter (where kind = 'receita' and nature = 'real' and occurred_on >= m0 and occurred_on < m0 + interval '1 month'), 0)::float8 / 100 as receita,
          coalesce(sum(amount_cents) filter (where kind = 'despesa' and nature = 'real' and occurred_on >= m0 and occurred_on < m0 + interval '1 month'), 0)::float8 / 100 as despesa,
          coalesce(sum(amount_cents) filter (where kind = 'despesa' and nature = 'real' and recurring and occurred_on >= m0 and occurred_on < m0 + interval '1 month'), 0)::float8 / 100 as recorrente,
          coalesce(sum(case kind when 'receita' then amount_cents else -amount_cents end) filter (where nature = 'real' and occurred_on <= (now() at time zone 'America/Sao_Paulo')::date), 0)::float8 / 100 as acumulado,
          coalesce(sum(amount_cents) filter (where kind = 'despesa' and nature = 'estimativa' and occurred_on >= m0 and occurred_on < m0 + interval '1 month'), 0)::float8 / 100 as despesa_prev,
          count(*) filter (where nature = 'estimativa' and occurred_on >= m0 and occurred_on < m0 + interval '1 month')::int as previstos
        from l, b`;
      if (!r.reais) return [];
      const p: [Date, Date] = [monthStart(), new Date()];
      const out: Metric[] = [
        { key: "receita_real_mes", label: "Receita real lançada", indicator: "Receita no mês", value: r.receita, unit: "BRL", period: p },
        { key: "despesa_real_mes", label: "Despesa real lançada", indicator: "Despesa no mês", value: r.despesa, unit: "BRL", period: p },
        { key: "resultado_real_mes", label: "Resultado (receita menos despesa)", indicator: "Resultado no mês", value: Math.round((r.receita - r.despesa) * 100) / 100, unit: "BRL", period: p },
        { key: "despesa_recorrente_mes", label: "Despesas recorrentes lançadas", indicator: "Custos recorrentes", value: r.recorrente, unit: "BRL", period: p },
        { key: "resultado_acumulado", label: "Resultado acumulado dos lançamentos reais", indicator: "Resultado acumulado", value: r.acumulado, unit: "BRL" },
      ];
      if (r.previstos) out.push({ key: "despesa_prevista_mes", label: "Despesa prevista para o mês", value: r.despesa_prev, unit: "BRL", kind: "estimativa", period: p });
      return out;
    },
  },
  {
    id: "office.roadmap", name: "Roadmap de desenvolvimento", integration: "banco", source: "Roadmap do Office: itens registrados pelo CEO",
    run: async () => {
      const [r] = await sql`select count(*)::int as total, count(*) filter (where status = 'planejada')::int as planejadas, count(*) filter (where status = 'em_desenvolvimento')::int as andamento,
                              count(*) filter (where status = 'concluida' and concluded_at > now() - interval '30 days')::int as concluidas, count(*) filter (where kind = 'bug' and status in ('planejada', 'em_desenvolvimento'))::int as bugs
                            from office.roadmap`;
      if (!r.total) return [];
      return [
        { key: "roadmap_planejadas", label: "Itens planejados", indicator: "Roadmap", value: r.planejadas },
        { key: "roadmap_em_desenvolvimento", label: "Itens em desenvolvimento", indicator: "Roadmap", value: r.andamento },
        { key: "roadmap_concluidas_30d", label: "Itens concluídos em 30 dias", indicator: "Roadmap", value: r.concluidas, period: [daysAgo(30), new Date()] },
        { key: "bugs_abertos", label: "Bugs abertos no roadmap", indicator: "Bugs abertos", value: r.bugs },
      ];
    },
  },
  {
    id: "office.atestado", name: "Status atestado de segurança", integration: "banco", source: "Atestado registrado pelo CEO no Centro de Segurança",
    run: async () => {
      const [a] = await sql`select posture, open_critical, open_high, open_other, last_audit_on::text as last_audit_on, created_at, floor(extract(epoch from now() - created_at) / 86400)::int as dias from office.attestations order by created_at desc limit 1`;
      if (!a) return [];
      const POSTURE: Record<string, string> = { adequada: "Adequada", atencao: "Atenção", critica: "Crítica" };
      return [
        { key: "sec_postura", label: "Postura atestada", indicator: "Postura atestada", text: POSTURE[a.posture] },
        { key: "sec_dias_atestado", label: "Dias desde o atestado", indicator: "Postura atestada", value: a.dias, unit: "dias" },
        { key: "sec_criticos", label: "Achados críticos abertos (atestado)", indicator: "Achados abertos por criticidade", value: a.open_critical },
        { key: "sec_altos", label: "Achados altos abertos (atestado)", indicator: "Achados abertos por criticidade", value: a.open_high },
        { key: "sec_outros", label: "Demais achados abertos (atestado)", indicator: "Achados abertos por criticidade", value: a.open_other },
        ...(a.last_audit_on ? [{ key: "sec_ultima_auditoria", label: "Último ciclo de auditoria", indicator: "Data do último ciclo de auditoria", text: `${a.last_audit_on}T12:00:00.000Z` } as Metric] : []),
      ];
    },
  },
];

export const toolById = (id: string) => TOOLS.find((t) => t.id === id);
export const integrationById = (id: string) => INTEGRATIONS.find((i) => i.id === id);
