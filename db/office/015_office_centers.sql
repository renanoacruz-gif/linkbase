-- LinkBase Office — 2ª onda: Centro Financeiro (lançamentos do CEO), Roadmap de Desenvolvimento e status atestado de Segurança.
-- Tudo no schema office. Nenhuma tabela do LinkBase é alterada.

-- Centro Financeiro: lançamento não é editado nem apagado; para corrigir, anula-se e lança-se de novo.
-- Valor real exige evidência (nota, fatura, comprovante). Estimativa e hipótese ficam marcadas como tal.
create table if not exists office.ledger (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('receita', 'despesa')),
  nature text not null check (nature in ('real', 'estimativa', 'hipotese')),
  category text not null,
  description text not null,
  amount_cents bigint not null check (amount_cents > 0),
  occurred_on date not null,
  recurring boolean not null default false,
  evidence text,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  void_reason text,
  check (nature <> 'real' or evidence is not null)
);
create index if not exists office_ledger_date on office.ledger(occurred_on) where voided_at is null;

create or replace function office.ledger_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'office.ledger: lançamento não é apagado; anule.'; end if;
  if old.voided_at is not null or new.voided_at is null or new.void_reason is null
     or (to_jsonb(new) - 'voided_at' - 'void_reason') <> (to_jsonb(old) - 'voided_at' - 'void_reason') then
    raise exception 'office.ledger: só é permitido anular um lançamento ativo.';
  end if;
  return new;
end $$;
create or replace trigger ledger_guard before update or delete on office.ledger for each row execute function office.ledger_guard();

-- Roadmap: funcionalidades existentes, planejadas, em desenvolvimento e concluídas; bugs e dívida técnica no mesmo quadro.
create table if not exists office.roadmap (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('funcionalidade', 'melhoria', 'bug', 'divida')),
  title text not null,
  description text,
  status text not null default 'planejada' check (status in ('planejada', 'em_desenvolvimento', 'concluida', 'existente', 'descartada')),
  target_on date,
  task_id uuid references office.tasks(id),
  evidence text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  concluded_at timestamptz,
  check (status <> 'concluida' or evidence is not null)
);
create index if not exists office_roadmap_status on office.roadmap(status, updated_at desc);

-- Segurança: o registro da auditoria continua isolado. Aqui fica só o status que o CEO atesta, sem detalhe técnico. Somente inserção.
create table if not exists office.attestations (
  id uuid primary key default gen_random_uuid(),
  posture text not null check (posture in ('adequada', 'atencao', 'critica')),
  summary text not null,
  open_critical int not null default 0 check (open_critical >= 0),
  open_high int not null default 0 check (open_high >= 0),
  open_other int not null default 0 check (open_other >= 0),
  last_audit_on date,
  next_review_on date,
  reference text not null,
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create or replace trigger attestations_append_only before update or delete on office.attestations for each row execute function office.append_only();

insert into office.agent_tools (department_id, tool_id) values
  ('financeiro', 'office.financeiro'), ('engenharia', 'office.roadmap'), ('seguranca', 'office.atestado')
on conflict do nothing;

update office.departments set wave = 1, indicators = '["Receita no mês", "Despesa no mês", "Resultado no mês", "Custos recorrentes", "Resultado acumulado"]',
  sources_note = 'Lançamentos feitos por você no Centro Financeiro. Valor real exige evidência; estimativa e hipótese aparecem marcadas. Sem integração de cobrança, receita só existe se for lançada.'
  where id = 'financeiro';
update office.departments set indicators = '["Versão em produção", "Migrações aplicadas", "Roadmap", "Bugs abertos", "Commits", "PRs e issues abertos", "Testes automatizados"]' where id = 'engenharia';
update office.departments set wave = 1, indicators = '["Postura atestada", "Achados abertos por criticidade", "Data do último ciclo de auditoria", "Entradas no Office", "Códigos do segundo fator recusados", "Tentativas de acesso de outras contas"]',
  sources_note = 'Postura, contagem de achados e data da auditoria vêm do atestado que você registra no Centro de Segurança. O registro da auditoria continua isolado e o Office não o lê. Entradas e tentativas vêm do registro de atividades do próprio Office.'
  where id = 'seguranca';
