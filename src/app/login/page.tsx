"use client";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/client/api";
import { Logo } from "@/components/icons";

function LoginInner() {
  const router = useRouter();
  const next = useSearchParams().get("next") || "/";
  const [status, setStatus] = useState<{ hasUsers: boolean; allowSignup: boolean } | null>(null);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ hasUsers: boolean; allowSignup: boolean; user: unknown }>("auth/status").then((s) => {
      setStatus(s);
      if (s.user) router.replace(next.startsWith("/") ? next : "/");
      if (!s.hasUsers) setMode("register");
    }).catch(() => setErr("Servidor indisponível. Verifique a conexão."));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api(mode === "login" ? "auth/login" : "auth/register", { body: f });
      location.href = mode === "register" ? "/comece" : next.startsWith("/") && !next.startsWith("//") ? next : "/";
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="auth">
      <div className="art island">
        <Logo size={44} />
        <h1 style={{ marginTop: 28 }}>LinkBase</h1>
        <p>Meu conhecimento, organizado.</p>
      </div>
      <form onSubmit={submit} aria-labelledby="auth-title">
        <h2 id="auth-title" style={{ fontSize: 26 }}>{mode === "login" ? "Entrar" : status?.hasUsers ? "Criar conta" : "Primeiro acesso"}</h2>
        {mode === "register" && !status?.hasUsers && <p className="muted" style={{ margin: 0 }}>Crie a conta principal. Depois disso, novos cadastros ficam fechados.</p>}
        {mode === "register" && <label className="field"><span>Nome</span><input className="input" autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>}
        <label className="field"><span>E-mail</span><input className="input" type="email" required autoComplete="email" inputMode="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label className="field"><span>Senha</span><input className="input" type="password" required minLength={mode === "register" ? 10 : 1} autoComplete={mode === "login" ? "current-password" : "new-password"} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          {mode === "register" && <span className="hint">Mínimo de 10 caracteres.</span>}
        </label>
        {err && <div className="notice bad" role="alert">{err}</div>}
        <button className="btn primary block" style={{ minHeight: 44 }} disabled={busy}>{busy ? <span className="spinner" /> : null}{mode === "login" ? "Entrar" : "Criar conta"}</button>
        {status?.allowSignup && status.hasUsers && (
          <button type="button" className="btn ghost" onClick={() => setMode(mode === "login" ? "register" : "login")}>{mode === "login" ? "Criar uma conta" : "Já tenho conta"}</button>
        )}
      </form>
    </div>
  );
}

export default function Login() {
  return <Suspense><LoginInner /></Suspense>;
}
