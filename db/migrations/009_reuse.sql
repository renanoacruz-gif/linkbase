-- Reuso: quando a ficha foi reaberta e quando o item passou pelo resgate semanal.
alter table items add column if not exists last_opened_at timestamptz;
alter table items add column if not exists open_count int not null default 0;
alter table items add column if not exists rescued_at timestamptz;
