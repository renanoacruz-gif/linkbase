"use client";
import { useState } from "react";
import { api, toast, useApi } from "@/client/api";
import { Icon } from "@/components/icons";
import { fmtDate } from "@/components/ui";
import { confirmDialog } from "@/components/Shell";

type Overview = {
  invites: { id: string; email: string | null; created_at: string; expires_at: string; used_at: string | null; revoked_at: string | null; used_by_email: string | null }[];
  users: { id: string; email: string; name: string | null; created_at: string; items: number; plan: "gratis" | "pro" | "fundador"; email_verified_at: string | null }[];
  waitlist: { id: string; email: string; source: string | null; utm: Record<string, string>; created_at: string; invited_at: string | null; joined: boolean }[];
  emailReset: boolean;
  office?: boolean;
};
const SOURCE: Record<string, string> = { conheca: "página inicial", "lp-whatsapp": "anúncio WhatsApp", "lp-abas": "anúncio abas", "lp-prompts": "anúncio prompts", "lp-estudos": "anúncio estudos", "lp-ferramentas": "anúncio ferramentas" };

const state = (i: Overview["invites"][number]) => (i.used_at ? "usado" : i.revoked_at ? "revogado" : new Date(i.expires_at) < new Date() ? "expirado" : "pendente");

function LinkBox({ title, link, wa }: { title: string; link: string; wa?: string }) {
  return (
    <div className="notice" style={{ display: "block", marginTop: 10 }}>
      <b>{title}</b>
      <div className="row-gap" style={{ marginTop: 8 }}>
        <input className="input" readOnly value={link} aria-label={title} style={{ flex: 1, minWidth: 220 }} onFocus={(e) => e.currentTarget.select()} />
        <button className="btn sm" onClick={() => navigator.clipboard.writeText(link).then(() => toast("Link copiado."), () => toast("Não foi possível copiar. Selecione e copie manualmente.", { error: true }))}><Icon name="copy" /> Copiar</button>
        {wa && <a className="btn sm" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(wa + " " + link)}`}>WhatsApp</a>}
      </div>
      <span className="hint">O link aparece só agora e funciona uma única vez. Quem o receber consegue acesso: envie por um canal que só a pessoa veja.</span>
    </div>
  );
}

export function Admin() {
  const { data, reload } = useApi<Overview>("admin/overview");
  const [email, setEmail] = useState("");
  const [days, setDays] = useState("7");
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ title: string; link: string; wa?: string } | null>(null);
  if (!data) return null;
  const origin = location.origin;
  const create = async () => {
    setBusy(true);
    try {
      const r = await api<{ token: string }>("admin/invites", { body: { email: email.trim() || null, days: Number(days) } });
      setMade({ title: "Link de convite", link: `${origin}/login?convite=${r.token}`, wa: "Convite para o LinkBase:" });
      setEmail("");
      reload();
    } catch (e) { toast((e as Error).message, { error: true }); }
    finally { setBusy(false); }
  };
  const inviteWaiting = async (w: Overview["waitlist"][number]) => {
    try {
      const r = await api<{ token: string }>(`admin/waitlist/${w.id}/invite`, { method: "POST" });
      setMade({ title: `Convite para ${w.email}`, link: `${origin}/login?convite=${r.token}`, wa: "Seu acesso ao LinkBase foi liberado. Crie sua conta por este link (vale 7 dias):" });
      reload();
    } catch (e) { toast((e as Error).message, { error: true }); }
  };
  const removeWaiting = async (w: Overview["waitlist"][number]) => {
    if (!(await confirmDialog(`Remover ${w.email} da lista de espera?`, { detail: "O pedido é apagado. Um convite já gerado continua valendo até expirar ou ser revogado.", confirm: "Remover" }))) return;
    try { await api(`admin/waitlist/${w.id}`, { method: "DELETE" }); reload(); } catch (e) { toast((e as Error).message, { error: true }); }
  };
  const waiting = data.waitlist.filter((w) => !w.invited_at && !w.joined).length;
  const setPlan = async (u: Overview["users"][number], plan: string) => {
    try {
      await api(`admin/users/${u.id}/plan`, { method: "PATCH", body: { plan } });
      toast(`Plano de ${u.email}: ${plan}.`);
      reload();
    } catch (e) { toast((e as Error).message, { error: true }); }
  };
  const reset = async (u: Overview["users"][number]) => {
    if (!(await confirmDialog(`Gerar link de nova senha para ${u.email}?`, { detail: "A pessoa define a senha pelo link, que vale 24 horas e só funciona uma vez. As sessões atuais dela serão encerradas ao usar o link.", confirm: "Gerar link" }))) return;
    try {
      const r = await api<{ token: string }>(`admin/users/${u.id}/reset`, { method: "POST" });
      setMade({ title: `Redefinição de senha — ${u.email}`, link: `${origin}/login?redefinir=${r.token}`, wa: "Link para criar uma nova senha do LinkBase:" });
    } catch (e) { toast((e as Error).message, { error: true }); }
  };
  return (
    <>
      {data.office && <div className="setting" style={{ flexWrap: "wrap" }}>
        <div className="txt"><b>LinkBase Office</b><span>Escritório administrativo: departamentos, tarefas, decisões e registro de atividades. Pede segundo fator.</span></div>
        <a className="btn" href="/office">Abrir o Office</a>
      </div>}
      <div className="notice" style={{ marginBottom: 8 }}><Icon name="info" /><div>O cadastro é só por convite. Você vê apenas quem tem conta e quantos itens cada um guardou — nunca o conteúdo das bibliotecas.{data.emailReset ? " O e-mail “Esqueci minha senha” está ativo." : " O e-mail “Esqueci minha senha” não está configurado: gere o link de nova senha abaixo."}</div></div>
      <div className="setting" style={{ flexWrap: "wrap" }}>
        <div className="txt"><b>Convidar alguém</b><span>E-mail é opcional; informado, só ele poderá usar o convite.</span></div>
        <div className="row-gap">
          <input className="input" type="email" placeholder="E-mail (opcional)" aria-label="E-mail do convidado" style={{ width: 220 }} value={email} onChange={(e) => setEmail(e.target.value)} />
          <select className="select" aria-label="Validade" value={days} onChange={(e) => setDays(e.target.value)}><option value="1">1 dia</option><option value="7">7 dias</option><option value="30">30 dias</option></select>
          <button className="btn sm primary" disabled={busy} onClick={create}><Icon name="plus" /> Gerar convite</button>
        </div>
      </div>
      {made && <LinkBox {...made} />}
      <div className="setting" style={{ display: "block", marginTop: 14 }}>
        <div className="txt"><b>Lista de espera{waiting ? ` · ${waiting} aguardando` : ""}</b><span>Quem pediu acesso pelas páginas públicas. “Convidar” gera um link de uso único preso ao e-mail da pessoa, para você enviar.</span></div>
        {data.waitlist.length === 0 && <span className="muted" style={{ fontSize: 13 }}>Ninguém na lista ainda.</span>}
        {data.waitlist.map((w) => (
          <div key={w.id} className="mini">
            <Icon name="user" size={15} />
            <span className="ellipsis" style={{ flex: 1 }}>{w.email}</span>
            <span className="muted" style={{ fontSize: 12.5 }}>{[SOURCE[w.source || ""] || w.source, w.utm?.utm_source, w.utm?.utm_campaign].filter(Boolean).join(" · ")}</span>
            <span className="seal">{w.joined ? "com conta" : w.invited_at ? "convidado" : "aguardando"}</span>
            <span className="muted num" style={{ fontSize: 12.5 }}>{fmtDate(w.created_at)}</span>
            {!w.joined && <button className="btn sm" onClick={() => inviteWaiting(w)}>{w.invited_at ? "Novo convite" : "Convidar"}</button>}
            <button className="btn sm ghost" onClick={() => removeWaiting(w)}>Remover</button>
          </div>
        ))}
      </div>
      <div className="setting" style={{ display: "block", marginTop: 14 }}>
        <div className="txt"><b>Convites</b></div>
        {data.invites.length === 0 && <span className="muted" style={{ fontSize: 13 }}>Nenhum convite gerado.</span>}
        {data.invites.map((i) => (
          <div key={i.id} className="mini">
            <Icon name="link" size={15} />
            <span className="ellipsis" style={{ flex: 1 }}>{i.used_by_email || i.email || "Qualquer e-mail"}</span>
            <span className="seal">{state(i)}</span>
            <span className="muted num" style={{ fontSize: 12.5 }}>{fmtDate(i.expires_at)}</span>
            {state(i) === "pendente" && <button className="btn sm ghost" onClick={async () => { await api(`admin/invites/${i.id}/revoke`, { method: "POST" }); reload(); }}>Revogar</button>}
          </div>
        ))}
      </div>
      <div className="setting" style={{ display: "block", marginTop: 14 }}>
        <div className="txt"><b>Usuários</b></div>
        {data.users.map((u) => (
          <div key={u.id} className="mini">
            <Icon name="user" size={15} />
            <span className="ellipsis" style={{ flex: 1 }}>{u.name ? `${u.name} · ` : ""}{u.email}</span>
            {!u.email_verified_at && <span className="tag" title="Ainda não confirmou o e-mail; é removida após 7 dias">não verificado</span>}
            <span className="muted num" style={{ fontSize: 12.5 }}>{u.items} item(ns)</span>
            <select className="select" aria-label={`Plano de ${u.email}`} style={{ width: "auto" }} value={u.plan} onChange={(e) => setPlan(u, e.target.value)}><option value="gratis">Grátis</option><option value="pro">Pro</option><option value="fundador">Fundador</option></select>
            <button className="btn sm ghost" onClick={() => reset(u)}>Nova senha</button>
          </div>
        ))}
      </div>
    </>
  );
}
