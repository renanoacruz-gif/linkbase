-- Lembretes do convite da lista de espera: no máximo 2 (dia 3 e dia 6), controlados pelo agendador (/api/cron).
alter table waitlist add column if not exists reminder_count int not null default 0;
alter table waitlist add column if not exists reminded_at timestamptz;
