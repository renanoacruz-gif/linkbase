import { appBaseUrl } from "../lib/app-url";
import { emailEnabled, sendEmail } from "./access";

// E-mail de convite na identidade do LinkBase (tema escuro, destaque lima). Tabelas e estilos inline: é o que os clientes de e-mail aceitam.
// Fontes da marca não carregam em e-mail; a pilha cai em fontes do sistema.
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const FONT = "'Space Grotesk',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export type Reminder = "first" | "last";

export function inviteEmail(o: { link: string; days: number; origin: string; requested: boolean; reminder?: Reminder }) {
  const subject = o.reminder === "last" ? "Último aviso: seu acesso ao LinkBase expira em breve" : o.reminder ? "Seu acesso ao LinkBase está reservado" : o.requested ? "Seu acesso ao LinkBase foi liberado" : "Você foi convidado para o LinkBase";
  const lead = o.reminder === "last"
    ? "Este é o último lembrete: o link do seu convite expira em breve e, depois disso, será preciso pedir outro. Crie sua conta pelo botão abaixo."
    : o.reminder
      ? "Seu acesso ao LinkBase, a biblioteca pessoal para guardar e reencontrar links, notas e prompts, continua reservado. Crie sua conta pelo botão abaixo."
      : o.requested
        ? "Você pediu acesso ao LinkBase, a biblioteca pessoal para guardar e reencontrar links, notas e prompts. Crie sua conta pelo botão abaixo."
        : "Você recebeu um convite para o LinkBase, a biblioteca pessoal para guardar e reencontrar links, notas e prompts.";
  const eyebrow = o.reminder === "last" ? "Último aviso" : o.reminder ? "Lembrete" : "Convite";
  const heading = o.reminder === "last" ? "Seu convite expira em breve" : o.reminder ? "Seu acesso está reservado" : o.requested ? "Seu acesso foi liberado" : "Você foi convidado";
  const validity = `O link vale por ${o.days} ${o.days === 1 ? "dia" : "dias"}, funciona uma única vez e só aceita este e-mail. ${o.reminder === "last" ? "Não enviaremos outros lembretes. " : o.reminder ? "Enviaremos no máximo mais um lembrete. " : ""}Se você não pediu, ignore esta mensagem.`;
  const link = esc(o.link);
  const privacy = esc(`${o.origin}/privacidade`);
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#070708;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#070708;">Crie sua conta pelo link. ${esc(validity)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#070708;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
<tr><td style="padding:0 4px 20px;font-family:${FONT};font-size:18px;font-weight:700;letter-spacing:-0.01em;color:#FFFFFF;"><span style="display:inline-block;width:14px;height:14px;background:#C6FF00;border-radius:4px;vertical-align:-1px;margin-right:8px;"></span>LinkBase</td></tr>
<tr><td style="background:#141617;border:1px solid #252A27;border-radius:16px;padding:32px 28px;font-family:${FONT};">
<p style="margin:0 0 10px;font-size:12px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#C6FF00;">${esc(eyebrow)}</p>
<h1 style="margin:0 0 14px;font-size:26px;line-height:1.2;font-weight:700;letter-spacing:-0.02em;color:#FFFFFF;">${esc(heading)}</h1>
<p style="margin:0 0 24px;font-size:16px;line-height:1.55;color:#D8E6DF;">${esc(lead)}</p>
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#C6FF00;border-radius:12px;"><a href="${link}" style="display:inline-block;padding:14px 26px;font-family:${FONT};font-size:16px;font-weight:700;color:#0B0F0D;text-decoration:none;">Criar minha conta</a></td></tr></table>
<p style="margin:24px 0 6px;font-size:13px;line-height:1.5;color:#8A918E;">Se o botão não abrir, copie este endereço no navegador:</p>
<p style="margin:0 0 20px;font-size:13px;line-height:1.5;word-break:break-all;"><a href="${link}" style="color:#C6FF00;text-decoration:underline;">${link}</a></p>
<p style="margin:0;font-size:13px;line-height:1.5;color:#8A918E;">${esc(validity)}</p>
</td></tr>
<tr><td style="padding:18px 4px 0;font-family:${FONT};font-size:12px;line-height:1.5;color:#8A918E;">LinkBase · <a href="${esc(o.origin)}" style="color:#8A918E;">${esc(o.origin.replace(/^https?:\/\//, ""))}</a> · <a href="${privacy}" style="color:#8A918E;">Privacidade</a></td></tr>
</table></td></tr></table></body></html>`;
  const text = `${subject}\n\n${lead}\n\nCriar minha conta: ${o.link}\n\n${validity}\n\nLinkBase · ${o.origin}\nPrivacidade: ${o.origin}/privacidade\n`;
  return { subject, html, text };
}

// Envia o convite quando o e-mail está configurado. Nunca derruba a criação do convite: devolve se saiu ou não.
export async function sendInviteEmail(to: string, token: string, days: number, requested: boolean, reqOrigin: string, reminder?: Reminder): Promise<boolean> {
  if (!emailEnabled()) return false;
  const origin = appBaseUrl(process.env, reqOrigin);
  const m = inviteEmail({ link: `${origin}/login?convite=${token}`, days, origin, requested, reminder });
  try {
    await sendEmail(to, m.subject, m.html, m.text);
    return true;
  } catch (e) {
    console.error("[convite] e-mail não enviado:", (e as Error).message);
    return false;
  }
}
