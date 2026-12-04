import { sql } from "./db";
import { newToken, sha, emailEnabled } from "./access";
import { sendInviteEmail, type Reminder } from "./invite-email";

// Lembretes do convite da lista de espera: no máximo 2 por pessoa (dia 3 e dia 6 depois do convite, que vale 7 dias).
// Só para convite ainda válido e sem conta criada; revogar o convite encerra os lembretes. O token do convite é guardado só em hash,
// então cada lembrete cria um convite novo para o mesmo e-mail, com o mesmo autor e a mesma data de expiração (não estende a validade) e sem revogar o anterior.
// Revogar qualquer convite desse ciclo na Central revoga também os demais ainda não usados (rota admin/invites/:id/revoke).
// Lote pequeno por execução: o plano grátis do Resend permite 100 e-mails por dia.
const BATCH = 20;
// Teto de lembretes em 24 horas corridas (janela móvel: respeita o teto em qualquer recorte de dia do provedor), deixando folga
// para convites, confirmação de cadastro e redefinição de senha. O que passar do teto fica para a próxima execução, mais antigos primeiro.
export function reminderDailyMax(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.INVITE_REMINDER_DAILY_MAX);
  return Number.isInteger(n) && n >= 0 ? n : 60;
}

export async function sendInviteReminders(reqOrigin: string): Promise<number> {
  if (!emailEnabled()) return 0;
  // Lembretes que saíram nas últimas 24 horas: convites para e-mail da lista de espera que não são o convite-base atual dele.
  // Conta para cima de propósito (inclui convite avulso ou "Novo convite" para esse e-mail), nunca para baixo; lembrete que falhou é apagado e não conta.
  const [{ n: recent }] = await sql`select count(*)::int as n from invites i
    where i.created_at > now() - interval '24 hours'
      and exists (select 1 from waitlist w where w.email = i.email and w.invite_id is not null and w.invite_id <> i.id)`;
  const limit = Math.min(BATCH, reminderDailyMax() - recent);
  if (limit <= 0) return 0;
  // Linhas tipadas: kind é Reminder, o que sendInviteEmail aceita. O TypeScript não lê o SQL: ao mudar o "case" abaixo, mantenha só 'first' e 'last'.
  const due = await sql<{ id: string; email: string; invite_id: string; n: number; expires_at: Date; created_by: string | null; kind: Reminder }[]>`
    select w.id, w.email, w.invite_id, w.reminder_count as n, i.expires_at, i.created_by,
           case when w.invited_at <= now() - interval '6 days' then 'last' else 'first' end as kind
    from waitlist w join invites i on i.id = w.invite_id
    where w.invited_at is not null and i.used_at is null and i.revoked_at is null and i.expires_at > now()
      and ((w.reminder_count = 0 and w.invited_at <= now() - interval '3 days') or (w.reminder_count = 1 and w.invited_at <= now() - interval '6 days'))
      and not exists (select 1 from users u where u.email = w.email)
    order by w.invited_at limit ${limit}`;
  let sent = 0;
  for (const w of due) {
    const [claimed] = await sql`update waitlist set reminder_count = ${w.kind === "last" ? 2 : w.n + 1}, reminded_at = now() where id = ${w.id} and reminder_count = ${w.n} returning id`;
    if (!claimed) continue; // outra execução já cuidou deste pedido
    const token = newToken();
    // Só cria se o convite-base não foi revogado entre a seleção e aqui (a revogação pela Central derruba o ciclo inteiro).
    // A expiração é copiada no próprio banco: passando pelo JavaScript ela perderia os microssegundos e deixaria de casar com a do convite-base.
    const [inv] = await sql`insert into invites (token_hash, email, created_by, expires_at)
      select ${sha(token)}, ${w.email}, b.created_by, b.expires_at from invites b where b.id = ${w.invite_id} and b.revoked_at is null returning id`;
    if (!inv) continue;
    const days = Math.max(1, Math.ceil((new Date(w.expires_at).getTime() - Date.now()) / 86400000));
    if (await sendInviteEmail(w.email, token, days, true, reqOrigin, w.kind)) { sent++; continue; }
    await sql`delete from invites where id = ${inv.id}`; // não saiu: desfaz para tentar de novo na próxima execução
    await sql`update waitlist set reminder_count = ${w.n}, reminded_at = null where id = ${w.id}`;
  }
  return sent;
}
