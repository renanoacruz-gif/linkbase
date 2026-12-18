"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon, TYPE_ICON } from "./icons";
import { ActionMenu, Dialog, Favicon, Markdown, TagEditor, callNo, fmtDate, StatusSeal } from "./ui";
import { confirmDialog } from "./Shell";
import { api, bus, changed, toast, useApi, OfflineError, HttpError } from "@/client/api";
import { patchOffline } from "@/client/sync";
import { idb } from "@/client/idb";
import { CATEGORIES, CATEGORY_BY_SLUG, CONTENT_TYPES, PRICING, OPEN_SOURCE, PLATFORMS, INSTALL_METHODS, PERSONAL_STATUS, LINK_STATUS, RELATION_TYPES, PURPOSES, ANALYSIS_STATUS, label } from "@/lib/taxonomy";
import { hostLabel } from "@/lib/text";
import { compartilhar } from "@/client/share";
import { readNav } from "@/client/navmem";

const ANALYSIS_SOURCE: Record<string, string> = { sessao_usuario: "lido no seu navegador, com a sua sessão", claude: "descrito pelo Claude a partir da página", navegador: "lido no seu navegador pela extensão", assistente: "análise do assistente externo" };
const NEEDS_BROWSER = ["privado", "bloqueado", "indisponivel_temporario"];
const SOURCE_LABEL: Record<string, string> = { extensao: "extensão do navegador", assistente: "assistente externo" };
const SD_KEY: Record<string, string> = { tipo: "Tipo", nome: "Nome", autor: "Autor", publicado: "Publicado em", atualizado: "Atualizado em", preco: "Preço", disponibilidade: "Disponibilidade", nota: "Avaliação", sistema: "Sistema", categoria: "Categoria", local: "Local", inicio: "Início" };
const SD_TYPE: Record<string, string> = { Product: "Produto", Article: "Artigo", NewsArticle: "Notícia", BlogPosting: "Post de blog", TechArticle: "Artigo técnico", SoftwareApplication: "Aplicativo", WebApplication: "Aplicativo web", MobileApplication: "Aplicativo móvel", Course: "Curso", Event: "Evento", Recipe: "Receita", VideoObject: "Vídeo", Book: "Livro", Organization: "Organização", Person: "Pessoa", HowTo: "Tutorial", FAQPage: "Perguntas frequentes", Review: "Avaliação", Offer: "Oferta", Place: "Local", LocalBusiness: "Negócio local" };
const SD_AVAIL: Record<string, string> = { InStock: "Em estoque", OutOfStock: "Esgotado", PreOrder: "Pré-venda", BackOrder: "Sob encomenda", Discontinued: "Fora de linha", OnlineOnly: "Só online", LimitedAvailability: "Estoque limitado", SoldOut: "Esgotado" };
const sdValue = (k: string, v: unknown) => {
  const s = Array.isArray(v) ? (v as string[]).join(" · ") : String(v);
  if (k === "tipo") return s.split(", ").map((t) => SD_TYPE[t] || t).join(", ");
  if (k === "disponibilidade") return SD_AVAIL[s] || s;
  if (/^(publicado|atualizado|inicio)$/.test(k) && !Number.isNaN(Date.parse(s))) return fmtDate(s, { day: "2-digit", month: "long", year: "numeric" });
  return s;
};
const show = (v: unknown) => (Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined && v !== "");

type Rec = Record<string, unknown>;
type Detail = { item: Rec; relations: Rec[]; projects: Rec[]; collections: Rec[]; history: Rec[]; prompts: Rec[]; images?: Rec[] };
const IMG_KIND: Record<string, string> = { print: "print da página", imagem_da_pagina: "imagem da página", diagrama: "diagrama", outro: "imagem" };
const IMG_ORIGIN: Record<string, string> = { assistente: "enviada pelo assistente", extensao: "enviada pela extensão", manual: "enviada por você" };

export function Ficha({ id, compact }: { id: string; compact?: boolean }) {
  const router = useRouter();
  // Registra a reabertura (alimenta "Meu uso" e o resgate semanal). Falha sem conexão é ignorada.
  useEffect(() => { if (id && navigator.onLine) fetch(`/api/items/${id}/open`, { method: "POST" }).then((r) => r.text()).catch(() => {}); }, [id]);
  const { data, error, loading, reload, setData, fromCache } = useApi<Detail>(id ? `items/${id}` : null, {
    scope: "items",
    offline: async () => {
      const it = await idb.get<Rec>("items", id);
      return it ? { item: it, relations: [], projects: [], collections: [], history: [], prompts: [], images: [] } : undefined;
    },
  });
  const [edit, setEdit] = useState(false);
  const [picker, setPicker] = useState<"collection" | "project" | null>(null);
  if (loading && !data) return <div className="ficha"><div className="skeleton" style={{ height: 30, width: "60%" }} /><div className="skeleton" style={{ marginTop: 14, width: "80%" }} /></div>;
  if (error || !data) return <div className="empty"><b>Não foi possível abrir esta ficha.</b>{error}</div>;
  const it = data.item;
  const d = (it.details || {}) as Rec & { github?: Rec; specific?: Rec; limitations?: string[]; video?: Rec; last_check?: { changes: string[]; at: string }; needs_review?: boolean; headings?: string[]; project_applications?: string };

  const patch = async (fields: Rec, quiet = false) => {
    setData({ ...data, item: { ...it, ...fields } });
    try {
      const r = await api<{ item: Rec }>(`items/${it.id}`, { method: "PATCH", body: { ...fields, base_version: it.version } });
      setData({ ...data, item: { ...it, ...r.item, details: d.capture ? { ...((r.item.details as Rec) || {}), capture: d.capture } : r.item.details } });
      if (!quiet) toast("Alteração salva.");
      changed("items");
    } catch (e) {
      if (e instanceof OfflineError) {
        await patchOffline(it.id as string, fields, it.version as number);
        toast("Sem conexão: alteração guardada e será sincronizada.");
      } else if (e instanceof HttpError && e.status === 409) {
        toast(e.message, { error: true });
        reload();
      } else toast((e as Error).message, { error: true });
    }
  };
  const run = async (path: string, body: Rec = {}, msg: string) => {
    try {
      await api(path, { body });
      toast(msg);
      bus.emit("jobs");
      setTimeout(reload, 2500);
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  };
  // Sem pergunta: vai para a Lixeira e o aviso oferece Desfazer (HIG › Alerts: não alertar ações que se desfazem).
  const remove = async () => {
    await api(`items/${it.id}`, { method: "DELETE" });
    changed();
    toast("Referência excluída.", { action: { label: "Desfazer", run: () => api(`items/${it.id}/restore`, { method: "POST" }).then(() => changed()) } });
    // Navegação dentro do app (não history.back): se a Ficha foi aberta por link direto ou recarregada, voltar recarregaria
    // a página e o aviso com Desfazer sumiria junto.
    if (!compact) router.replace(readNav().last || "/biblioteca");
  };

  const gh = d.github as Rec | undefined;
  const asst = ((d.assistant as Rec | undefined) || {}) as Rec;
  const images = data.images || [];
  const submitted = (Array.isArray(d.submitted) ? d.submitted : []) as Rec[];
  const spec = (d.specific || {}) as Rec;
  const cats = ((it.categories as string[]) || []).map((c) => CATEGORY_BY_SLUG[c]?.label || c);
  const technical = ["ferramenta", "aplicativo", "github", "skill", "pacote", "extensao", "api", "site"].includes(it.content_type as string);

  return (
    <article className="ficha" aria-labelledby="ficha-title">
      <span className="tab" aria-label="Número de chamada">{callNo(it)}</span>
      <header className="ficha-head">
        <span className="fav"><Favicon item={it} size={30} /></span>
        <div>
          <div className="row-gap" style={{ gap: 6 }}>
            <span className="seal"><Icon name={TYPE_ICON[it.content_type as string] || "link"} size={11} /> {CONTENT_TYPES[it.content_type as string] || "Link"}</span>
            <StatusSeal item={it} />
            {it.is_private ? <span className="seal"><Icon name="lock" size={11} /> Privado</span> : null}
            {fromCache && <span className="seal warn">Offline</span>}
          </div>
          <h1 id="ficha-title">{(it.title as string) || (it.url as string) || "(sem título)"}</h1>
          {it.url ? <a className="url link" href={it.url as string} target="_blank" rel="noopener noreferrer">{(it.url as string).replace(/^https?:\/\//, "")}</a> : <span className="url">Endereço pendente de identificação{it.domain ? ` · ${it.domain}` : ""}</span>}
        </div>
      </header>

      <div className="row-gap" style={{ margin: "14px 0 0" }}>
        {it.url ? <a className="btn sm primary" href={it.url as string} target="_blank" rel="noopener noreferrer"><Icon name="external" /> Abrir</a> : null}
        <button className="btn sm" onClick={() => patch({ favorite: !it.favorite })} aria-pressed={!!it.favorite}><Icon name="star" className={it.favorite ? "warn" : ""} /> {it.favorite ? "Favorito" : "Favoritar"}</button>
        <select className="select" style={{ width: "auto", minHeight: 30, padding: "4px 30px 4px 10px", fontSize: "calc(12.5 * var(--u))" }} value={it.personal_status as string} onChange={(e) => patch({ personal_status: e.target.value })} aria-label="Minha relação com o conteúdo">
          {Object.entries(PERSONAL_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button className="btn sm d-only" onClick={() => setPicker("collection")}><Icon name="collection" /> Coleção</button>
        <button className="btn sm d-only" onClick={() => setPicker("project")}><Icon name="project" /> Projeto</button>
        <button className="btn sm d-only" onClick={() => setEdit(true)}><Icon name="edit" /> Editar</button>
        <ActionMenu items={[
          { label: "Coleção", icon: "collection", mobileOnly: true, onClick: () => setPicker("collection") },
          { label: "Projeto", icon: "project", mobileOnly: true, onClick: () => setPicker("project") },
          { label: "Editar", icon: "edit", mobileOnly: true, onClick: () => setEdit(true) },
          ...((it.url || it.kind !== "link") ? [{ label: "Reanalisar", icon: "refresh", title: "Analisar novamente com regras locais", onClick: () => run(`items/${it.id}/analyze`, {}, "Nova análise na fila.") }] : []),
          ...((it.url || it.kind !== "link") ? [{ label: "Analisar com IA", icon: "sparkles", onClick: () => run(`items/${it.id}/analyze`, { ai: true }, "Análise com IA na fila (respeita seus limites).") }] : []),
          ...(it.url ? [{ label: "Verificar", icon: "eye", onClick: () => run(`items/${it.id}/check`, {}, "Verificação de disponibilidade na fila.") }] : []),
          { label: "Compartilhar", icon: "share", onClick: () => compartilhar({ title: (it.title as string) || undefined, url: (it.url as string) || undefined, text: it.url ? undefined : (it.summary as string) || (it.title as string) || "" }) },
          { label: "Excluir", icon: "trash", danger: true, onClick: remove },
        ]} />
      </div>

      {it.completeness === "incompleto" && <Identify item={it} onDone={reload} />}
      {d.needs_review && (
        <div className="notice warn" style={{ marginTop: 16 }}><Icon name="warning" />
          <div><b>Precisa ser reavaliado.</b> {(d.last_check?.changes || []).join(" ")} <button className="btn sm" style={{ marginLeft: 8 }} onClick={() => run(`items/${it.id}/analyze`, {}, "Reanálise na fila.")}>Reanalisar agora</button>
            <button className="btn sm ghost" onClick={() => patch({ reviewed: true })}>Marcar como revisado</button></div>
        </div>
      )}
      {(d.limitations || []).length > 0 && (
        <div className="notice" style={{ marginTop: 16 }}><Icon name="info" /><div>{(d.limitations || []).map((l, i) => <div key={i}>{l}</div>)}</div></div>
      )}

      {it.summary ? <p className="lead">{it.summary as string}</p> : it.analysis_status === "pendente" || it.analysis_status === "processando" ? <p className="lead muted">Lendo e interpretando o conteúdo…</p> : null}

      <dl className="kv" style={{ marginTop: 18 }}>
        {show(asst.what_it_is) && <><dt>O que é</dt><dd>{asst.what_it_is as string}</dd></>}
        {show(it.what_it_does) && String(it.what_it_does).trim() !== String(it.summary || "").trim() && <><dt>O que faz</dt><dd>{it.what_it_does as string}</dd></>}
        {show(it.use_cases) && <><dt>{asst.what_it_is || it.analysis_source === "assistente" ? "Onde se aplica" : "Para que serve"}</dt><dd>{it.use_cases as string}</dd></>}
        {show(it.how_to_use) && <><dt>{it.analysis_source === "assistente" ? "Como aplicar" : "Como posso utilizar"}</dt><dd>{it.how_to_use as string}</dd></>}
        {show(d.project_applications) && <><dt>Nos meus projetos</dt><dd>{d.project_applications}</dd></>}
        <dt>Categoria</dt><dd>{cats.join(" · ") || "—"}{it.subcategory ? <span className="muted"> — {it.subcategory as string}</span> : null}</dd>
        {show(it.tags) && <><dt>Tags</dt><dd><span className="chips">{(it.tags as string[]).map((t) => <Link key={t} className="tag" href={`/buscar?q=${encodeURIComponent(t)}`}>{t}</Link>)}</span></dd></>}
        {it.pricing !== "desconhecido" ? <><dt>Preço</dt><dd>{PRICING[it.pricing as string]}</dd></> : null}
        {technical && it.open_source !== "nao_verificado" ? <><dt>Open source</dt><dd>{OPEN_SOURCE[it.open_source as string]}</dd></> : null}
        {show(it.platforms) && <><dt>Plataformas</dt><dd>{(it.platforms as string[]).join(", ")}</dd></>}
        {show(it.install) && <><dt>Instalação</dt><dd>{(it.install as string[]).join(", ")}</dd></>}
        {show(it.requirements) && <><dt>Requisitos</dt><dd>{it.requirements as string}</dd></>}
        {technical && (it.pricing === "desconhecido" || it.open_source === "nao_verificado") ? <><dt>Não identificado</dt><dd className="muted">{[it.pricing === "desconhecido" ? "custo" : "", it.open_source === "nao_verificado" ? "licença aberta (open source)" : ""].filter(Boolean).join(" · ")}</dd></> : null}
        <dt>Data de inclusão</dt><dd className="num">{fmtDate(it.added_at, { day: "2-digit", month: "long", year: "numeric" })}{it.source ? <span className="muted"> · via {SOURCE_LABEL[String(it.source)] || String(it.source).replace("_", " ")}</span> : null}</dd>
        {it.last_checked_at ? <><dt>Última verificação</dt><dd className="num">{fmtDate(it.last_checked_at)} · {label(LINK_STATUS, it.link_status as string)}{it.final_url ? <span className="muted"> → {hostLabel(String(it.final_url).replace(/^https?:\/\//, ""))}</span> : null}</dd></> : null}
        {it.analysis_status !== "concluida" || it.analysis_source || it.analysis_error ? <><dt>Análise</dt><dd>{label(ANALYSIS_STATUS, it.analysis_status as string)}{it.analysis_source ? <span className="muted"> · {String(it.analysis_source).startsWith("ia") ? `IA (${String(it.analysis_source).slice(3)})` : ANALYSIS_SOURCE[String(it.analysis_source)] || "regras locais, sem IA"}</span> : null}{it.analysis_error ? <span className="bad"> · {it.analysis_error as string}</span> : null}</dd></> : null}
      </dl>

      {d.assistant ? <Assistente a={asst} /> : null}
      {images.length > 0 && <Imagens images={images} itemId={it.id as string} reload={reload} />}
      {submitted.length > 0 && (
        <section className="ficha-section">
          <h2>Enviado com o link</h2>
          {submitted.map((e, i) => (
            <div key={i} className="mini" style={{ display: "block" }}>
              <span className="muted num">{fmtDate(e.at, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
              {e.text ? <div style={{ marginTop: 4, whiteSpace: "pre-wrap" }}>{String(e.text)}</div> : null}
              {Array.isArray(e.tags) && e.tags.length > 0 ? <span className="chips" style={{ marginTop: 6 }}>{(e.tags as string[]).map((t) => <span key={t} className="tag">{t}</span>)}</span> : null}
            </div>
          ))}
        </section>
      )}

      {gh && (
        <section className="ficha-section">
          <h2>Repositório GitHub</h2>
          <dl className="kv">
            <dt>Repositório</dt><dd>{gh.fullName as string}{gh.fork ? <span className="muted"> · fork</span> : null}</dd>
            <dt>Linguagem</dt><dd>{[gh.language, ...((gh.languages as string[]) || []).filter((l) => l !== gh.language)].filter(Boolean).join(", ") || "—"}</dd>
            <dt>Licença</dt><dd>{(gh.license as string) || <span className="warn">Sem licença declarada — uso e cópia não estão autorizados por padrão.</span>}</dd>
            <dt>Estrelas</dt><dd className="num">{Number(gh.stars).toLocaleString("pt-BR")} <span className="muted">· não indicam, sozinhas, segurança ou qualidade</span></dd>
            <dt>Última atualização</dt><dd className="num">{fmtDate(gh.pushedAt)} · manutenção <b className={gh.maintenance === "ativo" ? "good" : gh.maintenance === "baixo" || gh.maintenance === "arquivado" ? "warn" : ""}>{gh.maintenance as string}</b></dd>
            {gh.release ? <><dt>Versão</dt><dd>{(gh.release as Rec).tag as string} <span className="muted">· {fmtDate((gh.release as Rec).publishedAt)}</span></dd></> : null}
            {show(gh.requirements) && <><dt>Dependências</dt><dd>{(gh.requirements as string[]).join(", ")}</dd></>}
            {show(gh.installHints) && <><dt>Instalação indicada</dt><dd><div className="stack" style={{ marginTop: 0 }}>{(gh.installHints as string[]).map((c) => <code key={c} style={{ display: "block", fontSize: "calc(12.5 * var(--u))" }}>{c}</code>)}</div><div className="muted" style={{ fontSize: "calc(12.5 * var(--u))", marginTop: 6 }}>O LinkBase nunca executa comandos. Revise a origem antes de rodar.</div></dd></>}
            {gh.homepage ? <><dt>Site</dt><dd><a className="link" href={gh.homepage as string} target="_blank" rel="noopener noreferrer">{gh.homepage as string}</a></dd></> : null}
          </dl>
        </section>
      )}

      {Object.keys(spec).length > 0 && (
        <section className="ficha-section">
          <h2>Análise específica do tipo</h2>
          <dl className="kv">
            {Object.entries(spec).filter(([, v]) => show(v)).map(([k, v]) => (
              <FragmentKV key={k} k={k.replace(/_/g, " ")} v={Array.isArray(v) ? (v as string[]).join(" · ") : typeof v === "object" ? JSON.stringify(v) : String(v)} />
            ))}
          </dl>
          {it.content_type === "skill" && <div className="notice warn" style={{ marginTop: 12 }}><Icon name="warning" /><div>Skills, agentes e plugins podem pedir acesso a arquivos, terminal e rede. Confira permissões e procedência antes de instalar.</div></div>}
        </section>
      )}
      {d.video ? <div className="notice" style={{ marginTop: 16 }}><Icon name="video" /><div>{String((d.video as Rec).note)}</div></div> : null}

      {d.capture ? <Captura cap={d.capture as Rec} /> : it.url && NEEDS_BROWSER.includes(it.link_status as string) ? (
        <div className="notice" style={{ marginTop: 16 }}><Icon name="info" />
          <div><b>O servidor não consegue ler esta página.</b> Abra o link no seu navegador e salve com a extensão do LinkBase: ela lê o conteúdo com a sua sessão e completa esta ficha. <Link className="link" href="/extensao">Instalar a extensão</Link></div>
        </div>
      ) : null}

      <section className="ficha-section">
        <h2>Minhas anotações</h2>
        <Notes item={it} onSave={(f) => patch(f, true)} />
      </section>

      {(data.projects.length > 0 || data.collections.length > 0) && (
        <section className="ficha-section">
          <h2>Projetos e coleções</h2>
          <div className="chips">
            {data.projects.map((p) => <Link key={p.id as string} className={`chip${p.status === "aceita" ? " on" : ""}`} href={`/projetos?id=${p.id}`} title={(p.reason as string) || ""}><Icon name="project" size={13} /> {p.name as string}{p.purpose ? ` · ${PURPOSES[p.purpose as string]}` : ""}{p.status === "sugerida" ? " (sugerido)" : ""}</Link>)}
            {data.collections.map((c) => <Link key={c.id as string} className="chip" href={`/colecoes?id=${c.id}`}><Icon name="collection" size={13} /> {c.name as string}</Link>)}
          </div>
        </section>
      )}

      {data.relations.length > 0 && (
        <section className="ficha-section">
          <h2>Referências relacionadas</h2>
          {data.relations.map((r) => (
            <div key={r.id as string} className="rel">
              <span className="seal">{RELATION_TYPES[r.type as string] || (r.type as string)}</span>
              <span style={{ minWidth: 0 }}>
                <Link href={`/ficha?id=${r.other_id}`} className="ellipsis" style={{ display: "block" }}>#{r.other_seq as number} {(r.other_title as string) || (r.other_url as string)}</Link>
                <span className="why">{r.reason as string}</span>
              </span>
              {r.status === "sugerida" ? (
                <span className="row-gap" style={{ gap: 4 }}>
                  <button className="btn sm icon ghost" aria-label="Confirmar relação" onClick={() => api(`relations/${r.id}`, { method: "PATCH", body: { status: "confirmada" } }).then(reload)}><Icon name="check" /></button>
                  <button className="btn sm icon ghost" aria-label="Rejeitar relação" onClick={() => api(`relations/${r.id}`, { method: "PATCH", body: { status: "rejeitada" } }).then(reload)}><Icon name="x" /></button>
                </span>
              ) : <span className="seal good">Confirmada</span>}
            </div>
          ))}
        </section>
      )}

      {Array.isArray(it.import_contexts) && (it.import_contexts as Rec[]).length > 0 && (
        <section className="ficha-section">
          <h2>Também recebido em</h2>
          {(it.import_contexts as Rec[]).map((c, i) => <div key={i} className="mini"><span className="seal">{String(c.source)}</span><span className="muted">{(c.context as string) || "sem contexto"} · {fmtDate(c.at)}</span></div>)}
        </section>
      )}

      {it.excerpt ? (
        <details className="ficha-section">
          <summary className="label" style={{ cursor: "pointer" }}>Conteúdo lido ({Number(it.content_len || 0).toLocaleString("pt-BR")} caracteres{it.links_count ? ` · ${it.links_count} links` : ""})</summary>
          <div className="excerpt" style={{ marginTop: 8 }}>{it.excerpt as string}</div>
        </details>
      ) : null}

      {data.history.length > 0 && (
        <details className="ficha-section">
          <summary className="label" style={{ cursor: "pointer" }}>Histórico de análises ({data.history.length})</summary>
          {data.history.map((h) => {
            const s = h.snapshot as Rec;
            return (
              <div key={h.id as string} className="mini" style={{ display: "block" }}>
                <span className="seal">{String(h.reason).split(":")[0]}</span> <span className="muted num">{fmtDate(h.created_at, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                {s.summary ? <div className="muted" style={{ fontSize: "calc(13 * var(--u))", marginTop: 4 }}>{String(s.summary)}</div> : null}
              </div>
            );
          })}
        </details>
      )}

      {edit && <EditDialog item={it} onClose={() => setEdit(false)} onSave={async (f) => { await patch(f); setEdit(false); }} />}
      {picker && <Picker kind={picker} itemId={it.id as string} onClose={() => { setPicker(null); reload(); }} />}
    </article>
  );
}

function Assistente({ a }: { a: Rec }) {
  const complete = a.status === "completa";
  const reasons = (a.reasons as string[]) || [], lims = (a.limitations as string[]) || [], srcs = (a.sources as Rec[]) || [];
  return (
    <section className="ficha-section">
      <h2>Análise do assistente</h2>
      <div className="row-gap" style={{ gap: 8 }}>
        <span className={`seal ${complete ? "good" : "warn"}`}>{complete ? "Completa" : "Parcial"}</span>
        <span className="muted" style={{ fontSize: "calc(13 * var(--u))" }}>Atualizada em <span className="num">{fmtDate(a.updated_at, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span></span>
      </div>
      {!complete && reasons.length > 0 && <div className="notice warn" style={{ marginTop: 10 }}><Icon name="warning" /><div><b>O que falta:</b>{reasons.map((r, i) => <div key={i}>{r}</div>)}</div></div>}
      {lims.length > 0 && <div style={{ marginTop: 12 }}><div className="label">Limitações</div><ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{lims.map((l, i) => <li key={i}>{l}</li>)}</ul></div>}
      {srcs.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <div className="label">Fontes consultadas</div>
          {srcs.map((s) => <div key={s.url as string} className="mini" style={{ display: "block" }}><a className="link" href={s.url as string} target="_blank" rel="noopener noreferrer">{(s.title as string) || hostLabel(String(s.url).replace(/^https?:\/\//, ""))}</a>{s.note ? <span className="muted"> — {s.note as string}</span> : null}</div>)}
        </div>
      )}
    </section>
  );
}

function Imagens({ images, itemId, reload }: { images: Rec[]; itemId: string; reload: () => void }) {
  const remove = async (im: Rec) => {
    if (!(await confirmDialog("Remover esta imagem?", { detail: "Ela sai desta ficha. O assistente pode enviá-la de novo.", confirm: "Remover", danger: true }))) return;
    try { await api(`items/${itemId}/images/${im.id}`, { method: "DELETE" }); toast("Imagem removida."); reload(); } catch (e) { toast((e as Error).message, { error: true }); }
  };
  return (
    <section className="ficha-section">
      <h2>Imagens ({images.length})</h2>
      <div className="ass-imgs">
        {images.map((im, i) => (
          <figure key={im.id as string}>
            <a href={im.view_url as string} target="_blank" rel="noopener noreferrer"><img src={im.view_url as string} alt={(im.caption as string) || `Imagem ${i + 1} desta referência`} loading="lazy" width={im.width as number} height={im.height as number} /></a>
            <figcaption>
              {im.caption ? <div>{im.caption as string}</div> : null}
              <div className="muted" style={{ fontSize: "calc(12.5 * var(--u))" }}>{IMG_KIND[im.kind as string] || "imagem"} · {IMG_ORIGIN[im.origin as string] || String(im.origin)}{im.source_url ? <> · <a className="link" href={im.source_url as string} target="_blank" rel="noopener noreferrer">origem</a></> : null}
                <button className="btn sm ghost danger" style={{ marginLeft: 6 }} onClick={() => remove(im)} aria-label="Remover imagem"><Icon name="trash" size={13} /></button></div>
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}

function Captura({ cap }: { cap: Rec }) {
  const arr = (k: string) => (Array.isArray(cap[k]) ? (cap[k] as Rec[]) : []);
  const shots = arr("screenshots"), hl = arr("highlights"), st = arr("structured"), imgs = arr("images"), vids = arr("videos"), frames = arr("frames");
  const code = (Array.isArray(cap.code) ? cap.code : []) as string[];
  const copy = async (c: string) => {
    try { await navigator.clipboard.writeText(c); toast("Código copiado. Revise antes de executar."); } catch { toast("Não foi possível copiar.", { error: true }); }
  };
  return (
    <section className="ficha-section">
      <h2>Captura do navegador</h2>
      <div className="muted" style={{ fontSize: "calc(13 * var(--u))", marginBottom: 10 }}>Salvo pela extensão em <span className="num">{fmtDate(cap.at, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span>{cap.browser ? ` · ${cap.browser}` : ""}{cap.text_chars ? ` · ${Number(cap.text_chars).toLocaleString("pt-BR")} caracteres lidos` : ""}</div>
      {shots.length > 0 && (
        <div className="cap-shots">
          {shots.map((s) => (
            <a key={s.file_id as string} href={`/api/files/${s.file_id}?inline=1`} target="_blank" rel="noopener noreferrer" title={`Print de ${fmtDate(s.at)}`}>
              <img src={`/api/files/${s.file_id}?inline=1`} alt={`Print da página em ${fmtDate(s.at)}`} loading="lazy" />
            </a>
          ))}
        </div>
      )}
      {hl.length > 0 && (
        <div className="stack" style={{ marginTop: 12 }}>
          <div className="label">Trechos destacados</div>
          {hl.map((h, i) => <blockquote key={i} className="cap-quote">{h.text as string}<span className="muted num"> · {fmtDate(h.at)}</span></blockquote>)}
        </div>
      )}
      {st.length > 0 && (
        <dl className="kv" style={{ marginTop: 12 }}>
          {st.flatMap((o, i) => Object.keys(SD_KEY).filter((k) => show(o[k])).map((k) => <FragmentKV key={`${i}-${k}`} k={SD_KEY[k]} v={sdValue(k, o[k])} />))}
        </dl>
      )}
      {imgs.length > 0 && (
        <details style={{ marginTop: 12 }}>
          <summary className="label" style={{ cursor: "pointer" }}>Imagens da página ({imgs.length})</summary>
          <div className="cap-imgs">
            {imgs.map((m) => <a key={m.src as string} href={m.src as string} target="_blank" rel="noopener noreferrer"><img src={m.src as string} alt={(m.alt as string) || ""} loading="lazy" referrerPolicy="no-referrer" /></a>)}
          </div>
        </details>
      )}
      {vids.length > 0 && (
        <details style={{ marginTop: 12 }}>
          <summary className="label" style={{ cursor: "pointer" }}>Vídeos ({vids.length})</summary>
          {vids.map((x) => <div key={x.src as string} className="mini"><span className="seal">{(x.provider as string) || "vídeo"}</span><a className="link" href={x.src as string} target="_blank" rel="noopener noreferrer">{hostLabel(String(x.src).replace(/^https?:\/\//, ""))}</a></div>)}
        </details>
      )}
      {code.length > 0 && (
        <details style={{ marginTop: 12 }}>
          <summary className="label" style={{ cursor: "pointer" }}>Blocos de código ({code.length})</summary>
          <div className="muted" style={{ fontSize: "calc(12.5 * var(--u))", margin: "6px 0" }}>Guardados como texto. O LinkBase nunca executa comandos.</div>
          {code.map((c, i) => (
            <div key={i} className="cap-code">
              <pre>{c}</pre>
              <button className="btn sm ghost" onClick={() => copy(c)}><Icon name="copy" /> Copiar</button>
            </div>
          ))}
        </details>
      )}
      {frames.length > 0 && (
        <details style={{ marginTop: 12 }}>
          <summary className="label" style={{ cursor: "pointer" }}>Conteúdo incorporado ({frames.length})</summary>
          {frames.map((f) => <div key={String(f)} className="mini"><a className="link" href={String(f)} target="_blank" rel="noopener noreferrer">{String(f)}</a></div>)}
        </details>
      )}
    </section>
  );
}

function FragmentKV({ k, v }: { k: string; v: string }) {
  return <><dt style={{ textTransform: "capitalize" }}>{k}</dt><dd>{v}</dd></>;
}

function Notes({ item, onSave }: { item: Rec; onSave: (f: Rec) => void }) {
  const [notes, setNotes] = useState((item.notes as string) || "");
  const [decision, setDecision] = useState((item.decision as string) || "");
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { setNotes((item.notes as string) || ""); setDecision((item.decision as string) || ""); }, [item.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const queue = (f: Rec) => {
    if (t.current) clearTimeout(t.current);
    t.current = setTimeout(() => onSave(f), 900);
  };
  return (
    <div className="stack">
      <textarea className="textarea" value={notes} placeholder="Observações, onde usei, o que aprendi…" aria-label="Minhas anotações" onChange={(e) => { setNotes(e.target.value); queue({ notes: e.target.value }); }} />
      <div className="form-grid">
        <label className="field"><span>Decisão registrada</span><input className="input" value={decision} placeholder="Ex.: adotar no projeto; descartar por custo" onChange={(e) => { setDecision(e.target.value); queue({ decision: e.target.value }); }} /></label>
        <label className="field"><span>Prioridade</span>
          <select className="select" value={String(item.priority || 0)} onChange={(e) => onSave({ priority: Number(e.target.value) })}>
            <option value="0">Sem prioridade</option><option value="1">Baixa</option><option value="2">Média</option><option value="3">Alta</option>
          </select>
        </label>
        <label className="field"><span>Privacidade</span>
          <select className="select" value={item.is_private ? "1" : "0"} onChange={(e) => onSave({ is_private: e.target.value === "1" })}>
            <option value="0">Pode ser analisado por IA externa</option><option value="1">Privado (somente IA local ou com autorização)</option>
          </select>
        </label>
      </div>
    </div>
  );
}

function Identify({ item, onDone }: { item: Rec; onDone: () => void }) {
  const [cands, setCands] = useState<{ url: string; title: string; source: string; detail?: string }[] | null>(null);
  const [note, setNote] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (u: string) => {
    setBusy(true);
    try {
      await api(`items/${item.id}`, { method: "PATCH", body: { url: u } });
      toast("Endereço vinculado. Análise iniciada.");
      bus.emit("jobs");
      changed();
      onDone();
    } catch (e) {
      toast((e as Error).message, { error: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="notice warn" style={{ marginTop: 16, display: "block" }}>
      <b>Pendente de identificação.</b> Esta referência chegou sem endereço completo. Nenhum endereço foi inventado.
      <div className="row-gap" style={{ marginTop: 10 }}>
        <input className="input" style={{ flex: 1, minWidth: 220 }} placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Endereço completo" />
        <button className="btn primary sm" disabled={busy || !/^https?:\/\/\S+\.\S+/.test(url)} onClick={() => save(url)}>Vincular</button>
        <button className="btn sm" onClick={async () => { const r = await api<{ candidates: typeof cands; note: string }>(`items/${item.id}/candidates`); setCands(r.candidates); setNote(r.note); }}>Localizar possíveis endereços</button>
      </div>
      {cands && (
        <div style={{ marginTop: 10 }}>
          <div className="label" style={{ marginBottom: 6 }}>{note}</div>
          {cands.map((c) => (
            <div key={c.url} className="rel" style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
              <span style={{ minWidth: 0 }}><span className="ellipsis" style={{ display: "block" }}>{c.title}</span><span className="why">{c.source} · {c.url}{c.detail ? ` · ${c.detail}` : ""}</span></span>
              <button className="btn sm" disabled={busy} onClick={() => save(c.url)}>É este</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function EditDialog({ item, onClose, onSave }: { item: Rec; onClose: () => void; onSave: (f: Rec) => Promise<void> }) {
  const [f, setF] = useState<Rec>({
    title: item.title || "", url: item.url || "", summary: item.summary || "", what_it_does: item.what_it_does || "", use_cases: item.use_cases || "", how_to_use: item.how_to_use || "",
    content_type: item.content_type || "ferramenta", categories: item.categories || [], subcategory: item.subcategory || "", tags: item.tags || [], pricing: item.pricing, open_source: item.open_source,
    platforms: item.platforms || [], install: item.install || [], requirements: item.requirements || "",
  });
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }));
  const toggle = (k: string, v: string) => set(k, (f[k] as string[]).includes(v) ? (f[k] as string[]).filter((x) => x !== v) : [...(f[k] as string[]), v]);
  const submit = () => {
    const out: Rec = {};
    for (const [k, v] of Object.entries(f)) if (JSON.stringify(v ?? "") !== JSON.stringify(item[k] ?? "")) out[k] = v === "" ? null : v;
    if (!Object.keys(out).length) return onClose();
    onSave(out);
  };
  const txt = (k: string, lbl: string, area = false) => (
    <label className="field"><span>{lbl}</span>{area ? <textarea className="textarea" style={{ minHeight: 70 }} value={f[k] as string} onChange={(e) => set(k, e.target.value)} /> : <input className="input" value={f[k] as string} onChange={(e) => set(k, e.target.value)} />}</label>
  );
  return (
    <Dialog title="Editar ficha" wide onClose={onClose} footer={<><span className="label" style={{ marginRight: "auto" }}>Campos editados não são sobrescritos por novas análises.</span><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={submit}>Salvar</button></>}>
      <div className="stack">
        <div className="form-grid">{txt("title", "Título")}{txt("url", "Endereço (URL)")}</div>
        {txt("summary", "Resumo rápido (até 3 frases)", true)}
        <div className="form-grid">{txt("what_it_does", "O que faz", true)}{txt("use_cases", "Para que serve", true)}</div>
        {txt("how_to_use", "Como posso utilizar", true)}
        <div className="form-grid">
          <label className="field"><span>Tipo</span><select className="select" value={f.content_type as string} onChange={(e) => set("content_type", e.target.value)}>{Object.entries(CONTENT_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="field"><span>Preço</span><select className="select" value={f.pricing as string} onChange={(e) => set("pricing", e.target.value)}>{Object.entries(PRICING).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="field"><span>Open source</span><select className="select" value={f.open_source as string} onChange={(e) => set("open_source", e.target.value)}>{Object.entries(OPEN_SOURCE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          {txt("subcategory", "Subcategoria")}
        </div>
        <div className="field"><span>Categorias</span><div className="chips">{CATEGORIES.map((c) => <button type="button" key={c.slug} className={`chip${(f.categories as string[]).includes(c.slug) ? " on" : ""}`} onClick={() => toggle("categories", c.slug)}>{c.label}</button>)}</div></div>
        <div className="field"><span>Tags</span><TagEditor value={f.tags as string[]} onChange={(v) => set("tags", v)} /></div>
        <div className="field"><span>Plataformas</span><div className="chips">{PLATFORMS.map((p) => <button type="button" key={p} className={`chip${(f.platforms as string[]).includes(p) ? " on" : ""}`} onClick={() => toggle("platforms", p)}>{p}</button>)}</div></div>
        <div className="field"><span>Instalação</span><div className="chips">{INSTALL_METHODS.map((p) => <button type="button" key={p} className={`chip${(f.install as string[]).includes(p) ? " on" : ""}`} onClick={() => toggle("install", p)}>{p}</button>)}</div></div>
        {txt("requirements", "Requisitos", true)}
      </div>
    </Dialog>
  );
}

export function Picker({ kind, itemId, itemIds, onClose }: { kind: "collection" | "project"; itemId?: string; itemIds?: string[]; onClose: () => void }) {
  const ids = itemIds || (itemId ? [itemId] : []);
  const { data, reload } = useApi<{ collections?: Rec[]; projects?: Rec[] }>(kind === "collection" ? "collections" : "projects");
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState("");
  const list = (kind === "collection" ? data?.collections : data?.projects) || [];
  const pick = async (id: string) => {
    try {
      if (kind === "collection") await api(`collections/${id}/items`, { body: { ids } });
      else await api(`projects/${id}/items`, { body: { ids, purpose: purpose || null } });
      toast(kind === "collection" ? "Adicionado à coleção." : "Vinculado ao projeto.");
      changed();
      onClose();
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  };
  const create = async () => {
    if (!name.trim()) return;
    const r = await api<{ collection?: Rec; project?: Rec }>(kind === "collection" ? "collections" : "projects", { body: { name } });
    setName("");
    await reload();
    pick(((r.collection || r.project) as Rec).id as string);
  };
  return (
    <Dialog title={kind === "collection" ? "Adicionar à coleção" : "Vincular a projeto"} onClose={onClose}>
      <div className="stack">
        {kind === "project" && (
          <label className="field"><span>Finalidade no projeto</span>
            <select className="select" value={purpose} onChange={(e) => setPurpose(e.target.value)}><option value="">Sem finalidade definida</option>{Object.entries(PURPOSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </label>
        )}
        <div className="list">
          {list.map((c) => (
            <button key={c.id as string} className="irow" style={{ gridTemplateColumns: "28px minmax(0,1fr) auto", textAlign: "left", border: 0, borderBottom: "1px solid var(--hair-2)", background: "none", width: "100%" }} onClick={() => pick(c.id as string)}>
              <Icon name={kind === "collection" ? "collection" : "project"} />
              <span className="t">{c.name as string}</span>
              <span className="callno" title="Código desta ficha na sua biblioteca">{(c.items as number) || 0}</span>
            </button>
          ))}
          {!list.length && <div className="muted" style={{ padding: "10px 0" }}>{kind === "collection" ? "Nenhuma coleção ainda." : "Nenhum projeto ainda."}</div>}
        </div>
        <div className="row-gap">
          <input className="input" style={{ flex: 1 }} placeholder={kind === "collection" ? "Nova coleção" : "Novo projeto"} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} aria-label="Nome" />
          <button className="btn" onClick={create} disabled={!name.trim()}><Icon name="plus" /> Criar e adicionar</button>
        </div>
      </div>
    </Dialog>
  );
}

export { Markdown };
