"use client";
import { useEffect, useState } from "react";
import { bus, toast } from "@/client/api";
import { naoAplicadas, reenviarNaoAplicada, descartarNaoAplicada } from "@/client/sync";
import { Icon } from "@/components/icons";
import { confirmDialog } from "@/components/Shell";

// Alterações feitas sem conexão que o servidor recusou (validação, limite do plano, item que não existe mais).
// Ficam guardadas inteiras no aparelho até o usuário reenviar, copiar o conteúdo ou descartar.
type Item = Awaited<ReturnType<typeof naoAplicadas>>[number];

const resumo = (o: Item) => (o.op === "create" ? o.text || "" : o.op === "delete" ? "Excluir referência" : Object.entries(o.fields || {}).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join("\n"));
const rotulo = (o: Item) => (o.op === "create" ? "Novo item" : o.op === "delete" ? "Exclusão" : "Edição");

export function NaoAplicadas() {
  const [lista, setLista] = useState<Item[]>([]);
  const load = () => naoAplicadas().then(setLista);
  useEffect(() => {
    load();
    return bus.on("outbox", load);
  }, []);
  if (!lista.length) return null;
  return (
    <div className="setting" style={{ display: "block" }} id="nao-aplicadas">
      <div className="txt"><b>Alterações não aplicadas ({lista.length})</b><span>O servidor recusou estas alterações feitas neste aparelho. Elas continuam guardadas aqui: reenvie, copie o conteúdo ou descarte.</span></div>
      {lista.map((o) => (
        <div key={o.qid} className="mini" style={{ alignItems: "flex-start", flexWrap: "wrap", gap: 8 }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            <b>{rotulo(o)}</b> <span className="muted" style={{ fontSize: "calc(12.5 * var(--u))" }}>— {o.rejected?.error}</span>
            <div className="ellipsis muted" style={{ fontSize: "calc(12.5 * var(--u))", whiteSpace: "pre-line", maxHeight: 54, overflow: "hidden" }}>{resumo(o).slice(0, 240)}</div>
          </div>
          <button className="btn sm" onClick={() => reenviarNaoAplicada(o.qid!)}><Icon name="refresh" /> Tentar de novo</button>
          <button className="btn sm" onClick={async () => { await navigator.clipboard?.writeText(resumo(o)).catch(() => {}); toast("Conteúdo copiado."); }}>Copiar</button>
          <button className="btn sm ghost danger" onClick={async () => { if (await confirmDialog("Descartar esta alteração?", { detail: "Ela será apagada deste aparelho e não poderá ser recuperada.", confirm: "Descartar", danger: true })) descartarNaoAplicada(o.qid!); }}>Descartar</button>
        </div>
      ))}
    </div>
  );
}
