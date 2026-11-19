"use client";
import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { saveText } from "@/client/sync";
import { Icon } from "@/components/icons";

// Destino do compartilhamento nativo (Android/PWA), do atalho do iPhone e do botão do navegador.
function Inner() {
  const sp = useSearchParams();
  const raw = [sp.get("url"), sp.get("text"), sp.get("title")].filter(Boolean).join("\n");
  const [state, setState] = useState<{ status: "saving" | "done" | "queued" | "error" | "empty"; msg?: string; seq?: number }>({ status: raw.trim() ? "saving" : "empty" });
  const once = useRef(false);
  useEffect(() => {
    if (once.current || !raw.trim()) return;
    once.current = true;
    const text = sp.get("url") ? `${sp.get("url")} ${sp.get("title") || ""} ${sp.get("text") && sp.get("text") !== sp.get("url") ? sp.get("text") : ""}` : raw;
    saveText(text, { source: "compartilhar" })
      .then((r) => setState(r.queued ? { status: "queued" } : r.created.length ? { status: "done", seq: (r.created[0] as { seq: number }).seq } : r.duplicates.length ? { status: "done", msg: `Já estava salvo como #${r.duplicates[0].existingSeq}.` } : { status: "error", msg: "Nenhum link encontrado no conteúdo compartilhado." }))
      .catch((e) => setState({ status: "error", msg: e.message }));
  }, [raw, sp]);
  return (
    <div className="content" style={{ maxWidth: 560 }}>
      <div className="panel" style={{ marginTop: "6vh" }}>
        {state.status === "saving" && <div className="row-gap"><span className="spinner" /> Salvando no LinkBase…</div>}
        {state.status === "done" && <div className="stack"><h2><Icon name="check" className="good" /> Salvo{state.seq ? ` como #${state.seq}` : ""}.</h2><p className="muted" style={{ margin: 0 }}>{state.msg || "A análise acontece em segundo plano: resumo, categoria e relações aparecerão em instantes em todos os seus dispositivos."}</p></div>}
        {state.status === "queued" && <div className="stack"><h2>Guardado no dispositivo.</h2><p className="muted" style={{ margin: 0 }}>Sem conexão agora. O link será enviado automaticamente quando a internet voltar.</p></div>}
        {state.status === "error" && <div className="notice bad">{state.msg}</div>}
        {state.status === "empty" && <p className="muted">Nada foi compartilhado. Use o botão + para colar um link.</p>}
        <div className="row-gap" style={{ marginTop: 16 }}><Link className="btn primary" href="/entrada">Ver na Caixa de entrada</Link><Link className="btn" href="/">Início</Link></div>
      </div>
      <p className="muted" style={{ textAlign: "center", marginTop: 16 }}>{raw.slice(0, 200)}</p>
    </div>
  );
}
export default function Page() {
  return <Suspense><Inner /></Suspense>;
}
