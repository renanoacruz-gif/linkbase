-- LinkBase — schema inicial
create extension if not exists pg_trgm;

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text,
  password_hash text not null,
  created_at timestamptz not null default now()
);

create table if not exists sessions (
  id text primary key,                      -- sha256 do token (o token nunca é salvo)
  user_id uuid not null references users(id) on delete cascade,
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists sessions_user on sessions(user_id);

create table if not exists files (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  mime text,
  size int not null,
  data bytea not null,
  text_content text,
  created_at timestamptz not null default now()
);

create table if not exists items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  seq int not null,
  client_id text,
  kind text not null default 'link',                -- link | note | file
  url text,
  url_normalized text,
  domain text,
  title text,
  summary text,
  what_it_does text,
  use_cases text,
  how_to_use text,
  content_type text,
  categories text[] not null default '{}',
  subcategory text,
  tags text[] not null default '{}',
  pricing text not null default 'desconhecido',
  open_source text not null default 'nao_verificado',
  platforms text[] not null default '{}',
  install text[] not null default '{}',
  requirements text,
  details jsonb not null default '{}',
  meta jsonb not null default '{}',
  content_text text,
  content_hash text,
  link_status text not null default 'pendente',
  http_status int,
  final_url text,
  analysis_status text not null default 'pendente',
  analysis_source text,
  analysis_error text,
  completeness text not null default 'completo',     -- completo | incompleto | verificado
  personal_status text not null default 'salvo',
  favorite boolean not null default false,
  priority int not null default 0,
  notes text,
  decision text,
  is_private boolean not null default false,
  source text,
  source_ref text,
  import_batch_id uuid,
  file_id uuid references files(id) on delete set null,
  added_at timestamptz not null default now(),
  analyzed_at timestamptz,
  last_checked_at timestamptz,
  embedding real[],
  embedding_model text,
  search_doc tsvector,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists items_seq on items(user_id, seq);
create unique index if not exists items_client on items(user_id, client_id) where client_id is not null;
create index if not exists items_user_upd on items(user_id, updated_at);
create index if not exists items_url on items(user_id, url_normalized);
create index if not exists items_search on items using gin(search_doc);
create index if not exists items_title_trgm on items using gin(lower(coalesce(title,'')) gin_trgm_ops);
create index if not exists items_tags on items using gin(tags);
create index if not exists items_cats on items using gin(categories);

create table if not exists item_history (
  id bigserial primary key,
  item_id uuid not null references items(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  reason text not null,
  snapshot jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists item_history_item on item_history(item_id, created_at desc);

create table if not exists relations (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  a uuid not null references items(id) on delete cascade,
  b uuid not null references items(id) on delete cascade,
  type text not null,               -- duplicata | alternativa | alternativa_gratuita | complementa | guia_de | documentacao_de | semelhante
  score real not null default 0,
  reason text,
  source text not null default 'regras',
  status text not null default 'sugerida',   -- sugerida | confirmada | rejeitada
  created_at timestamptz not null default now(),
  unique (user_id, a, b, type)
);
create index if not exists relations_a on relations(a);
create index if not exists relations_b on relations(b);

create table if not exists collections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  description text,
  icon text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create table if not exists collection_items (
  collection_id uuid not null references collections(id) on delete cascade,
  item_id uuid not null references items(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (collection_id, item_id)
);

create table if not exists projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  description text,
  status text not null default 'ativo',      -- ativo | pausado | concluido | ideia
  stack text[] not null default '{}',
  keywords text[] not null default '{}',
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create table if not exists project_items (
  project_id uuid not null references projects(id) on delete cascade,
  item_id uuid not null references items(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  purpose text,
  status text not null default 'sugerida',   -- sugerida | aceita | rejeitada
  reason text,
  score real not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (project_id, item_id)
);

create table if not exists prompts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  title text not null,
  objective text,
  tool text,
  context text,
  applications text,
  tags text[] not null default '{}',
  item_id uuid references items(id) on delete set null,
  favorite boolean not null default false,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create table if not exists prompt_versions (
  id bigserial primary key,
  prompt_id uuid not null references prompts(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  n int not null,
  body text not null,
  note text,
  created_at timestamptz not null default now(),
  unique (prompt_id, n)
);

create table if not exists import_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  source text not null,
  label text,
  declared_total int,
  report jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists jobs (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  item_id uuid references items(id) on delete cascade,
  type text not null,                 -- analyze | check | embed
  status text not null default 'queued',
  attempts int not null default 0,
  run_after timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists jobs_queue on jobs(status, run_after);
create index if not exists jobs_user on jobs(user_id, status);

create table if not exists settings (
  user_id uuid primary key references users(id) on delete cascade,
  data jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

create table if not exists ai_providers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  kind text not null,                 -- openai | anthropic | gemini | groq | ollama | compatible
  label text,
  base_url text,
  model text,
  embed_model text,
  api_key_enc text,
  enabled boolean not null default true,
  priority int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists ai_usage (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  provider text not null,
  model text,
  purpose text,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  est_cost_usd numeric(12,6) not null default 0,
  cached boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists ai_usage_user on ai_usage(user_id, created_at);

create table if not exists ai_cache (
  key text primary key,
  user_id uuid not null references users(id) on delete cascade,
  response jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  title text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists messages (
  id bigserial primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  role text not null,
  content text not null,
  citations jsonb not null default '[]',
  meta jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists sync_conflicts (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  entity text not null,
  entity_id uuid not null,
  local jsonb not null,
  remote jsonb not null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create table if not exists push_subscriptions (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  endpoint text not null unique,
  keys jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists rate_limits (
  key text primary key,
  count int not null,
  window_start timestamptz not null
);
