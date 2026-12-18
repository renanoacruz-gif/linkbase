"use client";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api, changed, toast, localSearch, bus } from "@/client/api";
import { usePagedList } from "@/client/paged";
import { ItemRow, ItemTile, ItemTable, SkeletonList, type Item } from "@/components/ItemViews";
import { Ficha, Picker } from "@/components/Ficha";
import { Icon } from "@/components/icons";
import { Empty, Seg, Dialog, TagEditor } from "@/components/ui";
import { openAdd } from "@/components/Shell";
import { CATEGORIES, CONTENT_TYPES, PRICING, PLATFORMS, INSTALL_METHODS, PERSONAL_STATUS, LINK_STATUS, COMPLETENESS } from "@/lib/taxonomy";

const FILTER_KEYS = ["cat", "type", "pricing", "platform", "install", "personal", "link", "complete", "fav", "from", "to", "project", "collection", "q"] as const;

function useWide(min: number) {
  const [w, setW] = useState(false);
  useEffect(() => {
    const m = matchMedia(`(min-width: ${min}px)`);
    const f = () => setW(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [min]);
  return w;
}

function Library() {
  const sp = useSearchParams();
  const router = useRouter();
  const wide = useWide(900);
  const [view, setView] = useState<"list" | "grid" | "table">("list");
  const [sort, setSort] = useState("recent");
  const [showFilters, setShowFilters] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<null | "collection" | "project" | "edit">(null);
  const [q, setQ] = useState(sp.get("q") || "");

  useEffect(() => { setView((localStorage.getItem("lb.view") as "list") || "list"); }, []);
  const filters = Object.fromEntries(FILTER_KEYS.map((k) => [k, sp.get(k) || ""]).filter(([, v]) => v));
  const qs = new URLSearchParams({ ...filters, sort }).toString();
  // Páginas acumuladas (80 por vez) por cursor: "Carregar mais" acrescenta, nunca refaz nem repete o que já está na tela.
  const { items, total, ready, meta, fromCache, hasMore, loading, loadingMore, error, loadMore } = usePagedList<Item>(`items?${qs}`, {
    scope: "items",
    pageSize: 80,
    offline: async () => {
      const all = (await localSearch(filters.q || "", 100000)) as Item[];
      return all.filter((i) => (!filters.cat || (i.categories as string[]).includes(filters.cat)) && (!filters.type || filters.type.split(",").includes(i.content_type as string)) && (!filters.fav || i.favorite));
    },
  });
  const data = ready ? { total, intent: meta.intent, semantic: meta.semantic } : undefined;
  useEffect(() => { if (wide && view === "list" && !selected && items[0]) setSelected(items[0].id); }, [wide, view, items, selected]);

  const setParam = (k: string, v: string | null) => {
    const p = new URLSearchParams(sp.toString());
    if (v) p.set(k, v); else p.delete(k);
    router.replace(`/biblioteca${p.toString() ? "?" + p : ""}`, { scroll: false });
  };
  const toggleIn = (k: string, v: string) => {
    const cur = (sp.get(k) || "").split(",").filter(Boolean);
    setParam(k, (cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]).join(",") || null);
  };
  const isOn = (k: string, v: string) => (sp.get(k) || "").split(",").includes(v);
  const activeCount = FILTER_KEYS.filter((k) => k !== "q" && sp.get(k)).length;
  const nothingYet = !!data && data.total === 0 && !sp.get("q") && !activeCount; // biblioteca vazia: sem painel de ficha ao lado
  const check = (id: string, v: boolean) => setChecked((s) => { const n = new Set(s); if (v) n.add(id); else n.delete(id); return n; });

  const bulkRun = async (action: string, data: Record<string, unknown> = {}) => {
    try {
      const ids = [...checked];
      const r = await api<{ affected: number }>("items/bulk", { body: { ids, action, data } });
      if (action === "delete") toast(`${r.affected} referência(s) na Lixeira.`, { action: { label: "Desfazer", run: () => Promise.all(ids.map((id) => api(`items/${id}/restore`, { method: "POST" }))).then(() => changed()) } });
      else toast(`${r.affected} referência(s) atualizada(s).`);
      if (action === "analyze" || action === "check") bus.emit("jobs");
      setChecked(new Set());
      changed();
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  };

  const list = useMemo(() => items, [items]);
  const head = (
    <>
      <div className="page-head" style={{ marginBottom: 14 }}>
        <div>
          <h1>Biblioteca</h1>
          <p className="sub num">{loading && !data ? "Carregando…" : `${items.length < total ? `${items.length} de ${total}` : total} referência(s)${activeCount ? " com filtros" : ""}`}{data?.semantic ? " · inclui busca semântica" : ""}{fromCache ? " · offline" : ""}</p>
        </div>
      </div>
      <form className="libbar" role="search" onSubmit={(e) => { e.preventDefault(); setParam("q", q.trim() || null); }}>
        <input className="input" style={{ flex: "1 1 220px", minHeight: 36 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrar nesta lista" aria-label="Pesquisar na biblioteca" />
        <button type="button" className={`btn${activeCount ? " primary" : ""}`} onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters}><Icon name="filter" /> Filtros{activeCount ? ` (${activeCount})` : ""}</button>
        <select className="select" style={{ width: "auto", minHeight: 36 }} value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Ordenar">
          <option value="recent">Mais recentes</option><option value="oldest">Mais antigos</option><option value="title">Título A–Z</option><option value="updated">Atualizados</option><option value="priority">Prioridade</option>
        </select>
        <Seg label="Modo de visualização" value={view} onChange={(v) => { setView(v); localStorage.setItem("lb.view", v); }}
          options={[{ value: "list", label: <span className="sr">Lista</span>, icon: "list", title: "Lista compacta" }, { value: "grid", label: <span className="sr">Grade</span>, icon: "grid", title: "Grade visual" }, { value: "table", label: <span className="sr">Tabela</span>, icon: "table", title: "Tabela detalhada" }]} />
      </form>
      {showFilters && (
        <div className="filters" role="region" aria-label="Filtros">
          <FilterGroup title="Categoria" entries={CATEGORIES.map((c) => [c.slug, c.label])} k="cat" isOn={isOn} toggle={toggleIn} />
          <FilterGroup title="Tipo" entries={Object.entries(CONTENT_TYPES)} k="type" isOn={isOn} toggle={toggleIn} />
          <FilterGroup title="Preço" entries={Object.entries(PRICING)} k="pricing" isOn={isOn} toggle={toggleIn} />
          <FilterGroup title="Plataforma" entries={PLATFORMS.map((p) => [p, p])} k="platform" isOn={isOn} toggle={toggleIn} />
          <FilterGroup title="Instalação / compatibilidade" entries={INSTALL_METHODS.map((p) => [p, p])} k="install" isOn={isOn} toggle={toggleIn} />
          <FilterGroup title="Minha relação" entries={Object.entries(PERSONAL_STATUS)} k="personal" isOn={isOn} toggle={toggleIn} />
          <FilterGroup title="Status do link" entries={Object.entries(LINK_STATUS)} k="link" isOn={isOn} toggle={toggleIn} />
          <FilterGroup title="Registro" entries={Object.entries(COMPLETENESS)} k="complete" isOn={isOn} toggle={toggleIn} />
          <div className="row-gap">
            <button type="button" className={`chip${sp.get("fav") ? " on" : ""}`} onClick={() => setParam("fav", sp.get("fav") ? null : "1")}><Icon name="star" size={13} /> Somente favoritos</button>
            <label className="row-gap label">De <input type="date" className="input" style={{ width: "auto", minHeight: 30 }} value={sp.get("from") || ""} onChange={(e) => setParam("from", e.target.value || null)} /></label>
            <label className="row-gap label">Até <input type="date" className="input" style={{ width: "auto", minHeight: 30 }} value={sp.get("to") || ""} onChange={(e) => setParam("to", e.target.value || null)} /></label>
            <span className="spacer" />
            {activeCount > 0 && <button type="button" className="btn sm ghost" onClick={() => router.replace("/biblioteca")}>Limpar filtros</button>}
          </div>
        </div>
      )}
      {checked.size > 0 && (
        <div className="bulkbar" role="toolbar" aria-label="Ações em lote">
          <b className="num" style={{ fontSize: "calc(13 * var(--u))" }}>{checked.size} selecionada(s)</b>
          <select className="select" style={{ width: "auto", minHeight: 30, fontSize: "calc(12.5 * var(--u))" }} value="" onChange={(e) => e.target.value && bulkRun("update", { personal_status: e.target.value })} aria-label="Definir status">
            <option value="">Definir status…</option>{Object.entries(PERSONAL_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <button className="btn sm" onClick={() => setBulk("edit")}><Icon name="edit" /> Tags e categorias</button>
          <button className="btn sm" onClick={() => setBulk("collection")}><Icon name="collection" /> Coleção</button>
          <button className="btn sm" onClick={() => setBulk("project")}><Icon name="project" /> Projeto</button>
          <button className="btn sm" onClick={() => bulkRun("update", { favorite: true })}><Icon name="star" /> Favoritar</button>
          <button className="btn sm" onClick={() => bulkRun("analyze")}><Icon name="refresh" /> Reanalisar</button>
          <button className="btn sm" onClick={() => bulkRun("check")}><Icon name="eye" /> Verificar links</button>
          <button className="btn sm danger" onClick={() => bulkRun("delete")}><Icon name="trash" /> Excluir</button>
          <span className="spacer" />
          <button className="btn sm ghost" onClick={() => setChecked(new Set(items.map((i) => i.id)))}>Selecionar todos</button>
          <button className="btn sm ghost" onClick={() => setChecked(new Set())}>Limpar</button>
        </div>
      )}
      {data?.intent?.hints?.length ? <div className="label" style={{ margin: "-4px 0 10px" }}>Entendi: {data.intent.hints.join(" · ")}</div> : null}
    </>
  );

  const body = loading && !data ? <SkeletonList /> : !items.length ? (
    <Empty title={activeCount || sp.get("q") ? "Nada encontrado com esses critérios." : "Nenhuma referência ainda."} action={activeCount || sp.get("q") ? <button className="btn" onClick={() => router.replace("/biblioteca")}>Limpar filtros</button> : <button className="btn primary" onClick={() => openAdd()}><Icon name="plus" /> Adicionar</button>} />
  ) : view === "grid" ? (
    <div className="tiles">{list.map((i) => <ItemTile key={i.id} item={i} />)}</div>
  ) : view === "table" ? (
    <ItemTable items={list} sort={sort} onSort={setSort} checked={checked} onCheck={check} />
  ) : (
    <div className="list">{list.map((i) => <ItemRow key={i.id} item={i} showReasons={!!sp.get("q")} selected={wide && selected === i.id} onSelect={wide ? () => setSelected(i.id) : undefined} checked={checked.has(i.id)} onCheck={(v) => check(i.id, v)} />)}</div>
  );
  const cappedNote = sp.get("q") && meta.capped ? "A busca mostra até os 200 resultados mais relevantes. Refine com filtros para ver outros." : null;
  const more = data && (hasMore || cappedNote || (error && items.length)) ? (
    <div style={{ padding: 16, textAlign: "center" }}>
      {hasMore && <button className="btn" disabled={loadingMore} onClick={loadMore}>{loadingMore ? "Carregando…" : `Carregar mais (${total - items.length})`}</button>}
      {error && items.length > 0 && <p className="label" role="alert" style={{ marginTop: 8 }}>Não foi possível carregar mais agora. Tente de novo.</p>}
      {!hasMore && cappedNote && <p className="label">{cappedNote}</p>}
    </div>
  ) : null;
  return (
    <>
      {wide && view === "list" && !nothingYet ? (
        <div className="split">
          <div className="pane list-pane">{head}{body}{more}</div>
          <div className="pane detail-pane" aria-live="polite">{selected ? <Ficha key={selected} id={selected} compact /> : <Empty title="Selecione uma referência" center>A ficha completa aparece aqui.</Empty>}</div>
        </div>
      ) : (
        <div className="content wide" style={{ paddingLeft: "max(2.4vw, 16px)" }}>{head}{body}{more}</div>
      )}
      {(bulk === "collection" || bulk === "project") && <Picker kind={bulk} itemIds={[...checked]} onClose={() => { setBulk(null); setChecked(new Set()); }} />}
      {bulk === "edit" && <BulkEdit onClose={() => setBulk(null)} onApply={(d) => { bulkRun("update", d); setBulk(null); }} />}
    </>
  );
}

function FilterGroup({ title, entries, k, isOn, toggle }: { title: string; entries: [string, string][]; k: string; isOn: (k: string, v: string) => boolean; toggle: (k: string, v: string) => void }) {
  return (
    <div className="group">
      <span className="label">{title}</span>
      <div className="chips">{entries.map(([v, l]) => <button type="button" key={v} className={`chip${isOn(k, v) ? " on" : ""}`} aria-pressed={isOn(k, v)} onClick={() => toggle(k, v)}>{l}</button>)}</div>
    </div>
  );
}

function BulkEdit({ onClose, onApply }: { onClose: () => void; onApply: (d: Record<string, unknown>) => void }) {
  const [tags, setTags] = useState<string[]>([]);
  const [cats, setCats] = useState<string[]>([]);
  return (
    <Dialog title="Adicionar tags e categorias" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!tags.length && !cats.length} onClick={() => onApply({ add_tags: tags, add_categories: cats })}>Aplicar</button></>}>
      <div className="stack">
        <div className="field"><span>Tags a adicionar</span><TagEditor value={tags} onChange={setTags} /></div>
        <div className="field"><span>Categorias a adicionar</span><div className="chips">{CATEGORIES.map((c) => <button type="button" key={c.slug} className={`chip${cats.includes(c.slug) ? " on" : ""}`} onClick={() => setCats((x) => (x.includes(c.slug) ? x.filter((y) => y !== c.slug) : [...x, c.slug]))}>{c.label}</button>)}</div></div>
      </div>
    </Dialog>
  );
}

export default function Page() {
  return <Suspense><Library /></Suspense>;
}
