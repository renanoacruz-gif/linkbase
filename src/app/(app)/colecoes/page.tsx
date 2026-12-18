"use client";
import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api, changed, toast, useApi } from "@/client/api";
import { usePagedList } from "@/client/paged";
import { idb } from "@/client/idb";
import { ItemRow, SkeletonList, type Item } from "@/components/ItemViews";
import { Icon } from "@/components/icons";
import { Dialog, Empty } from "@/components/ui";
import { confirmDialog } from "@/components/Shell";
import { COLLECTION_IDEAS } from "@/lib/taxonomy";
import { compartilhar } from "@/client/share";

type Col = { id: string; name: string; description: string | null; items: number; updated_at: string };

function List() {
  const { data, loading, reload } = useApi<{ collections: Col[] }>("collections", { offline: async () => ({ collections: (await idb.all("collections")) as Col[] }) });
  const [edit, setEdit] = useState<Partial<Col> | null>(null);
  const cols = data?.collections || [];
  const create = async (name: string, description?: string) => {
    await api("collections", { body: { name, description } });
    toast(`Coleção “${name}” criada.`);
    reload();
  };
  return (
    <div className="content">
      <div className="page-head">
        <div><h1>Coleções</h1><p className="sub">Conjuntos personalizados de referências. Um item pode estar em várias coleções.</p></div>
        <div className="actions"><button className="btn primary" onClick={() => setEdit({})}><Icon name="plus" /> Nova coleção</button></div>
      </div>
      {loading && !data ? <SkeletonList n={4} /> : (
        <>
          {cols.length > 0 && (
            <div className="list">
              {cols.map((c) => (
                <Link key={c.id} href={`/colecoes?id=${c.id}`} className="irow">
                  <span className="fav"><Icon name="collection" size={17} /></span>
                  <span style={{ minWidth: 0 }}><span className="t" style={{ display: "block" }}>{c.name}</span><span className="s" style={{ display: "block" }}>{c.description || "Sem descrição"}</span></span>
                  <span className="meta"><span className="callno" title="Código desta ficha na sua biblioteca">{c.items} ref.</span></span>
                </Link>
              ))}
            </div>
          )}
          {cols.length === 0 && <Empty title="Nenhuma coleção ainda.">Escolha uma sugestão para começar, ou use “Nova coleção” para criar do zero.</Empty>}
          <section style={{ marginTop: 26 }}>
            <h3>Sugestões rápidas</h3>
            <div className="idea-grid">{COLLECTION_IDEAS.filter((n) => !cols.some((c) => c.name === n)).map((n) => <button key={n} className="idea" onClick={() => create(n)}><Icon name="plus" size={15} /> {n}</button>)}</div>
          </section>
        </>
      )}
      {edit && <ColDialog col={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}

function ColDialog({ col, onClose, onSaved }: { col: Partial<Col>; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(col.name || "");
  const [description, setDescription] = useState(col.description || "");
  const save = async () => {
    try {
      if (col.id) await api(`collections/${col.id}`, { method: "PATCH", body: { name, description } });
      else await api("collections", { body: { name, description } });
      changed();
      onSaved();
    } catch (e) { toast((e as Error).message, { error: true }); }
  };
  return (
    <Dialog title={col.id ? "Editar coleção" : "Nova coleção"} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!name.trim()} onClick={save}>Salvar</button></>}>
      <div className="stack">
        <label className="field"><span>Nome</span><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field"><span>Descrição</span><textarea className="textarea" style={{ minHeight: 70 }} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      </div>
    </Dialog>
  );
}

function Detail({ id }: { id: string }) {
  const router = useRouter();
  const { data: cols } = useApi<{ collections: Col[] }>("collections");
  const col = cols?.collections.find((c) => c.id === id);
  // Coleção inteira, 80 por vez (o servidor entrega no máximo 200 por pedido; antes pedia 500 e recebia 200 sem aviso).
  const { items, total, ready, loading, loadingMore, hasMore, loadMore, reload } = usePagedList<Item>(`items?collection=${id}&sort=recent`, { scope: "items", pageSize: 80 });
  const data = ready ? { items, total } : undefined;
  const [edit, setEdit] = useState(false);
  return (
    <div className="content">
      <Link href="/colecoes" className="btn ghost sm" style={{ marginBottom: 14 }}><Icon name="chevronLeft" /> Coleções</Link>
      <div className="page-head">
        <div><h1>{col?.name || "Coleção"}</h1><p className="sub">{col?.description || ""}{data ? ` ${data.items.length < data.total ? `${data.items.length} de ${data.total}` : data.total} referência(s).` : ""}</p></div>
        <div className="actions">
          <button className="btn" onClick={() => compartilhar({ title: col?.name || "Coleção", text: [col?.name, ...(data?.items || []).filter((i) => i.url).map((i) => `${i.title || i.url} — ${i.url}`)].filter(Boolean).join("\n") })} disabled={!data?.items.length}><Icon name="share" /> Compartilhar</button>
          <button className="btn" onClick={() => setEdit(true)}><Icon name="edit" /> Editar</button>
          <button className="btn danger" onClick={async () => { if (await confirmDialog("Excluir esta coleção?", { detail: "As referências continuam na biblioteca.", danger: true, confirm: "Excluir" })) { await api(`collections/${id}`, { method: "DELETE" }); changed(); router.push("/colecoes"); } }}><Icon name="trash" /></button>
        </div>
      </div>
      {loading && !data ? <SkeletonList /> : !data?.items.length ? <Empty title="Coleção vazia.">Adicione referências pela ficha (botão Coleção) ou pela seleção múltipla na Biblioteca.</Empty> : (
        <div className="list">
          {data.items.map((i) => (
            <div key={i.id} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", alignItems: "center" }}>
              <ItemRow item={i} />
              <button className="btn ghost icon sm" aria-label="Remover da coleção" title="Remover da coleção" onClick={async () => { await api(`collections/${id}/items/${i.id}`, { method: "DELETE" }); reload(); }}><Icon name="x" /></button>
            </div>
          ))}
          {hasMore && <div style={{ padding: 16, textAlign: "center" }}><button className="btn" disabled={loadingMore} onClick={loadMore}>{loadingMore ? "Carregando…" : `Carregar mais (${total - items.length})`}</button></div>}
        </div>
      )}
      {edit && col && <ColDialog col={col} onClose={() => setEdit(false)} onSaved={() => setEdit(false)} />}
    </div>
  );
}

function Inner() {
  const id = useSearchParams().get("id");
  return id ? <Detail id={id} /> : <List />;
}
export default function Page() {
  return <Suspense><Inner /></Suspense>;
}
