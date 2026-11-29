-- Lista de espera: WhatsApp opcional para o envio do convite, só com consentimento explícito (LGPD, art. 5º, XII).
-- O número é apagado quando a pessoa cria a conta (rotina /api/cron) ou quando o administrador remove o pedido.
alter table waitlist add column if not exists whatsapp text;
alter table waitlist add column if not exists whatsapp_consent_at timestamptz;
