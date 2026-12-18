"use client";
import { Suspense, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { api, bus, changed, toast, useApi } from "@/client/api";
import { Icon } from "@/components/icons";
import { Seg, fmtDate } from "@/components/ui";
import { handleFiles } from "@/components/Shell";

type Report = { format: string; lines: number; recognized: number; created: number; complete: number; incomplete: number; duplicates: number; blocked?: number; duplicateList: { input: string; existingSeq: number }[]; invalid: string[]; skipped: string[]; declared: number | null; difference: number | null; byDeclaredType: Record<string, number> };
type Batch = { id: string; source: string; label: string; declared_total: number | null; report: Report; created_at: string };

const MODES = [
  { value: "base_inicial", label: "Lista de referências", hint: "Lista com títulos, datas, tipos, domínios e endereços (um por linha, tabela Markdown, CSV ou JSON). Linhas sem endereço viram pendentes de identificação. O total declarado é opcional e serve para auditar a importação." },
  { value: "whatsapp", label: "WhatsApp", hint: "Arquivo .txt exportado de uma conversa (Mais → Exportar conversa → Sem mídia). Cada link guarda a data e a mensagem original." },
  { value: "favoritos", label: "Favoritos", hint: "Arquivo HTML exportado do Chrome, Edge, Firefox ou Safari. As pastas viram tags." },
  { value: "arquivo", label: "CSV · JSON · MD · TXT", hint: "Colunas reconhecidas: título, url, data, tipo, domínio, notas, tags (em português ou inglês)." },
  { value: "documentos", label: "PDFs e documentos", hint: "O texto é extraído para busca. Documentos ficam privados por padrão." },
] as const;

function Inner() {
  const sp = useSearchParams();
  const [mode, setMode] = useState<string>(sp.get("tipo") || "favoritos");
  const [text, setText] = useState("");
  const [declared, setDeclared] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ batchId: string; report: Report } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const { data: batches, reload } = useApi<{ batches: Batch[] }>("import/batches");
  const m = MODES.find((x) => x.value === mode)!;

  const runText = async () => {
    setBusy(true);
    try {
      const r = await api<{ batchId: string; report: Report }>("import", { body: { text, format: mode === "arquivo" ? null : mode === "base_inicial" ? "base_inicial" : mode, declared_total: mode === "base_inicial" ? declared : null, label: mode === "base_inicial" ? label : null } });
      setResult(r);
      setText("");
      bus.emit("jobs");
      changed();
      reload();
    } catch (e) { toast((e as Error).message, { error: true }); }
    finally { setBusy(false); }
  };
  const runFile = async (files: File[]) => {
    if (mode === "documentos") { await handleFiles(files); return; }
    setBusy(true);
    try {
      for (const f of files) {
        const fd = new FormData();
        fd.append("file", f);
        if (mode !== "arquivo") fd.append("format", mode);
        if (mode === "base_inicial") { fd.append("declared_total", declared); fd.append("label", label); }
        setResult(await api("import", { form: fd }));
      }
      bus.emit("jobs");
      changed();
      reload();
    } catch (e) { toast((e as Error).message, { error: true }); }
    finally { setBusy(false); }
  };

  return (
    <div className="content">
      <div className="page-head"><div><h1>Importar</h1><p className="sub">Traga referências de conversas, favoritos, planilhas e documentos. Nada é inventado: o que não tem endereço fica pendente de identificação.</p></div></div>
      <div className="chips scroll" style={{ marginBottom: 16 }}><Seg label="Origem" value={mode} onChange={(v) => { setMode(v); setResult(null); }} options={MODES.map((x) => ({ value: x.value, label: x.label }))} /></div>
      <p className="muted" style={{ marginTop: 0 }}>{m.hint}</p>
      {mode === "base_inicial" && (
        <div className="form-grid" style={{ marginBottom: 14 }}>
          <label className="field"><span>Total declarado</span><input className="input num" inputMode="numeric" value={declared} onChange={(e) => setDeclared(e.target.value.replace(/\D/g, ""))} /><span className="hint">Opcional. Informe quantas referências a lista deveria ter para o LinkBase conferir com o reconhecido.</span></label>
          <label className="field"><span>Identificação da importação</span><input className="input" value={label} onChange={(e) => setLabel(e.target.value)} /></label>
        </div>
      )}
      <div className="stack">
        {mode !== "documentos" && <textarea className="textarea" style={{ minHeight: 180 }} value={text} onChange={(e) => setText(e.target.value)} placeholder={mode === "favoritos" ? "Cole aqui o HTML dos favoritos ou escolha o arquivo abaixo" : "Cole aqui o conteúdo ou escolha um arquivo abaixo"} aria-label="Conteúdo para importar" />}
        <input ref={fileRef} type="file" hidden multiple accept={mode === "documentos" ? ".pdf,.doc,.docx,.txt,.md" : mode === "favoritos" ? ".html,.htm" : mode === "whatsapp" ? ".txt" : ".txt,.csv,.tsv,.json,.md,.markdown,.html"} onChange={(e) => { const f = [...(e.target.files || [])]; e.target.value = ""; if (f.length) runFile(f); }} />
        <div className="row-gap">
          {mode !== "documentos" && <button className="btn primary" disabled={busy || !text.trim()} onClick={runText}>{busy ? <span className="spinner" /> : <Icon name="check" />} Importar texto</button>}
          <button className={`btn${mode === "documentos" ? " primary" : ""}`} disabled={busy} onClick={() => fileRef.current?.click()}><Icon name="upload" /> Escolher arquivo</button>
          <span className="label">Também é possível arrastar arquivos para qualquer tela.</span>
        </div>
      </div>
      {result && <Audit batchId={result.batchId} report={result.report} />}
      {(batches?.batches.length || 0) > 0 && (
        <section style={{ marginTop: 34 }}>
          <div className="section-head"><h2>Importações anteriores</h2></div>
          <div className="list">
            {batches!.batches.map((b) => (
              <button key={b.id} className="mini" style={{ width: "100%", background: "none", border: 0, borderBottom: "1px solid var(--hair-2)", color: "inherit", textAlign: "left", cursor: "pointer" }} onClick={() => setResult({ batchId: b.id, report: b.report })}>
                <span className="seal">{b.source.replace("_", " ")}</span>
                <span className="t ellipsis" style={{ flex: 1 }}>{b.label}</span>
                <span className="muted num" style={{ fontSize: "calc(12.5 * var(--u))" }}>{b.report?.created ?? 0} novas · {b.report?.duplicates ?? 0} dup. · {fmtDate(b.created_at)}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function Audit({ batchId, report: r }: { batchId: string; report: Report }) {
  const { data } = useApi<{ live: { total: number; analyzed: number; processing: number; errors: number; incomplete: number; verified: number; unavailable: number } }>(`import/batches/${batchId}`, { scope: "items" });
  const live = data?.live;
  const pct = live && live.total ? Math.round(((live.analyzed + live.errors + live.incomplete) / live.total) * 100) : 0;
  return (
    <section className="panel" style={{ marginTop: 24 }} aria-live="polite">
      <header><h2>Auditoria da importação</h2><span className="label">formato detectado: {r.format}</span></header>
      <div className="kpis">
        {r.declared != null && <div><b>{r.declared}</b>declarados</div>}
        <div><b>{r.recognized}</b>reconhecidos</div>
        <div><b>{r.created}</b>novos registros</div>
        <div><b>{r.complete}</b>com endereço</div>
        <div><b className={r.incomplete ? "warn" : ""}>{r.incomplete}</b>a identificar</div>
        <div><b>{r.duplicates}</b>duplicados</div>
        {!!r.blocked && <div><b className="warn">{r.blocked}</b>acima do limite</div>}
      </div>
      {!!r.blocked && <div className="notice warn" style={{ marginTop: 14 }}><Icon name="warning" /><div>{r.blocked} registro(s) não foram salvos: o plano Grátis comporta 300 itens. Os que entraram continuam seus, e você segue buscando e exportando. Veja Grátis × Pro em Configurações → Plano e uso.</div></div>}
      {r.declared != null && (
        <div className={`notice ${r.difference === 0 ? "" : "warn"}`} style={{ marginTop: 14 }}>
          <Icon name={r.difference === 0 ? "check" : "warning"} />
          <div>{r.difference === 0 ? "A quantidade reconhecida confere com o total declarado." : `Diferença de ${Math.abs(r.difference || 0)} entre o declarado (${r.declared}) e o reconhecido (${r.recognized}). ${(r.difference || 0) > 0 ? "Verifique linhas ignoradas abaixo ou se a lista enviada está completa." : "Há mais linhas reconhecidas que o declarado — confira duplicidades."}`}
            {r.recognized !== r.created + r.duplicates + (r.blocked ?? 0) ? ` ${r.recognized - r.created - r.duplicates - (r.blocked ?? 0)} entrada(s) inválida(s).` : ""}
          </div>
        </div>
      )}
      {live && (
        <div style={{ marginTop: 16 }}>
          <div className="row-gap label" style={{ marginBottom: 6 }}>Processamento: {live.analyzed} analisados · {live.processing} na fila · {live.incomplete} aguardando identificação · {live.errors} falhas · {live.unavailable} indisponíveis</div>
          <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%` }} /></div>
        </div>
      )}
      {Object.keys(r.byDeclaredType || {}).length > 0 && <p className="label">Tipos informados na origem: {Object.entries(r.byDeclaredType).map(([k, v]) => `${k.replace("_", " ")} ${v}`).join(" · ")}</p>}
      {r.duplicateList?.length > 0 && <details style={{ marginTop: 10 }}><summary className="label" style={{ cursor: "pointer" }}>Duplicados ({r.duplicateList.length}) — informações complementares foram anexadas ao registro existente</summary>{r.duplicateList.map((d, i) => <div key={i} className="mini"><span className="callno" title="Código desta ficha na sua biblioteca">#{d.existingSeq}</span><span className="muted ellipsis">{d.input}</span></div>)}</details>}
      {r.skipped?.length > 0 && <details style={{ marginTop: 10 }}><summary className="label" style={{ cursor: "pointer" }}>Linhas não reconhecidas ({r.skipped.length})</summary>{r.skipped.map((s, i) => <div key={i} className="mini muted">{s}</div>)}</details>}
      {r.invalid?.length > 0 && <details style={{ marginTop: 10 }}><summary className="label" style={{ cursor: "pointer" }}>Endereços inválidos ({r.invalid.length})</summary>{r.invalid.map((s, i) => <div key={i} className="mini muted">{s}</div>)}</details>}
      <div className="row-gap" style={{ marginTop: 14 }}>
        <Link className="btn" href="/entrada">Abrir Caixa de entrada</Link>
        <Link className="btn ghost" href="/biblioteca?complete=incompleto">Ver pendentes de identificação</Link>
      </div>
    </section>
  );
}

export default function Page() {
  return <Suspense><Inner /></Suspense>;
}
