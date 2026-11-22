-- LinkBase Office (Fase 5 — prestação de contas): ciclo de 72 h, relatório por departamento e Reunião de Diretoria.

-- O ciclo de prestação de contas usa a mesma tabela dos ciclos de coleta (kind = 'prestacao'), com o período que ele cobre.
alter table office.cycles add column if not exists period_start timestamptz;
alter table office.cycles add column if not exists period_end timestamptz;
alter table office.cycles add column if not exists summary jsonb;

-- Configuração do Office mantida pelo criador (início e intervalo do ciclo, retenção).
create table if not exists office.settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- Um relatório por departamento e ciclo. O conteúdo é o retrato do momento da geração e não é reescrito.
create table if not exists office.reports (
  id uuid primary key default gen_random_uuid(),
  cycle_id uuid not null references office.cycles(id),
  department_id text not null references office.departments(id),
  status text not null check (status in ('completo', 'parcial', 'sem_dados')),
  content jsonb not null,
  generated_at timestamptz not null default now(),
  unique (cycle_id, department_id)
);
create index if not exists office_reports_dept on office.reports(department_id, generated_at desc);

-- Perguntas e encaminhamentos do CEO durante a reunião.
create table if not exists office.meeting_notes (
  id uuid primary key default gen_random_uuid(),
  cycle_id uuid not null references office.cycles(id),
  department_id text references office.departments(id),
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists office_notes_cycle on office.meeting_notes(cycle_id, created_at);

update office.departments set indicators = '["Entradas no Office", "Códigos do segundo fator recusados", "Tentativas de acesso de outras contas", "Data do último ciclo de auditoria", "Achados abertos por criticidade"]',
  sources_note = 'Entradas, códigos recusados e tentativas de outras contas vêm do registro de atividades do próprio Office. O registro da auditoria de segurança é isolado por decisão do CEO e não é lido aqui.' where id = 'seguranca';
