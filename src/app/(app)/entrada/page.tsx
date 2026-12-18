"use client";
import { useState } from "react";
import Link from "next/link";
import { api, changed, toast, useApi, useJobs, bus } from "@/client/api";
import { ItemRow, SkeletonList, type Item } from "@/components/ItemViews";
import { Icon } from "@/components/icons";
import { Empty, Seg } from "@/components/ui";
import { confirmDialog } from "@/components/Shell";
import { PURPOSES, RELATION_TYPES } from "@/lib/taxonomy";

type Rec = Record<string, unknown>;
type Inbox = { processing: Item[]; identify: Item[]; errors: Item[]; review: Item[]; unavailable: Item[]; projectSuggestions: Rec[]; relationSuggestions: Rec[]; conflicts: Rec[] };

export default function InboxPage() {
  const { data, loading, reload } = useApi<Inbox>("inbox", { scope: "items" });
  const jobs = useJobs();
  const [tab, setTab] = useState("tudo");
  const dupes = (data?.relationSuggestions || []).filter((r) => r.type === "duplicata");
  const rels = (data?.relationSuggestions || []).filter((r) => r.type !== "duplicata");
  const sections = [
    { key: "processando", label: "Em análise", n: data?.processing.length || 0 },
    { key: "identificar", label: "Identificar", n: data?.identify.length || 0 },
    { key: "duplicidades", label: "Duplicidades", n: dupes.length },
    { key: "sugestoes", label: "Sugestões", n: (data?.projectSuggestions.length || 0) + rels.length },
    { key: "revisar", label: "Revisar", n: (data?.review.length || 0) + (data?.unavailable.length || 0) + (data?.errors.length || 0) },
    { key: "conflitos", label: "Conflitos", n: data?.conflicts.length || 0 },
  ];
  const show = (k: string) => tab === "tudo" || tab === k;
  const rel = async (id: unknown, status: string) => { await api(`relations/${id}`, { method: "PATCH", body: { status } }); reload(); changed("items"); };
  const proj = async (pid: unknown, iid: unknown, status: string, purpose?: string) => { await api(`projects/${pid}/items/${iid}`, { method: "PATCH", body: { status, ...(purpose ? { purpose } : {}) } }); reload(); };
  const merge = async (r: Rec) => {
    // mantém o registro mais antigo (número de chamada menor)
    const [keep, drop] = Number(r.a_seq) <= Number(r.b_seq) ? [r.a_id, r.b_id] : [r.b_id, r.a_id];
    const [ks, ds] = Number(r.a_seq) <= Number(r.b_seq) ? [r.a_seq, r.b_seq] : [r.b_seq, r.a_seq];
    if (!(await confirmDialog(`Mesclar #${ds} em #${ks}?`, { detail: "Tags, categorias, anotações, coleções e projetos são combinados. O registro mesclado fica no histórico.", confirm: "Mesclar" }))) return;
    await api("duplicates/merge", { body: { keep, remove: drop } });
    toast("Registros mesclados.");
    reload();
    changed();
  };
  const total = sections.reduce((a, s) => a + s.n, 0);

  const retryBtn = (cls: string) => <button className={`btn ${cls}`.trim()} onClick={async () => { await api("items/bulk", { body: { ids: data!.errors.map((i) => i.id), action: "analyze" } }); bus.emit("jobs"); toast("Novas tentativas na fila."); }}><Icon name="refresh" /> Tentar novamente as falhas</button>;
  return (
    <div className="content wide">
      <div className="page-head">
        <div>
          <h1>Caixa de entrada</h1>
          <p className="sub">Sua fila de triagem: itens recém-adicionados, em análise, sem identificação, duplicados ou com falha.{jobs && jobs.queued + jobs.running > 0 ? ` ${jobs.queued + jobs.running} na fila agora.` : ""}</p>
        </div>
        <div className="actions">
          {(data?.errors.length || 0) > 0 && retryBtn("d-only")}
        </div>
      </div>
      <div className="chips scroll" style={{ marginBottom: 18 }}>
        <Seg label="Seções" value={tab} onChange={setTab} options={[{ value: "tudo", label: `Tudo · ${total}` }, ...sections.map((s) => ({ value: s.key, label: `${s.label}${s.n ? ` · ${s.n}` : ""}` }))]} />
      </div>
      {(data?.errors.length || 0) > 0 && <div className="m-only" style={{ marginBottom: 14 }}>{retryBtn("")}</div>}
      {loading && !data ? <SkeletonList /> : !data ? null : total === 0 ? (
        <Empty title="Tudo em ordem." center>Nenhum conteúdo pendente, duplicado ou aguardando decisão.</Empty>
      ) : (
        <div className="stack-l">
          {show("processando") && data.processing.length > 0 && <Section title="Em análise" sub="Lendo páginas, consultando APIs e classificando em segundo plano. Você pode continuar adicionando."><div className="list">{data.processing.map((i) => <ItemRow key={i.id} item={i} />)}</div></Section>}
          {show("identificar") && data.identify.length > 0 && <Section title="Pendentes de identificação" sub="Chegaram sem endereço completo. Abra para localizar candidatos ou informar o link — nenhum endereço é inventado."><div className="list">{data.identify.map((i) => <ItemRow key={i.id} item={i} />)}</div></Section>}
          {show("duplicidades") && dupes.length > 0 && (
            <Section title="Possíveis duplicidades" sub="Mesclar combina as informações; manter vincula os dois registros sem apagar nada.">
              {dupes.map((r) => (
                <div key={r.id as string} className="rel" style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
                  <span style={{ minWidth: 0 }}>
                    <Link href={`/ficha?id=${r.a_id}`} className="ellipsis" style={{ display: "block" }}>#{r.a_seq as number} {(r.a_title as string) || (r.a_url as string)}</Link>
                    <Link href={`/ficha?id=${r.b_id}`} className="ellipsis muted" style={{ display: "block" }}>#{r.b_seq as number} {(r.b_title as string) || (r.b_url as string)}</Link>
                    <span className="why">{r.reason as string}</span>
                  </span>
                  <span className="row-gap" style={{ gap: 6 }}>
                    <button className="btn sm" onClick={() => merge(r)}><Icon name="merge" /> Mesclar</button>
                    <button className="btn sm" onClick={() => rel(r.id, "confirmada")}>Manter e vincular</button>
                    <button className="btn sm ghost" onClick={() => rel(r.id, "rejeitada")}>Não é duplicata</button>
                  </span>
                </div>
              ))}
            </Section>
          )}
          {show("sugestoes") && data.projectSuggestions.length > 0 && (
            <Section title="Sugestões para seus projetos" sub="Relações encontradas entre conteúdos e projetos. Aceite, ajuste a finalidade ou rejeite.">
              {data.projectSuggestions.map((s) => (
                <div key={`${s.project_id}-${s.id}`} className="rel" style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
                  <span style={{ minWidth: 0 }}>
                    <span className="ellipsis" style={{ display: "block" }}><Link href={`/ficha?id=${s.id}`}>#{s.seq as number} {(s.title as string) || (s.url as string)}</Link> <span className="muted">→</span> <Link href={`/projetos?id=${s.project_id}`}><b style={{ fontWeight: 500 }}>{s.project_name as string}</b></Link></span>
                    <span className="why">{s.reason as string}</span>
                  </span>
                  <span className="row-gap" style={{ gap: 6 }}>
                    <select className="select" style={{ width: "auto", minHeight: 30, fontSize: "calc(12.5 * var(--u))" }} defaultValue={(s.purpose as string) || ""} aria-label="Finalidade" id={`p-${s.project_id}-${s.id}`}>
                      <option value="">Finalidade…</option>{Object.entries(PURPOSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                    <button className="btn sm" onClick={() => proj(s.project_id, s.id, "aceita", (document.getElementById(`p-${s.project_id}-${s.id}`) as HTMLSelectElement)?.value)}><Icon name="check" /> Aceitar</button>
                    <button className="btn sm ghost" onClick={() => proj(s.project_id, s.id, "rejeitada")}>Rejeitar</button>
                  </span>
                </div>
              ))}
            </Section>
          )}
          {show("sugestoes") && rels.length > 0 && (
            <Section title="Conexões sugeridas" sub="Guias ligados a ferramentas oficiais, repositórios, documentação e alternativas.">
              {rels.map((r) => (
                <div key={r.id as string} className="rel">
                  <span className="seal">{RELATION_TYPES[r.type as string]}</span>
                  <span style={{ minWidth: 0 }}>
                    <span className="ellipsis" style={{ display: "block" }}><Link href={`/ficha?id=${r.a_id}`}>#{r.a_seq as number} {r.a_title as string}</Link> <span className="muted">→</span> <Link href={`/ficha?id=${r.b_id}`}>#{r.b_seq as number} {r.b_title as string}</Link></span>
                    <span className="why">{r.reason as string}</span>
                  </span>
                  <span className="row-gap" style={{ gap: 4 }}>
                    <button className="btn sm icon ghost" aria-label="Confirmar" onClick={() => rel(r.id, "confirmada")}><Icon name="check" /></button>
                    <button className="btn sm icon ghost" aria-label="Rejeitar" onClick={() => rel(r.id, "rejeitada")}><Icon name="x" /></button>
                  </span>
                </div>
              ))}
            </Section>
          )}
          {show("revisar") && data.review.length > 0 && <Section title="Precisam ser reavaliados" sub="A verificação periódica encontrou mudanças. Os dados anteriores foram preservados no histórico."><div className="list">{data.review.map((i) => <ItemRow key={i.id} item={i} />)}</div></Section>}
          {show("revisar") && data.unavailable.length > 0 && <Section title="Indisponíveis, privados ou bloqueados" sub="As informações já salvas continuam disponíveis."><div className="list">{data.unavailable.map((i) => <ItemRow key={i.id} item={i} />)}</div></Section>}
          {show("revisar") && data.errors.filter((e) => !data.unavailable.some((u) => u.id === e.id)).length > 0 && <Section title="Análises com falha ou parciais"><div className="list">{data.errors.filter((e) => !data.unavailable.some((u) => u.id === e.id)).map((i) => <ItemRow key={i.id} item={i} />)}</div></Section>}
          {show("conflitos") && data.conflicts.length > 0 && (
            <Section title="Conflitos de sincronização" sub="A mesma referência foi alterada em dois dispositivos. Escolha qual versão vale.">
              {data.conflicts.map((c) => (
                <div key={c.id as string} className="rel" style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
                  <span style={{ minWidth: 0 }}>
                    <Link href={`/ficha?id=${c.entity_id}`}><b style={{ fontWeight: 500 }}>{((c.remote as Rec).title as string) || "Referência"}</b></Link>
                    <span className="why" style={{ display: "block" }}>Neste dispositivo: {Object.keys(c.local as Rec).filter((k) => k !== "base_version").map((k) => `${k} = ${JSON.stringify((c.local as Rec)[k]).slice(0, 60)}`).join("; ")}</span>
                  </span>
                  <span className="row-gap" style={{ gap: 6 }}>
                    <button className="btn sm" onClick={async () => { await api(`conflicts/${c.id}/resolve`, { body: { choice: "local" } }); reload(); changed(); }}>Usar a deste dispositivo</button>
                    <button className="btn sm ghost" onClick={async () => { await api(`conflicts/${c.id}/resolve`, { body: { choice: "remote" } }); reload(); }}>Manter a do servidor</button>
                  </span>
                </div>
              ))}
            </Section>
          )}
        </div>
      )}
    </div>
  );
}

function Section({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="section-head" style={{ display: "block" }}><h2>{title}</h2>{sub && <p className="label" style={{ margin: "4px 0 0" }}>{sub}</p>}</div>
      {children}
    </section>
  );
}
