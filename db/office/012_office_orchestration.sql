-- LinkBase Office (Fase 4 — orquestração): ciclos idempotentes com etapas retomáveis e achados do orquestrador.

-- Um ciclo por janela: a chave única impede ciclo duplicado quando o agendador (ou o CEO) dispara duas vezes.
create table if not exists office.cycles (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'coleta' check (kind in ('coleta', 'prestacao')),
  window_key text not null,
  trigger text not null check (trigger in ('manual', 'agendado')),
  status text not null default 'em_andamento' check (status in ('em_andamento', 'completo', 'parcial')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (kind, window_key)
);
create index if not exists office_cycles_started on office.cycles(started_at desc);

-- Uma etapa por agente e ferramenta. Tentativas, espera entre tentativas e trava com validade permitem retomar o que foi interrompido.
create table if not exists office.cycle_steps (
  id uuid primary key default gen_random_uuid(),
  cycle_id uuid not null references office.cycles(id),
  department_id text not null references office.departments(id),
  tool_id text not null,
  status text not null default 'pendente' check (status in ('pendente', 'executando', 'ok', 'erro', 'nao_conectado', 'negado')),
  attempts int not null default 0,
  run_after timestamptz not null default now(),
  locked_until timestamptz,
  last_error text,
  run_id uuid references office.runs(id),
  finished_at timestamptz,
  unique (cycle_id, department_id, tool_id)
);
create index if not exists office_steps_queue on office.cycle_steps(status, run_after);

-- Achados: pendências cobradas, falhas e inconsistências. Abrem e fecham sozinhos conforme a condição existe ou deixa de existir.
create table if not exists office.findings (
  id uuid primary key default gen_random_uuid(),
  fingerprint text not null,
  kind text not null,
  severity text not null check (severity in ('info', 'atencao', 'critico')),
  department_id text references office.departments(id),
  task_id uuid references office.tasks(id),
  title text not null,
  detail text not null,
  status text not null default 'aberto' check (status in ('aberto', 'resolvido')),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  resolved_at timestamptz
);
create unique index if not exists office_findings_open on office.findings(fingerprint) where status = 'aberto';
create index if not exists office_findings_status on office.findings(status, first_seen_at desc);

update office.departments set sources_note = 'Fila e agendador existem. O motor de ciclos coleta a cada execução do agendador e cobra pendências. O ciclo de prestação de contas entra na Fase 5.' where id = 'orquestracao';
update office.departments set indicators = '["Tarefas abertas", "Coletas executadas", "Coletas com falha", "Ciclos executados", "Pendências cobradas"]' where id = 'orquestracao';
