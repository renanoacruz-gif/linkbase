-- Contadores mensais por conta (ex.: capturas completas do plano Grátis). period = 'AAAA-MM' em UTC.
create table if not exists usage_counters (
  user_id uuid not null references users(id) on delete cascade,
  key text not null,
  period text not null,
  n int not null default 0,
  primary key (user_id, key, period)
);
