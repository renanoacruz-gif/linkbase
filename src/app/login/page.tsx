"use client";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/client/api";
import Link from "next/link";
import { Icon, Logo } from "@/components/icons";

type Mode = "login" | "register" | "forgot" | "reset";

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
        if (r.pending_verification) { setPending(f.email); return; }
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
          <h2 id="auth-title" style={{ fontSize: 26 }}>{verifyToken ? (needPw ? "Confirme sua senha" : "Confirmando e-mail") : "Confirme seu e-mail"}</h2>
          {verifyToken ? (needPw ? <>
            <p className="muted" style={{ margin: 0 }}>Para ativar a conta, digite a senha que você criou ao se cadastrar. Assim garantimos que este link é do seu cadastro.</p>
            <label className="field"><span>Senha do cadastro</span><input className="input" type="password" required autoComplete="current-password" autoFocus value={vpw} onChange={(e) => setVpw(e.target.value)} /></label>
            <button className="btn primary block" style={{ minHeight: 44 }} disabled={busy || !vpw}>{busy ? <span className="spinner" /> : null}Confirmar e entrar</button>
          </> : err ? null : <p className="muted" style={{ margin: 0 }}><span className="spinner" /> Validando o link…</p>)
            : <p className="muted" style={{ margin: 0 }}>Enviamos um link de confirmação para <strong>{pending}</strong>. Ele vale por 24 horas. Confira também o spam.</p>}
          {err && <div className="notice bad" role="alert">{err}</div>}
          {info && <div className="notice" role="status">{info}</div>}
          {pending && <button type="button" className="btn primary block" style={{ minHeight: 44 }} disabled={busy} onClick={resend}>{busy ? <span className="spinner" /> : null}Reenviar link</button>}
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
      </div>
      <form onSubmit={submit} aria-labelledby="auth-title">
        <h2 id="auth-title" style={{ fontSize: 26 }}>{title}</h2>
        {mode === "register" && !status?.hasUsers && <p className="muted" style={{ margin: 0 }}>Crie a conta principal. Depois disso, novos cadastros só entram por convite, a menos que o cadastro aberto seja ativado.</p>}
        {mode === "register" && status?.hasUsers && inviteOk && <p className="muted" style={{ margin: 0 }}>Você foi convidado. Sua biblioteca será só sua e começa vazia.</p>}
        {mode === "forgot" && <p className="muted" style={{ margin: 0 }}>Informe o e-mail da conta.</p>}
        {mode === "register" && <input tabIndex={-1} autoComplete="off" aria-hidden="true" value={hp} onChange={(e) => setHp(e.target.value)} style={{ position: "absolute", left: -9999, width: 1, height: 1, opacity: 0 }} name="website" />}
        {mode === "register" && <label className="field"><span>Nome</span><input className="input" autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>}
        {mode !== "reset" && <label className="field"><span>E-mail</span><input className="input" type="email" required autoComplete="email" inputMode="email" readOnly={lockedEmail} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>}
        {mode !== "forgot" && <label className="field"><span>{mode === "reset" ? "Nova senha" : "Senha"}</span><input className="input" type="password" required minLength={mode === "login" ? 1 : 10} autoComplete={mode === "login" ? "current-password" : "new-password"} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          {mode !== "login" && <span className="hint">Mínimo de 10 caracteres.</span>}
        </label>}
        {err && <div className="notice bad" role="alert">{err}</div>}
        {info && <div className="notice" role="status">{info}</div>}
        <button className="btn primary block" style={{ minHeight: 44 }} disabled={busy || (mode === "register" && status?.hasUsers && !canRegister && !inviteOk)}>{busy ? <span className="spinner" /> : null}{mode === "login" ? "Entrar" : mode === "forgot" ? "Enviar link" : mode === "reset" ? "Salvar nova senha" : "Criar conta"}</button>
        {mode === "login" && <button type="button" className="btn ghost" onClick={() => go("forgot")}>Esqueci minha senha</button>}
        {(mode === "forgot" || (mode === "reset" && !resetToken)) && <button type="button" className="btn ghost" onClick={() => go("login")}>Voltar para entrar</button>}
        {mode === "register" && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Ao criar a conta, você concorda com os <a href="/privacidade#termos">Termos de Uso</a> e a <a href="/privacidade#privacidade">Política de Privacidade</a>.</p>}
        {canRegister && (mode === "login" || mode === "register") && (
          <button type="button" className="btn ghost" onClick={() => go(mode === "login" ? "register" : "login")}>{mode === "login" ? "Criar uma conta" : "Já tenho conta"}</button>
        )}
        {mode === "register" && status?.hasUsers && status.emailVerification && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Você receberá um link para confirmar o e-mail antes de entrar.</p>}
        {mode === "login" && status?.hasUsers && !canRegister && (
          <div className="notice" role="note">
            <Icon name="info" />
            <div>Ainda não tem conta? O acesso é por indicação: o convite chega como um link pronto, que já abre o cadastro. <Link className="link" href="/conheca">Entrar na lista de espera</Link></div>
          </div>
        )}
        {mode === "register" && inviteOk && !canRegister && <button type="button" className="btn ghost" onClick={() => go("login")}>Já tenho conta</button>}
        <p className="muted" style={{ margin: 0, fontSize: 12.5 }}><a href="/privacidade">Termos e Privacidade</a></p>
      </form>
    </div>
  );
}

export default function Login() {
  return <Suspense><LoginInner /></Suspense>;
}
