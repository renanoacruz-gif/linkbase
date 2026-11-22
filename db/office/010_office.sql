-- LinkBase Office (Fase 2 — fundação): módulo administrativo em schema próprio, separado dos dados dos usuários.
create schema if not exists office;

-- Segundo fator do criador (TOTP, RFC 6238). Segredo cifrado com APP_SECRET; last_step impede reuso do código.
-- failed_count e locked_until bloqueiam o Office depois de códigos errados em sequência.
create table if not exists office.mfa (
  user_id uuid primary key references public.users(id) on delete cascade,
  secret_enc text not null,
  confirmed_at timestamptz,
  last_step bigint not null default 0,
  failed_count int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now()
);
-- Uma única linha: o Office fica preso à conta que ativou o segundo fator. Nenhuma outra conta consegue ativar o dela.
create unique index if not exists office_mfa_single on office.mfa ((true));

-- Sessão elevada: o Office só abre para uma sessão que passou pelo segundo fator, por tempo curto.
create table if not exists office.elevations (
  session_id text primary key references public.sessions(id) on delete cascade,
  expires_at timestamptz not null
);

create table if not exists office.departments (
  id text primary key,
  ord int not null,
  name text not null,
  agent_name text not null,
  agent_role text not null,
  mission text not null,
  responsibilities jsonb not null default '[]'::jsonb,
  indicators jsonb not null default '[]'::jsonb,
  limits text not null,
  sources_note text not null,
  wave int not null default 2          -- 1 = primeiras salas a receber coletores (Fase 3)
);

create sequence if not exists office.task_seq;

create table if not exists office.tasks (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default ('LB-' || lpad(nextval('office.task_seq')::text, 4, '0')),
  department_id text not null references office.departments(id),
  title text not null,
  description text,
  objective text,
  priority text not null default 'media' check (priority in ('critica', 'alta', 'media', 'baixa')),
  level int not null default 1 check (level between 1 and 3),   -- nível de autonomia: 1 baixo risco, 2 aprovação, 3 crítico
  status text not null default 'backlog' check (status in ('backlog', 'planejada', 'autorizada', 'em_execucao', 'em_validacao', 'concluida', 'bloqueada', 'cancelada', 'falha')),
  resume_status text,                  -- estado anterior ao bloqueio (único retorno permitido)
  due_at timestamptz,
  next_action text,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists office_tasks_dept on office.tasks(department_id, status);
create index if not exists office_tasks_status on office.tasks(status);

create table if not exists office.task_deps (
  task_id uuid not null references office.tasks(id),
  depends_on uuid not null references office.tasks(id),
  created_at timestamptz not null default now(),
  primary key (task_id, depends_on),
  check (task_id <> depends_on)
);

create table if not exists office.task_evidence (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references office.tasks(id),
  kind text not null check (kind in ('link', 'registro', 'nota')),
  ref text not null,
  note text,
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists office_evidence_task on office.task_evidence(task_id);

-- Trilha de auditoria: só inserção, com hash encadeado (cada linha assina a anterior).
create table if not exists office.audit_log (
  id bigserial primary key,
  at timestamptz not null,
  actor_kind text not null check (actor_kind in ('ceo', 'agente', 'sistema')),
  actor text not null,
  action text not null,
  tool text,
  task_id uuid references office.tasks(id),
  target text,
  result text not null check (result in ('ok', 'negado', 'erro')),
  evidence text,
  detail jsonb not null default '{}'::jsonb,
  prev_hash text,
  hash text not null
);
create index if not exists office_audit_task on office.audit_log(task_id, id);

create or replace function office.append_only() returns trigger language plpgsql as $$
begin
  raise exception 'office.%: registro somente de inserção.', tg_table_name;
end $$;
create or replace trigger audit_append_only before update or delete on office.audit_log for each row execute function office.append_only();
create or replace trigger audit_no_truncate before truncate on office.audit_log for each statement execute function office.append_only();
create or replace trigger evidence_append_only before update or delete on office.task_evidence for each row execute function office.append_only();

insert into office.departments (id, ord, name, agent_name, agent_role, mission, responsibilities, indicators, limits, sources_note, wave) values
('diretoria', 1, 'Diretoria Executiva', 'CEO Office', 'Gabinete do diretor executivo',
 'Consolidar a visão da empresa e levar ao CEO o que depende da decisão dele.',
 '["Consolidar resultados dos departamentos", "Acompanhar crescimento, custos e receitas", "Identificar riscos estratégicos", "Monitorar tarefas delegadas", "Encaminhar decisões para aprovação"]',
 '["Decisões pendentes", "Tarefas atrasadas", "Tarefas bloqueadas"]',
 'Não decide pelo CEO. Toda aprovação é feita por ele, com segundo fator.',
 'Tarefas e decisões do próprio Office.', 1),
('marketing', 2, 'Marketing & Growth', 'Agente Growth', 'Diretor de Marketing',
 'Crescimento e posicionamento do LinkBase.',
 '["Analisar aquisição e canais de tráfego", "Avaliar conversão das páginas de entrada", "Identificar oportunidades de SEO", "Propor campanhas", "Monitorar concorrentes com fontes verificáveis"]',
 '["Visitantes", "Cadastros", "Conversão", "CAC", "Canais de aquisição"]',
 'Publicar conteúdo e executar campanha exigem aprovação (nível 2). Despesa real é nível 3.',
 'Lista de espera (origem e campanha) existe. Visualizações de página dependem da coleta da central de comando. Gasto de anúncio: lançamento manual.', 2),
('vendas', 3, 'Vendas & Monetização', 'Agente Revenue', 'Diretor Comercial',
 'Modelo comercial e geração de receita.',
 '["Analisar possibilidades de monetização", "Acompanhar conversão para planos pagos", "Avaliar precificação", "Acompanhar receita recorrente, cancelamentos e retenção", "Construir projeções rotuladas como hipótese"]',
 '["MRR", "ARR", "Conversão paga", "Churn", "ARPU", "LTV"]',
 'Modificar preço exige aprovação (nível 2). Não presume planos pagos, clientes ou receita.',
 'Plano por conta existe. Receita depende da integração de cobrança (Asaas), que ainda não existe.', 2),
('financeiro', 4, 'Financeiro & Controladoria', 'Agente CFO', 'Diretor Financeiro',
 'Saúde financeira do negócio.',
 '["Controlar receitas e despesas", "Acompanhar fluxo de caixa", "Elaborar orçamento e comparar previsto com realizado", "Monitorar custos recorrentes", "Separar valores reais, estimativas e hipóteses"]',
 '["Receita", "Despesa", "Resultado", "Caixa"]',
 'Pagamentos e despesas reais são nível 3.',
 'Sem fonte automática. Lançamentos manuais entram na Fase 3.', 2),
('finops', 5, 'Custos, Infraestrutura & FinOps', 'Agente FinOps', 'Especialista de Custos',
 'Identificar e otimizar os custos de tecnologia.',
 '["Monitorar hospedagem, banco, storage e APIs externas", "Acompanhar consumo de tokens de IA", "Calcular custo por usuário, operação e serviço", "Apontar redução de despesa sem perder segurança ou disponibilidade"]',
 '["Custo mensal por serviço", "Custo por conta", "Uso do banco", "Créditos de deploy"]',
 'Só leitura. Alterar plano ou serviço contratado é nível 3.',
 'Tamanho do banco e uso de IA existem. Créditos da Netlify dependem de token de leitura. Consumo do Neon indisponível no plano gratuito.', 1),
('engenharia', 6, 'Desenvolvimento & Engenharia', 'Agente Engineering', 'Líder Técnico',
 'Evolução tecnológica do LinkBase.',
 '["Acompanhar backlog e registrar bugs", "Priorizar correções", "Identificar dívida técnica", "Monitorar deploys e versões", "Elaborar planos de implementação", "Acompanhar testes automatizados"]',
 '["Versão em produção", "Deploys", "Bugs abertos", "Migrações aplicadas"]',
 'Alteração técnica exige aprovação (nível 2). Deploy em produção é nível 3.',
 'Migrações aplicadas existem. Commits, PRs e deploys dependem de tokens de leitura do GitHub e da Netlify. Sem CI no repositório.', 1),
('seguranca', 7, 'Segurança, Privacidade & Compliance', 'Agente Security', 'Responsável por Segurança',
 'Departamento independente, com prioridade elevada.',
 '["Registrar incidentes", "Acompanhar a gestão de credenciais", "Avaliar políticas de privacidade e retenção", "Priorizar correções", "Produzir recomendações de proteção de dados"]',
 '["Data do último ciclo de auditoria", "Achados abertos por criticidade", "Incidentes"]',
 'Só análise passiva. Auditoria ativa é nível 3 e roda fora do Office, no mecanismo próprio. Relatórios não trazem detalhe explorável.',
 'O registro de auditoria de segurança é isolado por decisão do CEO. A sala mostra só o status que ele atestar.', 2),
('produto', 8, 'Produto & Experiência do Usuário', 'Agente Product', 'Gerente de Produto',
 'Qualidade e evolução da experiência LinkBase.',
 '["Analisar a jornada e os pontos de abandono", "Avaliar usabilidade e experiência PWA", "Acompanhar pedidos de funcionalidade e feedback", "Priorizar melhorias por impacto e evidência"]',
 '["Uso por recurso", "Retenção", "Origem dos itens", "Reabertura de fichas"]',
 'Alterar funcionalidade exige aprovação (nível 2).',
 'Origem dos itens e reabertura de fichas existem. Uso por função e presença dependem da coleta da central de comando.', 2),
('atendimento', 9, 'Atendimento & Customer Success', 'Agente Success', 'Responsável por Suporte',
 'Experiência depois do cadastro.',
 '["Organizar solicitações de suporte", "Monitorar problemas recorrentes", "Analisar satisfação e retenção", "Elaborar materiais de ajuda", "Sugerir melhorias de onboarding"]',
 '["Solicitações abertas", "Tempo de resposta", "Resolução", "Satisfação"]',
 'Responder a usuários exige aprovação (nível 2).',
 'Sem fonte: a coleta de feedback não está publicada e não há caixa de suporte.', 2),
('dados', 10, 'Dados, Analytics & Inteligência', 'Agente Intelligence', 'Analista de Dados',
 'Transformar dados operacionais em inteligência de negócio.',
 '["Consolidar indicadores dos departamentos", "Validar consistência", "Comparar períodos e detectar anomalias", "Apontar pontos cegos de informação"]',
 '["Métricas com origem identificada", "Pontos cegos"]',
 'Só consultas agregadas autorizadas. Nunca lê conteúdo de usuário.',
 'Herda as fontes das demais salas. Toda métrica terá origem, período e atualização.', 2),
('operacoes', 11, 'Operações & Qualidade', 'Agente Operations', 'Gerente de Operações',
 'Continuidade operacional.',
 '["Monitorar disponibilidade e falhas", "Verificar rotinas operacionais", "Controlar incidentes", "Identificar gargalos", "Acompanhar correções pendentes"]',
 '["Saúde da API", "Fila de processamento", "Última execução do agendador", "Incidentes"]',
 'Só leitura. Não afirma que backup foi feito ou testado sem evidência.',
 'Saúde da API, fila e migrações existem. Disponibilidade externa depende de monitor. Backup: sem evidência.', 1),
('orquestracao', 12, 'Orquestração & Governança de IA', 'Agente Orchestrator', 'Coordenador Geral',
 'Coordenar agentes e departamentos e preparar a prestação de contas.',
 '["Distribuir atividades", "Validar entregas", "Identificar dependências e informações conflitantes", "Cobrar pendências", "Preparar relatórios executivos", "Encaminhar decisões para aprovação"]',
 '["Ciclos executados", "Etapas com falha", "Pendências cobradas"]',
 'Não inventa operação realizada. Nenhum agente amplia as próprias permissões.',
 'Fila e agendador existem. Motor de ciclos entra nas Fases 4 e 5.', 1)
on conflict (id) do nothing;
