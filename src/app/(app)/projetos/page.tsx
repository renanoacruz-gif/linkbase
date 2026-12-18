"use client";
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api, changed, toast, useApi } from "@/client/api";
import { idb } from "@/client/idb";
import { ItemRow, SkeletonList, type Item } from "@/components/ItemViews";
import { Icon } from "@/components/icons";
import { Dialog, Empty, TagEditor, Markdown } from "@/components/ui";
import { confirmDialog } from "@/components/Shell";
import { PURPOSES, PROJECT_STATUS } from "@/lib/taxonomy";

type Proj = { id: string; name: string; description: string | null; status: string; stack: string[]; keywords: string[]; items: number; suggested: number };

function List() {
  const { data, loading, reload } = useApi<{ projects: Proj[] }>("projects", { offline: async () => ({ projects: (await idb.all("projects")) as Proj[] }) });
  const [edit, setEdit] = useState<Partial<Proj> | null>(null);
  const ps = data?.projects || [];
  return (
    <div className="content">
      <div className="page-head">
        <div><h1>Projetos</h1><p className="sub">Referências úteis para cada aplicação, organizadas por finalidade. O LinkBase sugere relações e explica o motivo.</p></div>
        <div className="actions"><button className="btn primary" onClick={() => setEdit({ status: "ativo", stack: [], keywords: [] })}><Icon name="plus" /> Novo projeto</button></div>
      </div>
      {loading && !data ? <SkeletonList n={5} /> : ps.length === 0 ? (
        <Empty title="Você ainda não tem projetos." action={<button className="btn primary" onClick={() => setEdit({ status: "ativo", stack: [], keywords: [] })}><Icon name="plus" /> Criar meu primeiro projeto</button>}>
          Um projeto é qualquer coisa que você está construindo, estudando ou decidindo. Cadastre nome, descrição e palavras-chave: o LinkBase passa a sugerir, com o motivo, quais referências da sua biblioteca ajudam nele. <Link href="/comece#projetos">Saiba como funciona</Link>.
        </Empty>
      ) : (
        <div className="list">
          {ps.map((p) => (
            <Link key={p.id} href={`/projetos?id=${p.id}`} className="irow">
              <span className="fav"><Icon name="project" size={17} /></span>
              <span style={{ minWidth: 0 }}>
                <span className="t" style={{ display: "block" }}>{p.name}</span>
                {(p.description || p.keywords.length > 0) && <span className="s" style={{ display: "block" }}>{p.description || p.keywords.join(", ")}</span>}
              </span>
              <span className="meta">
                {p.suggested > 0 && <span className="seal lime">{p.suggested} sugestões</span>}
                {p.status !== "ativo" && <span className="seal">{PROJECT_STATUS[p.status]}</span>}
                <span className="callno" title="Código desta ficha na sua biblioteca">{p.items} ref.</span>
              </span>
            </Link>
          ))}
        </div>
      )}
      {edit && <ProjDialog p={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}

function ProjDialog({ p, onClose, onSaved }: { p: Partial<Proj>; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: p.name || "", description: p.description || "", status: p.status || "ativo", stack: p.stack || [], keywords: p.keywords || [] });
  const save = async () => {
    try {
      if (p.id) await api(`projects/${p.id}`, { method: "PATCH", body: f });
      else await api("projects", { body: f });
      toast("Projeto salvo. Sugestões atualizadas.");
      changed();
      onSaved();
    } catch (e) { toast((e as Error).message, { error: true }); }
  };
  return (
    <Dialog title={p.id ? "Editar projeto" : "Novo projeto"} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!f.name.trim()} onClick={save}>Salvar</button></>}>
      <div className="stack">
        <div className="form-grid">
          <label className="field"><span>Nome</span><input className="input" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="field"><span>Status</span><select className="select" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{Object.entries(PROJECT_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        </div>
        <label className="field"><span>Descrição</span><textarea className="textarea" style={{ minHeight: 80 }} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
        <div className="field"><span>Stack (tecnologias)</span><TagEditor value={f.stack} onChange={(v) => setF({ ...f, stack: v })} placeholder="ex.: expo, supabase" /></div>
        <div className="field"><span>Palavras-chave para sugestões</span><TagEditor value={f.keywords} onChange={(v) => setF({ ...f, keywords: v })} placeholder="ex.: casal, mobile" /><span className="hint">Quanto mais específico, melhores as relações sugeridas.</span></div>
      </div>
    </Dialog>
  );
}

type PItem = Item & { purpose: string | null; link_state: string; link_reason: string | null };

function Detail({ id }: { id: string }) {
  const router = useRouter();
  const { data, loading, reload } = useApi<{ project: Proj; items: PItem[] }>(`projects/${id}`, { scope: "items" });
  const [edit, setEdit] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [promptOpen, setPromptOpen] = useState(false);
  if (loading && !data) return <div className="content"><SkeletonList /></div>;
  if (!data) return <div className="content"><Empty title="Projeto não encontrado." /></div>;
  const p = data.project;
  const accepted = data.items.filter((i) => i.link_state === "aceita");
  const suggested = data.items.filter((i) => i.link_state === "sugerida");
  const groups = new Map<string, PItem[]>();
  for (const i of accepted) groups.set(i.purpose || "", [...(groups.get(i.purpose || "") || []), i]);
  const setLink = async (iid: string, body: Record<string, unknown>) => { await api(`projects/${id}/items/${iid}`, { method: "PATCH", body }); reload(); };
  const toggle = (iid: string) => setSel((s) => { const n = new Set(s); if (n.has(iid)) n.delete(iid); else n.add(iid); return n; });
  return (
    <div className="content">
      <Link href="/projetos" className="btn ghost sm" style={{ marginBottom: 14 }}><Icon name="chevronLeft" /> Projetos</Link>
      <div className="page-head">
        <div>
          <h1>{p.name}</h1>
          <p className="sub">{p.description || "Sem descrição."} {p.stack.length ? `Stack: ${p.stack.join(", ")}.` : ""}</p>
        </div>
        <div className="actions">
          <button className="btn" onClick={() => setAddOpen(true)}><Icon name="plus" /> Vincular referência</button>
          <button className="btn primary" disabled={!accepted.length} onClick={() => { if (!sel.size) setSel(new Set(accepted.map((i) => i.id))); setPromptOpen(true); }}><Icon name="prompt" /> Gerar prompt de implementação</button>
          <button className="btn ghost icon" aria-label="Editar projeto" onClick={() => setEdit(true)}><Icon name="edit" /></button>
          <button className="btn ghost icon danger" aria-label="Excluir projeto" onClick={async () => { if (await confirmDialog(`Excluir o projeto ${p.name}?`, { detail: "As referências continuam na biblioteca.", danger: true, confirm: "Excluir" })) { await api(`projects/${id}`, { method: "DELETE" }); changed(); router.push("/projetos"); } }}><Icon name="trash" /></button>
        </div>
      </div>

      {suggested.length > 0 && (
        <section className="panel" style={{ marginBottom: 26 }}>
          <header><h2>Sugestões para este projeto</h2><span className="label">{suggested.length} encontradas pelas palavras-chave e pela stack</span></header>
          {suggested.map((i) => (
            <div key={i.id} className="rel" style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
              <span style={{ minWidth: 0 }}><Link className="ellipsis" style={{ display: "block" }} href={`/ficha?id=${i.id}`}>#{i.seq} {i.title || i.url}</Link><span className="why">{i.link_reason}</span></span>
              <span className="row-gap" style={{ gap: 6 }}>
                <button className="btn sm" onClick={() => setLink(i.id, { status: "aceita" })}><Icon name="check" /> Aceitar</button>
                <button className="btn sm ghost" onClick={() => setLink(i.id, { status: "rejeitada" })}>Rejeitar</button>
              </span>
            </div>
          ))}
        </section>
      )}

      {accepted.length === 0 ? <Empty title="Nenhuma referência vinculada ainda.">Aceite sugestões, use “Vincular referência” ou o botão Projeto em qualquer ficha.</Empty> : (
        <div className="stack-l">
          {[...groups.entries()].sort(([a], [b]) => (PURPOSES[a] || "zz").localeCompare(PURPOSES[b] || "zz")).map(([purpose, list]) => (
            <section key={purpose}>
              <div className="section-head"><h2>{PURPOSES[purpose] || "Sem finalidade definida"}</h2><span className="label">{list.length}</span></div>
              <div className="list">
                {list.map((i) => (
                  <div key={i.id} style={{ display: "grid", gridTemplateColumns: "28px minmax(0,1fr) auto", alignItems: "center", gap: 4 }}>
                    <input type="checkbox" className="check" checked={sel.has(i.id)} onChange={() => toggle(i.id)} aria-label={`Selecionar ${i.title} para o prompt`} />
                    <ItemRow item={i} />
                    <select className="select" style={{ width: "auto", minHeight: 30, fontSize: "calc(12.5 * var(--u))" }} value={i.purpose || ""} onChange={(e) => setLink(i.id, { purpose: e.target.value || null })} aria-label="Finalidade">
                      <option value="">Finalidade…</option>{Object.entries(PURPOSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
      {edit && <ProjDialog p={p} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); }} />}
      {addOpen && <AddRef projectId={id} onClose={() => { setAddOpen(false); reload(); }} />}
      {promptOpen && <PromptGen project={p} ids={[...sel]} onClose={() => setPromptOpen(false)} />}
    </div>
  );
}

function AddRef({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<Item[]>([]);
  const [erro, setErro] = useState(false);
  const [purpose, setPurpose] = useState("");
  useEffect(() => {
    const t = setTimeout(() => { if (q.trim()) api<{ results: Item[] }>(`search?q=${encodeURIComponent(q)}&limit=12`).then((r) => { setRes(r.results); setErro(false); }).catch(() => setErro(true)); else { setRes([]); setErro(false); } }, 200);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <Dialog title="Vincular referência ao projeto" onClose={onClose}>
      <div className="stack">
        <div className="row-gap">
          <input className="input" style={{ flex: 1 }} autoFocus placeholder="Pesquisar na biblioteca" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="select" style={{ width: "auto" }} value={purpose} onChange={(e) => setPurpose(e.target.value)} aria-label="Finalidade"><option value="">Finalidade…</option>{Object.entries(PURPOSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </div>
        {erro && <div className="notice bad" role="alert">Não consegui pesquisar agora. Verifique a conexão e continue digitando para tentar de novo.</div>}
        <div className="list">
          {res.map((i) => (
            <button key={i.id} className="irow" style={{ border: 0, borderBottom: "1px solid var(--hair-2)", background: "none", textAlign: "left", width: "100%", gridTemplateColumns: "minmax(0,1fr) auto" }}
              onClick={async () => { await api(`projects/${projectId}/items`, { body: { ids: [i.id], purpose: purpose || null } }); toast("Vinculado."); onClose(); }}>
              <span className="t">#{i.seq} {i.title || i.url}</span><Icon name="plus" size={16} />
            </button>
          ))}
        </div>
      </div>
    </Dialog>
  );
}

function PromptGen({ project, ids, onClose }: { project: Proj; ids: string[]; onClose: () => void }) {
  const [goal, setGoal] = useState("");
  const [refine, setRefine] = useState(false);
  const [out, setOut] = useState<{ prompt: string; mode: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const gen = async () => {
    setBusy(true);
    try { setOut(await api(`projects/${project.id}/prompt`, { body: { ids, goal, refine } })); }
    catch (e) { toast((e as Error).message, { error: true }); }
    finally { setBusy(false); }
  };
  return (
    <Dialog wide title="Prompt de implementação" onClose={onClose} footer={out ? <>
      <span className="label" style={{ marginRight: "auto" }}>Gerado por: {out.mode}</span>
      <button className="btn" onClick={async () => { await api("prompts", { body: { title: `Implementação — ${project.name}`, objective: goal || "Implementação com referências da biblioteca", tool: "Claude Code", body: out.prompt, tags: ["implementacao", project.name.toLowerCase()] } }); toast("Salvo em Prompts."); }}>Salvar em Prompts</button>
      <button className="btn primary" onClick={() => { navigator.clipboard.writeText(out.prompt); toast("Prompt copiado."); }}><Icon name="copy" /> Copiar</button>
    </> : <><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy} onClick={gen}>{busy && <span className="spinner" />} Gerar</button></>}>
      {!out ? (
        <div className="stack">
          <p className="muted" style={{ margin: 0 }}>{ids.length} referência(s) selecionada(s) de {project.name}. O prompt combina finalidade, instalação, requisitos e suas anotações.</p>
          <label className="field"><span>Objetivo</span><textarea className="textarea" autoFocus value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Ex.: implementar autenticação e notificações push no DuoMente" /></label>
          <label className="row-gap"><input type="checkbox" className="check" checked={refine} onChange={(e) => setRefine(e.target.checked)} /> Refinar com IA (usa seu provedor e seus limites)</label>
        </div>
      ) : <div className="excerpt" style={{ maxHeight: "55vh", color: "var(--ink-2)" }}><Markdown text={out.prompt} /></div>}
    </Dialog>
  );
}

function Inner() {
  const id = useSearchParams().get("id");
  return id ? <Detail id={id} /> : <List />;
}
export default function Page() {
  return <Suspense><Inner /></Suspense>;
}
