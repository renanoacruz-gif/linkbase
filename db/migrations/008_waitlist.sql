-- Lista de espera das páginas públicas: e-mail de quem pediu acesso, origem e campanha.
create table if not exists waitlist (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  source text,
  utm jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  invited_at timestamptz,
  invite_id uuid references invites(id) on delete set null
);
create index if not exists waitlist_created on waitlist(created_at desc);
