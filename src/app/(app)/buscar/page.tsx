"use client";
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api, localSearch, OfflineError } from "@/client/api";
import { ItemRow, SkeletonList, type Item } from "@/components/ItemViews";
import { Icon } from "@/components/icons";
import { Empty } from "@/components/ui";
import { CATEGORIES, CONTENT_TYPES, PRICING, PLATFORMS } from "@/lib/taxonomy";

const EXAMPLES = ["Quais ferramentas gratuitas substituem aplicativos pagos?", "Quais skills ajudam a melhorar o design de sites?", "Como integrar WhatsApp a um SaaS?", "Quais projetos posso instalar com Docker?", "Quais ferramentas posso utilizar no meu projeto?", "O que já salvei sobre APIs gratuitas?"];

// Buscas recentes: só neste aparelho (HIG › Searching › privacidade), apagadas ao sair da conta.
const RECENT = "lb.recent-searches";
const lerRecentes = (): string[] => { try { return JSON.parse(localStorage.getItem(RECENT) || "[]"); } catch { return []; } };

function Inner() {
  const sp = useSearchParams();
  const router = useRouter();
  const q0 = sp.get("q") || "";
  const [q, setQ] = useState(q0);
  const [f, setF] = useState<{ cat?: string; type?: string; pricing?: string; platform?: string }>({});
  const [res, setRes] = useState<{ results: Item[]; intent: { hints: string[]; terms: string[] }; semantic: boolean; total?: number; has_more?: boolean; capped?: boolean } | null>(null);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [offline, setOffline] = useState(false);
  useEffect(() => setQ(q0), [q0]);
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    const atual = lerRecentes();
    const t = q0.trim();
    const novo = t ? [t, ...atual.filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, 8) : atual;
    try { if (t) localStorage.setItem(RECENT, JSON.stringify(novo)); } catch { /* sem armazenamento: segue sem recentes */ }
    setRecent(novo);
  }, [q0]);
  const limparRecentes = () => { try { localStorage.removeItem(RECENT); } catch { /* nada a limpar */ } setRecent([]); };
  useEffect(() => {
    if (!q0.trim()) { setRes(null); return; }
    setLoading(true);
    const p = new URLSearchParams({ q: q0, limit: "40", ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) as Record<string, string> });
    api<typeof res>(`search?${p}`).then((r) => { setRes(r); setOffline(false); })
      .catch(async (e) => { if (e instanceof OfflineError) { setRes({ results: (await localSearch(q0)) as Item[], intent: { hints: [], terms: [] }, semantic: false }); setOffline(true); } })
      .finally(() => setLoading(false));
  }, [q0, f]);
  const showMore = async () => {
    if (!res || more) return;
    setMore(true);
    try {
      const p = new URLSearchParams({ q: q0, limit: "40", offset: String(res.results.length), ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) as Record<string, string> });
      const r = await api<NonNullable<typeof res>>(`search?${p}`);
      setRes((cur) => (cur ? { ...cur, results: [...cur.results, ...r.results.filter((x) => !cur.results.some((y) => y.id === x.id))], total: r.total, has_more: r.has_more, capped: r.capped } : cur));
    } catch { /* mantém o que já está na tela */ } finally { setMore(false); }
  };
  const sel = (k: keyof typeof f, entries: [string, string][], label: string) => (
    <select className="select" style={{ width: "auto", minHeight: 32, fontSize: "calc(13 * var(--u))" }} value={f[k] || ""} onChange={(e) => setF({ ...f, [k]: e.target.value || undefined })} aria-label={label}>
      <option value="">{label}</option>{entries.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
  return (
    <div className="content">
      <h1 className="sr">Buscar</h1>
      <form role="search" className="hero-search" style={{ marginTop: 0 }} onSubmit={(e) => { e.preventDefault(); router.replace(`/buscar?q=${encodeURIComponent(q)}`); }}>
        <Icon name="search" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Pesquise pelo nome, finalidade ou faça uma pergunta" aria-label="Pesquisar" enterKeyHint="search" />
        {q && <button type="button" className="btn ghost icon sm" aria-label="Limpar" onClick={() => { setQ(""); router.replace("/buscar"); }}><Icon name="x" /></button>}
      </form>
      <div className="chips scroll" style={{ margin: "12px 0 18px" }}>
        {sel("cat", CATEGORIES.map((c) => [c.slug, c.label]), "Categoria")}
        {sel("type", Object.entries(CONTENT_TYPES), "Tipo")}
        {sel("pricing", Object.entries(PRICING), "Preço")}
        {sel("platform", PLATFORMS.map((p) => [p, p]), "Plataforma")}
      </div>
      {!q0 ? (
        <section>
          {recent.length > 0 && <>
            <div className="section-head"><h3 style={{ margin: 0 }}>Recentes</h3><button type="button" className="btn ghost sm more" onClick={limparRecentes}>Limpar</button></div>
            <div className="list" style={{ marginBottom: 22 }}>{recent.map((r) => <Link key={r} href={`/buscar?q=${encodeURIComponent(r)}`} className="mini"><Icon name="clock" size={15} /> <span className="t">{r}</span></Link>)}</div>
          </>}
          <h3>Experimente perguntar</h3>
          <div className="list">{EXAMPLES.map((e) => <Link key={e} href={`/buscar?q=${encodeURIComponent(e)}`} className="mini"><Icon name="search" size={15} /> <span className="t">{e}</span></Link>)}</div>
        </section>
      ) : loading && !res ? <SkeletonList /> : res && res.results.length ? (
        <>
          <p className="label" style={{ marginTop: 0 }}>{res.total && res.total > res.results.length ? `${res.results.length} de ${res.total}` : res.results.length} resultado(s) por relevância{res.intent.hints.length ? ` · entendi: ${res.intent.hints.join(", ")}` : ""}{res.semantic ? " · com busca semântica" : " · busca textual"}{offline ? " · offline" : ""} · <Link className="link" href={`/assistente?q=${encodeURIComponent(q0)}`}>perguntar ao assistente</Link></p>
          <div className="list">
            {res.results.map((i) => (
              <div key={i.id}>
                <ItemRow item={i} showReasons />
                {i.snippet ? <div className="muted" style={{ fontSize: "calc(12.5 * var(--u))", padding: "0 8px 10px 58px", marginTop: -6 }}>{String(i.snippet).replace(/«|»/g, "")}</div> : null}
              </div>
            ))}
          </div>
          {res.has_more && <div style={{ padding: 16, textAlign: "center" }}><button className="btn" disabled={more} onClick={showMore}>{more ? "Carregando…" : "Mostrar mais resultados"}</button></div>}
        </>
      ) : (
        <Empty title={`Nada encontrado para “${q0}”.`}>Tente palavras da finalidade (ex.: “segundo monitor”, “gratuito”, “docker”) ou <Link className="link" href={`/assistente?q=${encodeURIComponent(q0)}`}>pergunte ao assistente</Link>.</Empty>
      )}
    </div>
  );
}
export default function Page() {
  return <Suspense><Inner /></Suspense>;
}
