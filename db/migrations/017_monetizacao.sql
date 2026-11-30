-- Interesse no Pro ("Avise-me quando abrir") e teste do Pro como origem de plano.
create table if not exists pro_interest (
  user_id uuid primary key references users(id) on delete cascade,
  origem text not null default 'plano',
  created_at timestamptz not null default now()
);
alter table users drop constraint if exists users_plan_source_check;
alter table users add constraint users_plan_source_check check (plan_source in ('manual','asaas','fundador','trial'));
