-- Planos (gratis/pro/fundador). Rebaixar nunca apaga dados; limites são aplicados no servidor.
alter table users add column if not exists plan text not null default 'gratis' check (plan in ('gratis','pro','fundador'));
alter table users add column if not exists plan_expires_at timestamptz;
alter table users add column if not exists plan_source text not null default 'manual' check (plan_source in ('manual','asaas','fundador'));
alter table users add column if not exists external_subscription_id text;
alter table users add column if not exists plan_changed_at timestamptz;
