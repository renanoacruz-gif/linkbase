"use client";
import { useState } from "react";
import { api, toast, useApi } from "@/client/api";
import { Icon } from "@/components/icons";
import { fmtDate } from "@/components/ui";
import { confirmDialog } from "@/components/Shell";
import { normalizeWhatsapp, waLink } from "@/lib/phone";

type Overview = {
  invites: { id: string; email: string | null; created_at: string; expires_at: string; used_at: string | null; revoked_at: string | null; used_by_email: string | null }[];
  users: { id: string; email: string; name: string | null; created_at: string; items: number; plan: "gratis" | "pro" | "fundador"; email_verified_at: string | null }[];
  waitlist: { id: string; email: string; whatsapp: string | null; source: string | null; utm: Record<string, string>; created_at: string; invited_at: string | null; joined: boolean }[];
  emailReset: boolean;
  office?: boolean;
};
const SOURCE: Record<string, string> = { conheca: "página inicial", "lp-whatsapp": "anúncio WhatsApp", "lp-abas": "anúncio abas", "lp-prompts": "anúncio prompts", "lp-estudos": "anúncio estudos", "lp-ferramentas": "anúncio ferramentas" };

const state = (i: Overview["invites"][number]) => (i.used_at ? "usado" : i.revoked_at ? "revogado" : new Date(i.expires_at) < new Date() ? "expirado" : "pendente");

type Made = { title: string; link: string; wa?: string; phone?: string; sent?: string };
function LinkBox({ title, link, wa, phone, sent }: Made) {
  return (
    <div className="notice" style={{ display: "block", marginTop: 10 }}>
      <b>{title}</b>
      {sent && <div className="hint" style={{ marginTop: 4 }}><Icon name="check" size={13} /> {sent}</div>}
      <div className="row-gap" style={{ marginTop: 8 }}>
        <input className="input" readOnly value={link} aria-label={title} style={{ flex: 1, minWidth: 220 }} onFocus={(e) => e.currentTarget.select()} />
        <button className="btn sm" onClick={() => navigator.clipboard.writeText(link).then(() => toast("Link copiado."), () => toast("Não foi possível copiar. Selecione e copie manualmente.", { error: true }))}><Icon name="copy" /> Copiar</button>
        {wa && (phone
          ? <a className="btn sm primary" target="_blank" rel="noreferrer" href={waLink(phone, wa + " " + link)}>Enviar no WhatsApp</a>
          : <a className="btn sm" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(wa + " " + link)}`}>WhatsApp</a>)}
      </div>
      <span className="hint">O link aparece só agora e funciona uma única vez. Quem o receber consegue acesso: envie por um canal que só a pessoa veja.</span>
    </div>
  );
}

type Stats = { contas: number; gratis: { n: number; itens_p50: number | null; itens_p90: number | null; itens_max: number | null; teto_itens: number | null; pct80: number; pct100: number; teto_bytes: number | null; bytes80: number; bytes_p90: number | null; captura_cota: number; captura_na_cota: number; captura_usaram: number }; teste: { ativos: number; encerrados: number }; interesse: { total: number; por_origem: { origem: string; n: number }[] } };
const mbs = (b: number | null) => (b == null ? "—" : `${(b / 1024 / 1024).toFixed(1)} MB`);

// Uso dos planos: só números agregados, sem conteúdo e sem a conta do administrador. Serve para decidir limites com dados.
function PlanStats() {
  const { data: s } = useApi<Stats>("admin/plan-stats");
  if (!s) return null;
  const g = s.gratis;
  const pct = (n: number) => (g.n ? ` (${Math.round((n / g.n) * 100)}%)` : "");
  return (
    <div className="setting" style={{ display: "block" }}>
      <b>Uso dos planos</b>
      <div className="muted" style={{ fontSize: "calc(13 * var(--u))", marginTop: 6, lineHeight: 1.7 }}>
        {s.contas} conta(s) fora a sua; {g.n} no Grátis. Itens no Grátis: mediana {g.itens_p50 ?? "—"}, 90% abaixo de {g.itens_p90 ?? "—"}, máximo {g.itens_max ?? "—"} (teto {g.teto_itens ?? "—"}).<br />
        A partir de 80% do teto de itens: {g.pct80}{pct(g.pct80)}; no teto: {g.pct100}{pct(g.pct100)}. A partir de 80% do armazenamento ({mbs(g.teto_bytes)}): {g.bytes80}. Arquivos, 90% abaixo de {mbs(g.bytes_p90)}.<br />
        Captura completa neste mês: {g.captura_usaram} usaram; {g.captura_na_cota} esgotaram a cota de {g.captura_cota}.<br />
        Teste do Pro: {s.teste.ativos} ativo(s), {s.teste.encerrados} encerrado(s). “Avise-me”: {s.interesse.total}{s.interesse.por_origem.length ? ` (${s.interesse.por_origem.map((o) => `${o.origem} ${o.n}`).join(", ")})` : ""}.
      </div>
    </div>
  );
}

export function Admin() {
  const { data, reload } = useApi<Overview>("admin/overview");
  const [email, setEmail] = useState("");
  const [days, setDays] = useState("7");
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState("");
  const [made, setMade] = useState<Made | null>(null);
  if (!data) return null;
  const origin = location.origin;
  const create = async () => {
    const e164 = phone.trim() ? normalizeWhatsapp(phone) : undefined;
    if (phone.trim() && !e164) return toast("WhatsApp inválido: use DDD e número com 9 dígitos, ou +código do país.", { error: true });
    setBusy(true);
    try {
      const r = await api<{ token: string; emailSent?: boolean }>("admin/invites", { body: { email: email.trim() || null, days: Number(days) } });
      setMade({ title: "Link de convite", link: `${origin}/login?convite=${r.token}`, wa: "Convite para o LinkBase:", phone: e164 || undefined, sent: sentMsg(r.emailSent, email.trim()) });
      setEmail("");
      setPhone("");
      reload();
    } catch (e) { toast((e as Error).message, { error: true }); }
    finally { setBusy(false); }
  };
  const sentMsg = (ok: boolean | undefined, to: string) => (ok ? `E-mail de convite enviado para ${to}.` : to && data.emailReset ? `O e-mail para ${to} não saiu. Envie o link por outro canal.` : undefined);
  const inviteWaiting = async (w: Overview["waitlist"][number]) => {
    try {
      const r = await api<{ token: string; emailSent?: boolean }>(`admin/waitlist/${w.id}/invite`, { method: "POST" });
      setMade({ title: `Convite para ${w.email}`, link: `${origin}/login?convite=${r.token}`, wa: "Seu acesso ao LinkBase foi liberado. Crie sua conta por este link (vale 7 dias):", phone: w.whatsapp || undefined, sent: sentMsg(r.emailSent, w.email) });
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
      <PlanStats />
      <div className="setting" style={{ flexWrap: "wrap" }}>
        <div className="txt"><b>Convidar alguém</b><span>E-mail é opcional; informado, só ele poderá usar o convite{data.emailReset ? " e recebe o convite por e-mail" : ""}. O WhatsApp só abre a conversa com a mensagem pronta; o número não é guardado.</span></div>
        <div className="row-gap">
          <input className="input" type="email" placeholder="E-mail (opcional)" aria-label="E-mail do convidado" style={{ width: 220 }} value={email} onChange={(e) => setEmail(e.target.value)} />
          <input className="input" type="tel" inputMode="tel" placeholder="WhatsApp (opcional)" aria-label="WhatsApp do convidado" style={{ width: 170 }} value={phone} onChange={(e) => setPhone(e.target.value)} />
          <select className="select" aria-label="Validade" value={days} onChange={(e) => setDays(e.target.value)}><option value="1">1 dia</option><option value="7">7 dias</option><option value="30">30 dias</option></select>
          <button className="btn sm primary" disabled={busy} onClick={create}><Icon name="plus" /> Gerar convite</button>
        </div>
      </div>
      {made && <LinkBox {...made} />}
      <div className="setting" style={{ display: "block", marginTop: 14 }}>
        <div className="txt"><b>Lista de espera{waiting ? ` · ${waiting} aguardando` : ""}</b><span>Quem pediu acesso pelas páginas públicas. “Convidar” gera um link de uso único preso ao e-mail da pessoa{data.emailReset ? " e já envia o convite por e-mail" : ""}. Quem informou WhatsApp tem o botão “Enviar no WhatsApp” com a mensagem pronta.</span></div>
        {data.waitlist.length === 0 && <span className="muted" style={{ fontSize: "calc(13 * var(--u))" }}>Ninguém na lista ainda.</span>}
        {data.waitlist.map((w) => (
          <div key={w.id} className="mini">
            <Icon name="user" size={15} />
            <span className="ellipsis" style={{ flex: 1 }}>{w.email}{w.whatsapp ? <span className="muted num" style={{ fontSize: "calc(12.5 * var(--u))" }}> · WhatsApp {w.whatsapp}</span> : null}</span>
            <span className="muted" style={{ fontSize: "calc(12.5 * var(--u))" }}>{[SOURCE[w.source || ""] || w.source, w.utm?.utm_source, w.utm?.utm_campaign].filter(Boolean).join(" · ")}</span>
            <span className="seal">{w.joined ? "com conta" : w.invited_at ? "convidado" : "aguardando"}</span>
            <span className="muted num" style={{ fontSize: "calc(12.5 * var(--u))" }}>{fmtDate(w.created_at)}</span>
            {!w.joined && <button className="btn sm" onClick={() => inviteWaiting(w)}>{w.invited_at ? "Novo convite" : "Convidar"}</button>}
            <button className="btn sm ghost" onClick={() => removeWaiting(w)}>Remover</button>
          </div>
        ))}
      </div>
      <div className="setting" style={{ display: "block", marginTop: 14 }}>
        <div className="txt"><b>Convites</b></div>
        {data.invites.length === 0 && <span className="muted" style={{ fontSize: "calc(13 * var(--u))" }}>Nenhum convite gerado.</span>}
        {data.invites.map((i) => (
          <div key={i.id} className="mini">
            <Icon name="link" size={15} />
            <span className="ellipsis" style={{ flex: 1 }}>{i.used_by_email || i.email || "Qualquer e-mail"}</span>
            <span className="seal">{state(i)}</span>
            <span className="muted num" style={{ fontSize: "calc(12.5 * var(--u))" }}>{fmtDate(i.expires_at)}</span>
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
            <span className="muted num" style={{ fontSize: "calc(12.5 * var(--u))" }}>{u.items} item(ns)</span>
            <select className="select" aria-label={`Plano de ${u.email}`} style={{ width: "auto" }} value={u.plan} onChange={(e) => setPlan(u, e.target.value)}><option value="gratis">Grátis</option><option value="pro">Pro</option><option value="fundador">Fundador</option></select>
            <button className="btn sm ghost" onClick={() => reset(u)}>Nova senha</button>
          </div>
        ))}
      </div>
    </>
  );
}
