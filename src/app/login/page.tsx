"use client";
import { Suspense, useEffect, useId, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/client/api";
import Link from "next/link";
import { Icon, Logo } from "@/components/icons";

type Mode = "login" | "register" | "forgot" | "reset";

// Webmails conhecidos: atalho para abrir a caixa de entrada na tela "Confirme seu e-mail". Domínio fora da lista: sem atalho.
const WEBMAIL: Record<string, [string, string]> = {
  "gmail.com": ["Gmail", "https://mail.google.com"], "googlemail.com": ["Gmail", "https://mail.google.com"],
  "outlook.com": ["Outlook", "https://outlook.live.com/mail/"], "hotmail.com": ["Outlook", "https://outlook.live.com/mail/"], "live.com": ["Outlook", "https://outlook.live.com/mail/"],
  "yahoo.com": ["Yahoo Mail", "https://mail.yahoo.com"], "yahoo.com.br": ["Yahoo Mail", "https://mail.yahoo.com"],
  "icloud.com": ["iCloud Mail", "https://www.icloud.com/mail"],
};
const webmail = (email: string) => WEBMAIL[(email.split("@")[1] || "").toLowerCase()];

// Campo de senha com "Mostrar/Ocultar" (o rótulo e o botão ficam na mesma linha; o rótulo continua ligado só ao campo).
function PasswordField({ label, value, onChange, autoComplete, minLength, autoFocus, hint, extra }: { label: string; value: string; onChange: (v: string) => void; autoComplete: string; minLength?: number; autoFocus?: boolean; hint?: React.ReactNode; extra?: React.ReactNode }) {
  const id = useId();
  const [show, setShow] = useState(false);
  return (
    <div className="field">
      <div className="field-row">
        <label htmlFor={id}>{label}</label>
        <span className="field-extra">{extra}<button type="button" className="linklike" aria-pressed={show} aria-controls={id} onClick={() => setShow(!show)}>{show ? "Ocultar" : "Mostrar"}</button></span>
      </div>
      <input id={id} className="input" type={show ? "text" : "password"} required minLength={minLength} autoComplete={autoComplete} autoFocus={autoFocus} value={value} onChange={(e) => onChange(e.target.value)} />
      {hint}
    </div>
  );
}

function LoginInner() {
  const router = useRouter();
  const sp = useSearchParams();
  const next = sp.get("next") || "/";
  const invite = sp.get("convite") || "";
  const resetToken = sp.get("redefinir") || "";
  const verifyToken = sp.get("verificar") || "";
  const [status, setStatus] = useState<{ hasUsers: boolean; allowSignup: boolean; emailReset: boolean; emailVerification?: boolean } | null>(null);
  const [mode, setMode] = useState<Mode>(resetToken ? "reset" : "login");
  const [inviteOk, setInviteOk] = useState<boolean | null>(invite ? null : false);
  const [lockedEmail, setLockedEmail] = useState(false);
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<string | null>(null); // e-mail aguardando confirmação
  const [hp, setHp] = useState(""); // isca anti-robô (campo oculto)
  const [needPw, setNeedPw] = useState(false); // o link pede a senha do cadastro (prova que ele é de quem clicou)
  const [vpw, setVpw] = useState("");
  const [wait, setWait] = useState(0); // segundos até poder reenviar o link de confirmação
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  useEffect(() => {
    if (verifyToken) {
      // links antigos (sem senha pendente) confirmam sozinhos; os novos respondem SENHA_NECESSARIA sem consumir o link
      api("auth/verify", { body: { token: verifyToken } }).then(() => { location.href = "/comece"; }).catch((e) => {
        if ((e as { data?: { codigo?: string } }).data?.codigo === "SENHA_NECESSARIA") setNeedPw(true);
        else setErr((e as Error).message);
      });
      return;
    }
    api<{ hasUsers: boolean; allowSignup: boolean; emailReset: boolean; user: unknown }>("auth/status").then((s) => {
      setStatus(s);
      if (s.user && !resetToken) router.replace(next.startsWith("/") ? next : "/");
      if (!s.hasUsers || (s.allowSignup && sp.get("criar") && !resetToken)) setMode("register");
    }).catch(() => setErr("Servidor indisponível. Verifique a conexão."));
    if (invite && !resetToken) {
      api<{ valid: boolean; email: string | null }>("auth/invite", { body: { invite } }).then((r) => {
        setInviteOk(r.valid);
        if (r.valid) { setMode("register"); if (r.email) { setF((x) => ({ ...x, email: r.email! })); setLockedEmail(true); } }
        else setErr("Este convite é inválido, expirou ou já foi usado. Peça um novo ao administrador.");
      }).catch(() => setInviteOk(false));
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (m: Mode) => { setMode(m); setErr(null); setInfo(null); };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      if (mode === "forgot") {
        const r = await api<{ emailEnabled: boolean }>("auth/forgot", { body: { email: f.email } });
        setInfo(r.emailEnabled ? "Se este e-mail tiver conta, enviamos um link para criar uma nova senha. Ele vale por 1 hora." : "Este servidor não envia e-mails. Peça ao administrador do LinkBase um link de redefinição de senha.");
        return;
      }
      if (mode === "reset") {
        await api("auth/reset", { body: { token: resetToken, password: f.password } });
        location.href = "/";
        return;
      }
      if (mode === "register") {
        const r = await api<{ pending_verification?: boolean; email_sent?: boolean }>("auth/register", { body: { ...f, ...(invite ? { invite } : {}), website: hp } });
        if (r.pending_verification) { setPending(f.email); setWait(30); return; }
      } else await api("auth/login", { body: f });
      location.href = mode === "register" ? "/comece" : next.startsWith("/") && !next.startsWith("//") ? next : "/";
    } catch (e) {
      setErr((e as Error).message);
      if ((e as { data?: { codigo?: string } }).data?.codigo === "EMAIL_NAO_VERIFICADO") setPending(f.email);
    } finally {
      setBusy(false);
    }
  };
  const confirmWithPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api("auth/verify", { body: { token: verifyToken, password: vpw } });
      location.href = "/comece";
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const resend = async () => {
    setBusy(true);
    try {
      await api("auth/resend-verification", { body: { email: pending } });
      setInfo("Se houver uma conta aguardando confirmação, enviamos um novo link.");
      setWait(30);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const title = mode === "login" ? "Entrar" : mode === "forgot" ? "Esqueci minha senha" : mode === "reset" ? "Criar nova senha" : status?.hasUsers ? "Criar conta" : "Primeiro acesso";
  const canRegister = !!status?.allowSignup && status.hasUsers;
  if (verifyToken || pending) {
    return (
      <div className="auth">
        <div className="art island"><Logo size={44} /><h1 style={{ marginTop: 28 }}>LinkBase</h1><p>Meu conhecimento, organizado.</p></div>
        <form onSubmit={needPw ? confirmWithPassword : (e) => e.preventDefault()} aria-labelledby="auth-title">
          <h2 id="auth-title" style={{ fontSize: "calc(26 * var(--u))" }}>{verifyToken ? (needPw ? "Confirme sua senha" : "Confirmando e-mail") : "Confirme seu e-mail"}</h2>
          {verifyToken ? (needPw ? <>
            <p className="muted" style={{ margin: 0 }}>Para ativar a conta, digite a senha que você criou ao se cadastrar. Assim garantimos que este link é do seu cadastro.</p>
            <PasswordField label="Senha do cadastro" value={vpw} onChange={setVpw} autoComplete="current-password" autoFocus />
            <button className="btn primary block" style={{ minHeight: 44 }} disabled={busy || !vpw}>{busy ? <span className="spinner" /> : null}Confirmar e entrar</button>
          </> : err ? null : <p className="muted" style={{ margin: 0 }}><span className="spinner" /> Validando o link…</p>)
            : <p className="muted" style={{ margin: 0 }}>Enviamos um link de confirmação para <strong>{pending}</strong>. Ele vale por 24 horas. Confira também o spam.</p>}
          {err && <div className="notice bad" role="alert">{err}</div>}
          {info && <div className="notice" role="status">{info}</div>}
          {pending && webmail(pending) && <a className="btn primary block" style={{ minHeight: 44 }} href={webmail(pending)![1]} target="_blank" rel="noopener noreferrer">Abrir {webmail(pending)![0]}</a>}
          {pending && <button type="button" className={`btn block${webmail(pending) ? "" : " primary"}`} style={{ minHeight: 44 }} disabled={busy || wait > 0} onClick={resend}>{busy ? <span className="spinner" /> : null}{wait > 0 ? `Reenviar link (${wait} s)` : "Reenviar link"}</button>}
          <button type="button" className="btn ghost" onClick={() => { setPending(null); setErr(null); setInfo(null); if (verifyToken) location.href = "/login"; }}>Voltar para entrar</button>
        </form>
      </div>
    );
  }
  return (
    <div className="auth">
      <div className="art island">
        <Logo size={44} />
        <h1 style={{ marginTop: 28 }}>LinkBase</h1>
        <p>Meu conhecimento, organizado.</p>
        <ul className="pitch">
          <li><b>Salve</b> links de qualquer lugar, em um toque.</li>
          <li><b>Encontre</b> pelo que você lembra, não pelo endereço.</li>
          <li><b>Conecte</b> ideias em coleções, projetos e no mapa.</li>
        </ul>
      </div>
      <form onSubmit={submit} aria-labelledby="auth-title">
        <h2 id="auth-title" style={{ fontSize: "calc(26 * var(--u))" }}>{title}</h2>
        {mode === "register" && !status?.hasUsers && <p className="muted" style={{ margin: 0 }}>Crie a conta principal. Depois disso, novos cadastros só entram por convite, a menos que o cadastro aberto seja ativado.</p>}
        {mode === "register" && status?.hasUsers && inviteOk && <p className="muted" style={{ margin: 0 }}>Você foi convidado. Sua biblioteca será só sua e começa vazia.</p>}
        {mode === "forgot" && <p className="muted" style={{ margin: 0 }}>Informe o e-mail da conta.</p>}
        {mode === "register" && <input tabIndex={-1} autoComplete="off" aria-hidden="true" value={hp} onChange={(e) => setHp(e.target.value)} style={{ position: "absolute", left: -9999, width: 1, height: 1, opacity: 0 }} name="website" />}
        {mode === "register" && <label className="field"><span>Nome <span style={{ opacity: .8 }}>(opcional)</span></span><input className="input" autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>}
        {mode !== "reset" && <label className="field"><span>E-mail</span><input className="input" type="email" required autoComplete="email" inputMode="email" readOnly={lockedEmail} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>}
        {mode !== "forgot" && <PasswordField label={mode === "reset" ? "Nova senha" : "Senha"} value={f.password} onChange={(v) => setF({ ...f, password: v })} minLength={mode === "login" ? 1 : 10} autoComplete={mode === "login" ? "current-password" : "new-password"}
          extra={mode === "login" ? <button type="button" className="linklike" onClick={() => go("forgot")}>Esqueci minha senha</button> : undefined}
          hint={mode !== "login" ? <span className="hint">{f.password.length >= 10 ? "Senha com 10 ou mais caracteres." : `${f.password.length} de 10 caracteres (mínimo).`}</span> : undefined} />}
        {err && <div className="notice bad" role="alert">{err}</div>}
        {info && <div className="notice" role="status">{info}</div>}
        <button className="btn primary block" style={{ minHeight: 44 }} disabled={busy || (mode === "register" && status?.hasUsers && !canRegister && !inviteOk)}>{busy ? <span className="spinner" /> : null}{mode === "login" ? "Entrar" : mode === "forgot" ? "Enviar link" : mode === "reset" ? "Salvar nova senha" : "Criar conta"}</button>
        {(mode === "forgot" || (mode === "reset" && !resetToken)) && <button type="button" className="btn ghost" onClick={() => go("login")}>Voltar para entrar</button>}
        {mode === "register" && <p className="muted" style={{ margin: 0, fontSize: "calc(13 * var(--u))" }}>Ao criar a conta, você concorda com os <a href="/privacidade#termos">Termos de Uso</a> e a <a href="/privacidade#privacidade">Política de Privacidade</a>.</p>}
        {canRegister && (mode === "login" || mode === "register") && (
          <p className="muted" style={{ margin: 0, textAlign: "center" }}>{mode === "login" ? "Não tem conta? " : "Já tem conta? "}<button type="button" className="linklike strong" onClick={() => go(mode === "login" ? "register" : "login")}>{mode === "login" ? "Criar conta" : "Entrar"}</button></p>
        )}
        {mode === "register" && status?.hasUsers && status.emailVerification && <p className="muted" style={{ margin: 0, fontSize: "calc(13 * var(--u))" }}>Você receberá um link para confirmar o e-mail antes de entrar.</p>}
        {mode === "login" && status?.hasUsers && !canRegister && (
          <div className="notice" role="note">
            <Icon name="info" />
            <div>Ainda não tem conta? O acesso é por indicação: o convite chega como um link pronto, que já abre o cadastro. <Link className="link" href="/conheca">Entrar na lista de espera</Link></div>
          </div>
        )}
        {mode === "register" && inviteOk && !canRegister && <button type="button" className="btn ghost" onClick={() => go("login")}>Já tenho conta</button>}
        <p className="muted" style={{ margin: 0, fontSize: "calc(12.5 * var(--u))" }}><a href="/privacidade">Termos e Privacidade</a></p>
      </form>
    </div>
  );
}

export default function Login() {
  return <Suspense><LoginInner /></Suspense>;
}
