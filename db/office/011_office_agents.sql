-- LinkBase Office (Fase 3 — agentes e dados reais): ferramentas só de leitura, execuções e retratos de métricas.

-- Quais ferramentas cada agente pode usar. Só uma migração altera esta tabela: nenhum agente amplia as próprias permissões.
create table if not exists office.agent_tools (
  department_id text not null references office.departments(id),
  tool_id text not null,
  primary key (department_id, tool_id)
);

create table if not exists office.runs (
  id uuid primary key default gen_random_uuid(),
  department_id text not null references office.departments(id),
  tool_id text not null,
  trigger text not null check (trigger in ('manual', 'agendado')),
  status text not null check (status in ('ok', 'erro')),
  started_at timestamptz not null,
  finished_at timestamptz not null,
  duration_ms int not null,
  error text,
  metrics_count int not null default 0
);
create index if not exists office_runs_dept on office.runs(department_id, finished_at desc);

-- Toda métrica guarda origem, período de referência, momento da coleta e se é valor real, estimativa ou hipótese.
create table if not exists office.metrics (
  id bigserial primary key,
  run_id uuid not null references office.runs(id),
  department_id text not null references office.departments(id),
  tool_id text not null,
  key text not null,
  label text not null,
  indicator text,
  value numeric,
  text_value text,
  unit text,
  kind text not null default 'real' check (kind in ('real', 'estimativa', 'hipotese')),
  source text not null,
  period_start timestamptz,
  period_end timestamptz,
  collected_at timestamptz not null
);
create index if not exists office_metrics_latest on office.metrics(department_id, key, id desc);

-- Builds que chegaram a rodar em produção (registrados pelo próprio servidor) e batimento do agendador.
create table if not exists office.builds (
  commit text not null,
  built_at timestamptz not null,
  context text,
  first_seen_at timestamptz not null default now(),
  primary key (commit, built_at)
);
create table if not exists office.heartbeats (
  name text primary key,
  last_at timestamptz not null,
  beats bigint not null default 1
);

insert into office.agent_tools (department_id, tool_id) values
  ('diretoria', 'banco.contas'), ('diretoria', 'office.decisoes'),
  ('operacoes', 'banco.saude'), ('operacoes', 'banco.fila'), ('operacoes', 'sistema.agendador'),
  ('finops', 'banco.tamanho'), ('finops', 'banco.ia'), ('finops', 'build.deploys'),
  ('engenharia', 'build.versao'), ('engenharia', 'banco.migracoes'), ('engenharia', 'github.repositorio'),
  ('orquestracao', 'office.operacao')
on conflict do nothing;

update office.departments set indicators = '["Decisões pendentes", "Tarefas atrasadas", "Tarefas bloqueadas", "Contas", "Contas ativas", "Lista de espera", "Receita"]' where id = 'diretoria';
update office.departments set indicators = '["Saúde da API", "Fila de processamento", "Última execução do agendador", "Disponibilidade externa", "Incidentes", "Backup"]' where id = 'operacoes';
update office.departments set indicators = '["Uso do banco", "Arquivos armazenados", "Uso de IA no mês", "Deploys no mês", "Créditos de deploy", "Custo mensal por serviço"]' where id = 'finops';
update office.departments set indicators = '["Versão em produção", "Migrações aplicadas", "Commits", "PRs e issues abertos", "Bugs abertos", "Testes automatizados"]' where id = 'engenharia';
update office.departments set indicators = '["Tarefas abertas", "Coletas executadas", "Coletas com falha", "Ciclos executados"]' where id = 'orquestracao';
update office.departments set sources_note = 'Tamanho do banco, arquivos e uso de IA vêm do banco. Deploys são contados pelo próprio servidor. A API da Netlify não é usada: o token pessoal dela dá acesso total à conta. Consumo do Neon indisponível no plano gratuito.' where id = 'finops';
update office.departments set sources_note = 'Versão e migrações vêm do próprio servidor. Commits, PRs e issues dependem de um token do GitHub só de leitura, restrito a este repositório. Sem CI no repositório.' where id = 'engenharia';
