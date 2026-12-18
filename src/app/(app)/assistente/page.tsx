"use client";
import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api, toast, useApi, OfflineError } from "@/client/api";
import { Icon } from "@/components/icons";
import { Markdown } from "@/components/ui";

type Cite = { id: string; seq: number; title: string | null; url: string | null };
type Msg = { role: "user" | "assistant"; content: string; citations?: Cite[]; meta?: { mode?: string } };

const IDEAS = [
  "Quero criar um aplicativo. Quais ferramentas da minha biblioteca podem ajudar?",
  "Monte uma stack tecnológica usando os recursos que já salvei.",
  "Quais skills ainda não utilizei?",
  "Crie um plano de estudos com os conteúdos que salvei.",
  "Quais ferramentas consigo instalar no meu computador?",
  "Quais referências podem melhorar meu Analisador de Carteira?",
];

function Chat() {
  const sp = useSearchParams();
  const router = useRouter();
  const [conv, setConv] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const { data: convs, reload } = useApi<{ conversations: { id: string; title: string; updated_at: string }[] }>("assistant/conversations");
  const logRef = useRef<HTMLDivElement>(null);
  const asked = useRef(false);

  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" }); }, [msgs, busy]);
  const send = async (message: string) => {
    if (!message.trim() || busy) return;
    setMsgs((m) => [...m, { role: "user", content: message }]);
    setText("");
    setBusy(true);
    try {
      const r = await api<{ conversationId: string; answer: string; citations: Cite[]; mode: string }>("assistant", { body: { conversationId: conv, message } });
      setConv(r.conversationId);
      setMsgs((m) => [...m, { role: "assistant", content: r.answer, citations: r.citations, meta: { mode: r.mode } }]);
      reload();
    } catch (e) {
      setMsgs((m) => [...m, { role: "assistant", content: e instanceof OfflineError ? "Sem conexão. O assistente precisa do servidor; a busca offline continua disponível em Buscar." : `Não foi possível responder: ${(e as Error).message}` }]);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    const q = sp.get("q");
    if (q && !asked.current) { asked.current = true; send(q); router.replace("/assistente"); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const open = async (id: string) => {
    const r = await api<{ messages: Msg[] }>(`assistant/conversations/${id}`);
    setConv(id);
    setMsgs(r.messages);
  };
  const citeBySeq = (seq: number) => {
    for (const m of msgs) { const c = m.citations?.find((x) => x.seq === seq); if (c) return router.push(`/ficha?id=${c.id}`); }
    router.push(`/buscar?q=${seq}`);
  };

  return (
    <div className="chat">
      <div className="log" ref={logRef} aria-live="polite">
        <div className="row-gap">
          <select className="select" style={{ width: "auto", maxWidth: "70%", minHeight: 32, fontSize: "calc(13 * var(--u))" }} value={conv || ""} onChange={(e) => (e.target.value ? open(e.target.value) : (setConv(null), setMsgs([])))} aria-label="Conversas anteriores">
            <option value="">Nova conversa</option>
            {convs?.conversations.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
          {conv && <button className="btn sm ghost" onClick={async () => { await api(`assistant/conversations/${conv}`, { method: "DELETE" }); setConv(null); setMsgs([]); reload(); toast("Conversa excluída."); }}><Icon name="trash" /> Excluir</button>}
        </div>
        {!msgs.length && (
          <div style={{ paddingTop: "4vh" }}>
            <h1 style={{ font: "600 calc(30 * var(--u))/1.1 var(--f-head)", margin: 0 }}>Pergunte à sua biblioteca</h1>
            <p className="emo" style={{ fontSize: "calc(18 * var(--u))", color: "var(--muted)", margin: "8px 0 20px" }}>Respostas baseadas no que você salvou, com cada fonte citada.</p>
            <div className="list">{IDEAS.map((i) => <button key={i} className="mini" style={{ width: "100%", textAlign: "left", background: "none", border: 0, borderBottom: "1px solid var(--hair-2)", cursor: "pointer", color: "inherit" }} onClick={() => send(i)}><Icon name="assistant" size={15} /> <span className="t">{i}</span></button>)}</div>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`msg ${m.role === "user" ? "user" : "bot"}`}>
            {m.role === "user" ? m.content : (
              <>
                <Markdown text={m.content} onCite={citeBySeq} />
                {m.citations && m.citations.length > 0 && (
                  <div className="cites">
                    <span className="label">Registros consultados:</span>
                    {m.citations.map((c) => <a key={c.id} className="chip" href={`/ficha?id=${c.id}`} onClick={(e) => { e.preventDefault(); router.push(`/ficha?id=${c.id}`); }}>#{c.seq} {(c.title || c.url || "").slice(0, 40)}</a>)}
                  </div>
                )}
                {m.meta?.mode && <div className="label" style={{ marginTop: 6 }}>{m.meta.mode.startsWith("ia") ? `Redigido por IA (${m.meta.mode.slice(3)}) a partir da sua biblioteca` : "Busca local, sem IA"}</div>}
              </>
            )}
          </div>
        ))}
        {busy && <div className="msg bot row-gap"><span className="spinner" /> <span className="muted">Consultando sua biblioteca…</span></div>}
      </div>
      <div className="composer">
        <form onSubmit={(e) => { e.preventDefault(); send(text); }}>
          <textarea className="textarea" rows={1} value={text} onChange={(e) => setText(e.target.value)} placeholder="Pergunte sobre o que você salvou…" aria-label="Mensagem" enterKeyHint="send"
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(text); } }} />
          <button className="btn primary icon" style={{ width: 46, height: 46 }} disabled={busy || !text.trim()} aria-label="Enviar"><Icon name="send" /></button>
        </form>
      </div>
    </div>
  );
}

export default function Page() {
  return <Suspense><Chat /></Suspense>;
}
