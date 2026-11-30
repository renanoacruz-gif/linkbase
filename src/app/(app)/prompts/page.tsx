"use client";
import { useState } from "react";
import { api, changed, toast, useApi } from "@/client/api";
import { idb } from "@/client/idb";
import { SkeletonList } from "@/components/ItemViews";
import { Icon } from "@/components/icons";
import { Dialog, Empty, TagEditor, fmtDate } from "@/components/ui";
import { confirmDialog } from "@/components/Shell";

type Prompt = { id: string; title: string; objective: string | null; tool: string | null; context: string | null; applications: string | null; tags: string[]; favorite: boolean; body: string; versions: number; updated_at: string };

export default function PromptsPage() {
  const { data, loading, reload } = useApi<{ prompts: Prompt[] }>("prompts", { offline: async () => ({ prompts: (await idb.all("prompts")) as Prompt[] }) });
  const [open, setOpen] = useState<Prompt | "new" | null>(null);
  const [q, setQ] = useState("");
  const f = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const list = (data?.prompts || []).filter((p) => !q || f([p.title, p.objective, p.tool, p.body, p.tags.join(" ")].join(" ")).includes(f(q)));
  const copy = (t: string) => { navigator.clipboard.writeText(t); toast("Prompt copiado."); };
  return (
    <div className="content">
      <div className="page-head">
        <div><h1>Prompts</h1><p className="sub">Biblioteca de prompts reutilizáveis, com histórico de versões.</p></div>
        <div className="actions"><button className="btn primary" onClick={() => setOpen("new")}><Icon name="plus" /> Novo prompt</button></div>
      </div>
      <input className="input" style={{ marginBottom: 14 }} placeholder="Filtrar prompts" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filtrar prompts" />
      {loading && !data ? <SkeletonList n={4} /> : !list.length ? <Empty title={q ? "Nenhum prompt encontrado." : "Nenhum prompt salvo."}>Salve prompts que funcionam bem para reutilizar e versionar. Prompts gerados nos Projetos também podem ser salvos aqui.</Empty> : (
        <div className="list">
          {list.map((p) => (
            <div key={p.id} className="irow" style={{ gridTemplateColumns: "36px minmax(0,1fr) auto" }} onClick={() => setOpen(p)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setOpen(p)}>
              <span className="fav"><Icon name="prompt" size={17} /></span>
              <span style={{ minWidth: 0 }}>
                <span className="t" style={{ display: "block" }}>{p.favorite ? "★ " : ""}{p.title}</span>
                <span className="s" style={{ display: "block" }}>{p.objective || p.body?.slice(0, 140)}</span>
              </span>
              <span className="meta">
                {p.tool && <span className="seal">{p.tool}</span>}
                <span className="callno" title="Código desta ficha na sua biblioteca">v{p.versions}</span>
                <button className="btn sm icon ghost" aria-label="Copiar prompt" onClick={(e) => { e.stopPropagation(); copy(p.body); }}><Icon name="copy" /></button>
              </span>
            </div>
          ))}
        </div>
      )}
      {open && <Editor prompt={open === "new" ? null : open} onClose={() => { setOpen(null); reload(); }} copy={copy} />}
    </div>
  );
}

function Editor({ prompt, onClose, copy }: { prompt: Prompt | null; onClose: () => void; copy: (t: string) => void }) {
  const [f, setF] = useState({ title: prompt?.title || "", objective: prompt?.objective || "", tool: prompt?.tool || "", context: prompt?.context || "", applications: prompt?.applications || "", tags: prompt?.tags || [], favorite: !!prompt?.favorite });
  const [body, setBody] = useState(prompt?.body || "");
  const [note, setNote] = useState("");
  const { data: hist, reload } = useApi<{ versions: { n: number; body: string; note: string | null; created_at: string }[] }>(prompt ? `prompts/${prompt.id}` : null);
  const save = async () => {
    try {
      if (!prompt) await api("prompts", { body: { ...f, body } });
      else {
        await api(`prompts/${prompt.id}`, { method: "PATCH", body: f });
        if (body !== prompt.body) await api(`prompts/${prompt.id}/versions`, { body: { body, note: note || null } });
      }
      toast(prompt && body !== prompt.body ? "Nova versão salva." : "Prompt salvo.");
      changed();
      onClose();
    } catch (e) { toast((e as Error).message, { error: true }); }
  };
  return (
    <Dialog wide title={prompt ? "Prompt" : "Novo prompt"} onClose={onClose} footer={<>
      {prompt && <button className="btn danger" style={{ marginRight: "auto" }} onClick={async () => { if (await confirmDialog("Excluir este prompt e suas versões?", { danger: true, confirm: "Excluir" })) { await api(`prompts/${prompt.id}`, { method: "DELETE" }); onClose(); } }}><Icon name="trash" /></button>}
      <button className="btn" onClick={() => copy(body)}><Icon name="copy" /> Copiar</button>
      <button className="btn primary" disabled={!f.title.trim() || !body.trim()} onClick={save}>{prompt && body !== prompt.body ? "Salvar nova versão" : "Salvar"}</button>
    </>}>
      <div className="stack">
        <div className="form-grid">
          <label className="field"><span>Título</span><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
          <label className="field"><span>Ferramenta de IA recomendada</span><input className="input" value={f.tool} onChange={(e) => setF({ ...f, tool: e.target.value })} placeholder="Claude, ChatGPT, Gemini…" /></label>
        </div>
        <label className="field"><span>Objetivo</span><input className="input" value={f.objective} onChange={(e) => setF({ ...f, objective: e.target.value })} /></label>
        <label className="field"><span>Prompt</span><textarea className="textarea" style={{ minHeight: 200, fontFamily: "var(--f-ui)" }} value={body} onChange={(e) => setBody(e.target.value)} /></label>
        {prompt && body !== prompt.body && <label className="field"><span>O que mudou nesta versão</span><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></label>}
        <div className="form-grid">
          <label className="field"><span>Contexto de utilização</span><textarea className="textarea" style={{ minHeight: 70 }} value={f.context} onChange={(e) => setF({ ...f, context: e.target.value })} /></label>
          <label className="field"><span>Possíveis aplicações</span><textarea className="textarea" style={{ minHeight: 70 }} value={f.applications} onChange={(e) => setF({ ...f, applications: e.target.value })} /></label>
        </div>
        <div className="field"><span>Tags</span><TagEditor value={f.tags} onChange={(v) => setF({ ...f, tags: v })} /></div>
        <label className="row-gap"><input type="checkbox" className="check" checked={f.favorite} onChange={(e) => setF({ ...f, favorite: e.target.checked })} /> Favorito</label>
        {hist?.versions && hist.versions.length > 0 && (
          <details>
            <summary className="label" style={{ cursor: "pointer" }}>Versões ({hist.versions.length})</summary>
            {hist.versions.map((v) => (
              <div key={v.n} className="rel" style={{ gridTemplateColumns: "auto minmax(0,1fr) auto" }}>
                <span className="seal">v{v.n}</span>
                <span style={{ minWidth: 0 }}><span className="ellipsis" style={{ display: "block" }}>{v.note || "Sem descrição"}</span><span className="why">{fmtDate(v.created_at, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span></span>
                <span className="row-gap" style={{ gap: 4 }}>
                  <button className="btn sm ghost" onClick={() => copy(v.body)}><Icon name="copy" /></button>
                  <button className="btn sm ghost" onClick={() => { setBody(v.body); setNote(`Restaurada da v${v.n}`); reload(); }}>Usar</button>
                </span>
              </div>
            ))}
          </details>
        )}
      </div>
    </Dialog>
  );
}
