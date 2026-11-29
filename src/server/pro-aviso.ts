import { appBaseUrl } from "../lib/app-url";
import { sql } from "./db";
import { emailEnabled, sendEmail } from "./access";

// Aviso único de "o Pro abriu" para quem tocou em "Avise-me". Só o administrador dispara, e só com confirmação explícita.
// Lote pequeno (o plano grátis do Resend permite 100 e-mails/dia); notified_at é gravado ANTES do envio para nunca duplicar, e desfeito se o envio falhar.
const BATCH = 20;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const FONT = "'Space Grotesk',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function proAvisoEmail(origin: string) {
  const subject = "O plano Pro do LinkBase abriu";
  const lead = "Você pediu para ser avisado: o plano Pro do LinkBase já está disponível. Seus itens, notas e coleções continuam exatamente como estão; o Pro libera itens ilimitados, capturas completas, várias abas de uma vez e mais espaço para arquivos.";
  const link = esc(`${origin}/configuracoes`);
  const why = "Você recebe este único aviso porque tocou em “Avise-me quando abrir” no LinkBase. Não enviaremos outros e-mails sobre isso.";
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#070708;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#070708;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
<tr><td style="padding:0 4px 20px;font-family:${FONT};font-size:18px;font-weight:700;color:#FFFFFF;"><span style="display:inline-block;width:14px;height:14px;background:#C6FF00;border-radius:4px;vertical-align:-1px;margin-right:8px;"></span>LinkBase</td></tr>
<tr><td style="background:#141617;border:1px solid #252A27;border-radius:16px;padding:32px 28px;font-family:${FONT};">
<p style="margin:0 0 10px;font-size:12px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#C6FF00;">Aviso</p>
<h1 style="margin:0 0 14px;font-size:26px;line-height:1.2;font-weight:700;color:#FFFFFF;">O Pro abriu</h1>
<p style="margin:0 0 24px;font-size:16px;line-height:1.55;color:#D8E6DF;">${esc(lead)}</p>
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#C6FF00;border-radius:12px;"><a href="${link}" style="display:inline-block;padding:14px 26px;font-family:${FONT};font-size:16px;font-weight:700;color:#0B0F0D;text-decoration:none;">Ver planos</a></td></tr></table>
<p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:#8A918E;">${esc(why)}</p>
</td></tr>
<tr><td style="padding:18px 4px 0;font-family:${FONT};font-size:12px;color:#8A918E;">LinkBase · <a href="${esc(origin)}" style="color:#8A918E;">${esc(origin.replace(/^https?:\/\//, ""))}</a> · <a href="${esc(origin)}/privacidade" style="color:#8A918E;">Privacidade</a></td></tr>
</table></td></tr></table></body></html>`;
  const text = `${subject}\n\n${lead}\n\nVer planos: ${origin}/configuracoes\n\n${why}\n\nLinkBase · ${origin}\n`;
  return { subject, html, text };
}

// confirmar=false: só conta quem receberia. confirmar=true: envia até BATCH e devolve quantos ainda faltam.
export async function sendProAviso(reqOrigin: string, confirmar: boolean) {
  const [{ n }] = await sql`select count(*)::int as n from pro_interest where notified_at is null`;
  if (!confirmar) return { pendentes: n as number, enviados: 0, falhas: 0, restantes: n as number, enviou: false, email_configurado: emailEnabled() };
  if (!emailEnabled()) return { pendentes: n as number, enviados: 0, falhas: 0, restantes: n as number, enviou: false, email_configurado: false };
  const origin = appBaseUrl(process.env, reqOrigin);
  const m = proAvisoEmail(origin);
  const rows = await sql`select p.user_id, u.email from pro_interest p join users u on u.id = p.user_id where p.notified_at is null order by p.created_at limit ${BATCH}`;
  let enviados = 0, falhas = 0;
  for (const r of rows) {
    const [claimed] = await sql`update pro_interest set notified_at = now() where user_id = ${r.user_id} and notified_at is null returning user_id`;
    if (!claimed) continue;
    try {
      await sendEmail(r.email, m.subject, m.html, m.text);
      enviados++;
    } catch (e) {
      falhas++;
      await sql`update pro_interest set notified_at = null where user_id = ${r.user_id}`;
      console.error("[pro-aviso] não enviado:", (e as Error).message);
    }
  }
  return { pendentes: n as number, enviados, falhas, restantes: (n as number) - enviados, enviou: true, email_configurado: true };
}
