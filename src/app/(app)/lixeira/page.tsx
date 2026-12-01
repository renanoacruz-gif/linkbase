"use client";
import { api, changed, toast, useApi } from "@/client/api";
import { Icon } from "@/components/icons";
import { Empty, fmtDate } from "@/components/ui";
import { confirmDialog } from "@/components/Shell";

type Row = { id: string; seq: number; kind: string; title: string | null; url: string | null; domain: string | null; deleted_at: string; files: number; bytes: number };
type Trash = { items: Row[]; total: number; files: number; bytes: number };
type Purged = { items: number; files: number; bytes: number };

const size = (b: number) => (b >= 1024 ** 2 ? `${(b / 1024 ** 2).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const arquivos = (files: number, bytes: number) => (files ? `${pl(files, "arquivo, print ou imagem", "arquivos, prints e imagens")} (${size(bytes)})` : "nenhum arquivo, print ou imagem");

export default function TrashPage() {
  const { data, loading, reload } = useApi<Trash>("trash");
  const items = data?.items || [];

  const restore = async (r: Row) => {
    await api(`items/${r.id}/restore`, { method: "POST" });
    changed();
    toast("Referência restaurada.");
  };
  const purge = async (rows: Row[], all: boolean) => {
    const files = rows.reduce((n, r) => n + r.files, 0), bytes = rows.reduce((n, r) => n + r.bytes, 0);
    const msg = all ? `Esvaziar a Lixeira (${pl(rows.length, "referência", "referências")})?` : `Excluir definitivamente “${rows[0].title || rows[0].url || "esta referência"}”?`;
    const detail = `Serão apagados do banco de dados, na hora: ${all ? "as referências" : "a referência"} e ${arquivos(files, bytes)}. Não dá para desfazer. Nada é apagado sozinho: só quando você confirma aqui.`;
    if (!(await confirmDialog(msg, { detail, danger: true, confirm: all ? "Esvaziar Lixeira" : "Excluir definitivamente" }))) return;
    try {
      const r = await api<Purged>("trash/purge", { body: all ? { all: true, confirm: true } : { ids: rows.map((x) => x.id), confirm: true } });
      toast(`Removido de vez: ${pl(r.items, "referência", "referências")}${r.files ? ` e ${pl(r.files, "arquivo", "arquivos")} (${size(r.bytes)})` : ""}.`);
      changed();
      reload();
    } catch (e) { toast((e as Error).message, { error: true }); }
  };

  return (
    <div className="content">
      <div className="page-head">
        <div><h1>Lixeira</h1><p className="sub">Referências excluídas ficam aqui, com seus arquivos, prints e imagens, até você restaurá-las ou removê-las de vez. O LinkBase não apaga nada da Lixeira sozinho.</p></div>
        <div className="actions"><button className="btn danger" disabled={!items.length} onClick={() => purge(items, true)}><Icon name="trash" /> Esvaziar Lixeira</button></div>
      </div>
      {loading && !data ? <p className="muted">Carregando…</p> : items.length === 0 ? <Empty title="A Lixeira está vazia.">Quando você excluir uma referência, ela aparece aqui.</Empty> : (
        <div className="list" aria-label="Referências na Lixeira">
          {items.map((r) => (
            <div key={r.id} className="irow" style={{ cursor: "default" }}>
              <span className="fav"><Icon name="trash" size={17} /></span>
              <span style={{ minWidth: 0 }}>
                <span className="t" style={{ display: "block" }}>{r.title || r.url || "(sem título)"}</span>
                <span className="s" style={{ display: "block" }}>Excluída em {fmtDate(r.deleted_at)} · {r.files ? arquivos(r.files, r.bytes) : "sem arquivos"}</span>
              </span>
              <span className="meta row-gap">
                <button className="btn sm" onClick={() => restore(r)}><Icon name="refresh" /> Restaurar</button>
                <button className="btn sm danger quiet" onClick={() => purge([r], false)}><Icon name="trash" /> Excluir definitivamente</button>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
