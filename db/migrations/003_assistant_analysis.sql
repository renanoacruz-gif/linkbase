-- Análises e imagens enviadas por um assistente externo (token com permissão "analise").
create table if not exists item_images (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references items(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  file_id uuid not null references files(id) on delete cascade,
  caption text,
  position int not null default 0,
  kind text not null default 'outro',          -- print | imagem_da_pagina | diagrama | outro
  origin text not null default 'assistente',   -- assistente | extensao | manual
  source_url text,
  sha256 text not null,
  width int,
  height int,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Mesmo conteúdo no mesmo registro = mesmo anexo (reenviar não duplica).
create unique index if not exists item_images_dedupe on item_images(item_id, sha256);
create index if not exists item_images_item on item_images(item_id, position, created_at);
create index if not exists item_images_user on item_images(user_id);
