"use client";
import { useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/icons";

// Pedido de acesso: guarda o e-mail (e, se a pessoa quiser, o WhatsApp) na lista de espera. O convite é enviado depois, pelo administrador.
export function WaitForm({ source, qs, id }: { source: string; qs: string; id: string }) {
  const [email, setEmail] = useState("");
  const [wa, setWa] = useState("");
  const [consent, setConsent] = useState(false);
  const [hp, setHp] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setState("busy");
    try {
      const res = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim(), source, utm: Object.fromEntries(new URLSearchParams(qs)), website: hp, ...(wa.trim() ? { whatsapp: wa.trim(), whatsapp_consent: consent } : {}) }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || "Não foi possível registrar agora. Tente de novo em instantes.");
      setState("done");
    } catch (e2) {
      setErr((e2 as Error).message === "Failed to fetch" ? "Sem conexão. Tente de novo." : (e2 as Error).message);
      setState("idle");
    }
  };

  if (state === "done") {
    return (
      <div className="lp-wait lp-done" role="status">
        <Icon name="check" />
        <div><b>Você está na lista.</b><span>O convite chega em {email.trim()}{wa.trim() && consent ? " e no seu WhatsApp" : ""} quando o seu acesso for liberado.</span></div>
      </div>
    );
  }
  return (
    <form className="lp-wait" onSubmit={submit} noValidate={false}>
      <div className="lp-wait-row">
        <label className="lp-sr" htmlFor={id}>Seu e-mail</label>
        <input id={id} className="lp-wait-in" type="email" required autoComplete="email" inputMode="email" placeholder="seu@email.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-describedby={`${id}-n`} />
        <input className="lp-hp" tabIndex={-1} autoComplete="off" aria-hidden name="website" value={hp} onChange={(e) => setHp(e.target.value)} />
        <button className="btn primary lp-big" disabled={state === "busy"}>{state === "busy" ? "Enviando…" : <>Entrar na lista de espera <Icon name="arrowRight" /></>}</button>
      </div>
      <div className="lp-wait-wa">
        <label className="lp-sr" htmlFor={`${id}-wa`}>WhatsApp (opcional)</label>
        <input id={`${id}-wa`} className="lp-wait-in2" type="tel" autoComplete="tel" inputMode="tel" placeholder="WhatsApp (opcional): (41) 99999-9999" value={wa} onChange={(e) => setWa(e.target.value)} />
        {wa.trim() ? (
          <label className="lp-wait-ck"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required /> <span>Autorizo o LinkBase a enviar meu convite de acesso por WhatsApp, só para esse fim. Apagamos o número quando a conta é criada.</span></label>
        ) : null}
      </div>
      {err ? <p className="lp-err" role="alert">{err}</p> : null}
      <p className="lp-note" id={`${id}-n`}>Acesso por indicação, liberado aos poucos. Seu e-mail (e o WhatsApp, se você informar) é usado só para enviar o convite, que chega como um link pronto. <Link className="link" href={qs ? `/login?${qs}` : "/login"}>Já tenho conta</Link></p>
    </form>
  );
}
