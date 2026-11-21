-- Verificação de e-mail no cadastro aberto. Contas existentes ficam verificadas (rodou uma única vez).
alter table users add column if not exists email_verified_at timestamptz;
update users set email_verified_at = created_at where email_verified_at is null;
create table if not exists email_verifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index if not exists email_verifications_user on email_verifications(user_id);
