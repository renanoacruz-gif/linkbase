"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useApi, localSearch } from "@/client/api";
import { idb } from "@/client/idb";
import { ItemRow, SkeletonList, type Item } from "@/components/ItemViews";
import { Icon } from "@/components/icons";
import { Empty, callNo } from "@/components/ui";
import { openAdd, quickSave } from "@/components/Shell";
import { RescueCard, type Rescue as RescueData } from "@/components/Rescue";
import { CATEGORY_BY_SLUG, RELATION_TYPES } from "@/lib/taxonomy";
import { extractUrls } from "@/lib/text";

type Home = {
  counts: { total: number; processing: number; incomplete: number; favorites: number; week: number };
  recent: Item[]; favorites: Item[]; unanalyzed: Item[]; categories: { slug: string; n: number }[];
  projects: { id: string; name: string; description: string | null; items: number; suggested: number }[];
  suggestions: { type: string; reason: string; a_id: string; a_seq: number; a_title: string; b_id: string; b_seq: number; b_title: string }[];
};

export default function HomePage() {
  const router = useRouter();
  const { data, loading } = useApi<Home>("home", {
    offline: async () => {
      const all = (await localSearch("", 400)) as Item[];
      return { counts: { total: all.length, processing: 0, incomplete: 0, favorites: 0, week: 0 }, recent: all.slice(0, 8), favorites: all.filter((i) => i.favorite).slice(0, 6), unanalyzed: [], categories: [], projects: ((await idb.all("projects")) as Home["projects"]).slice(0, 6), suggestions: [] };
    },
  });
  // A Revisão da semana chega em outra requisição. A lista só aparece quando as duas responderam (ou a da Revisão falhou),
  // senão o cartão empurraria "Adicionados recentemente" para baixo depois de o usuário já ter começado a ler (CLS).
  const rescue = useApi<RescueData>("rescue");
  const rescueSettled = rescue.data !== undefined || rescue.error !== null;
  const [q, setQ] = useState("");
  const [saving, setSaving] = useState(false);
  const hasLink = extractUrls(q).length > 0;
  const total = data?.counts.total ?? 0;
  const hour = new Date().getHours();
  const hello = hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  const maxCat = Math.max(1, ...(data?.categories || []).map((c) => c.n));

  return (
    <div className="content wide">
      <section className="hero">
        <div>
          <h1>{hello}. O que você procura?</h1>
          <div className="emo">Tudo o que você guardou, explicado e fácil de encontrar.</div>
          <form className="hero-search" role="search" onSubmit={async (e) => {
            e.preventDefault();
            const v = q.trim();
            if (!v) return;
            if (hasLink) { setSaving(true); try { await quickSave(v); setQ(""); } finally { setSaving(false); } }
            else router.push(`/buscar?q=${encodeURIComponent(v)}`);
          }}>
            <Icon name={hasLink ? "plus" : "search"} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar ou colar um link" aria-label="Pesquisar ou colar um link para salvar" inputMode="search" />
            {hasLink && <button type="button" className="btn ghost" onClick={() => router.push(`/buscar?q=${encodeURIComponent(q.trim())}`)}>Buscar</button>}
            <button className="btn primary" disabled={!q.trim() || saving}>{saving ? <span className="spinner" /> : null}{hasLink ? "Salvar" : "Buscar"}</button>
          </form>
          <div className="hero-hint">{hasLink ? "Link detectado: Enter salva na biblioteca." : "Digite o que procura, ou cole um link para guardá-lo. Ex.: como transformar meu tablet em segundo monitor?"}</div>
        </div>
        <Link href="/biblioteca" className="drawer island" aria-busy={!data}>
          {(data?.recent || []).slice(0, 3).reverse().concat(Array(3).fill(null)).slice(0, 3).map((it, i) => (
            <div key={i} className="card3">
              {data ? <span className="callno" title="Código desta ficha na sua biblioteca">{it ? callNo(it) : "LB·0000"}</span> : <span className="skeleton" style={{ display: "block", width: 56, height: 10 }} />}
              {data ? <div className="t clamp2">{it ? it.title || it.url : i === 2 ? "Sua primeira ficha aparece aqui" : ""}</div> : <div className="skeleton" style={{ width: `${i === 2 ? 72 : 55}%`, height: 12, marginTop: 10 }} />}
            </div>
          ))}
          <div className="count num">{data ? <>{total.toLocaleString("pt-BR")}<small>referências</small></> : <span className="skeleton" style={{ display: "block", width: 64, height: 30 }} />}</div>
          <span className="sr"> Abrir a Biblioteca</span>
        </Link>
      </section>

      {(loading && !data) || (data && !rescueSettled) ? <SkeletonList /> : total === 0 ? (
        <section className="panel" style={{ maxWidth: 760 }}>
          <Empty title="Sua biblioteca está vazia." action={
            <div className="row-gap">
              <button className="btn primary" onClick={() => openAdd()}><Icon name="plus" /> Adicionar links</button>
              <Link className="btn" href="/comece"><Icon name="info" /> Como usar</Link>
              <Link className="btn" href="/importar"><Icon name="upload" /> Importar favoritos ou lista</Link>
              <Link className="btn ghost" href="/configuracoes#ia">Configurar IA (opcional)</Link>
            </div>
          }>
            Comece salvando um link. O LinkBase lê cada conteúdo, resume, classifica e relaciona — funciona sem IA e fica melhor com ela. Tudo o que você guardar é visível só para a sua conta.
          </Empty>
        </section>
      ) : data ? (
        <div className="home-grid">
          <div className="stack-l">
            <RescueCard data={rescue.data} setData={rescue.setData} />
            <section>
              <div className="section-head"><h2>Adicionados recentemente</h2><Link className="more" href="/biblioteca">Ver biblioteca</Link></div>
              <div className="list">{data.recent.map((i) => <ItemRow key={i.id} item={i} />)}</div>
            </section>
            {data.unanalyzed.length > 0 && (
              <section>
                <div className="section-head"><h2>Em análise</h2><Link className="more" href="/entrada">Caixa de entrada</Link></div>
                <div className="list">{data.unanalyzed.map((i) => <ItemRow key={i.id} item={i} />)}</div>
              </section>
            )}
          </div>
          <div className="stack-l">
            {data.favorites.length > 0 && (
              <section>
                <div className="section-head"><h2>Favoritos</h2><Link className="more" href="/biblioteca?fav=1">Todos</Link></div>
                {data.favorites.map((i) => <Link key={i.id} href={`/ficha?id=${i.id}`} className="mini"><span className="callno" title="Código desta ficha na sua biblioteca">{callNo(i)}</span><span className="t ellipsis">{i.title || i.url}</span></Link>)}
              </section>
            )}
            {data.categories.length > 0 && (
              <section>
                <div className="section-head"><h2>Categorias</h2></div>
                <div className="catlist">
                  {data.categories.map((c) => (
                    <Link key={c.slug} href={`/biblioteca?cat=${c.slug}`}>
                      <span className="callno" style={{ width: 22 }}>{CATEGORY_BY_SLUG[c.slug]?.code}</span>
                      <span style={{ flex: 1 }}>{CATEGORY_BY_SLUG[c.slug]?.label || c.slug}</span>
                      <span className="bar" style={{ width: `${Math.round((c.n / maxCat) * 70)}px` }} />
                      <span className="num muted" style={{ width: 28, textAlign: "right" }}>{c.n}</span>
                    </Link>
                  ))}
                </div>
              </section>
            )}
            {data.projects.length > 0 && (
              <section>
                <div className="section-head"><h2>Projetos ativos</h2><Link className="more" href="/projetos">Todos</Link></div>
                {data.projects.map((p) => (
                  <Link key={p.id} href={`/projetos?id=${p.id}`} className="mini">
                    <Icon name="project" size={15} />
                    <span className="t" style={{ flex: 1 }}>{p.name}</span>
                    <span className="muted num" style={{ fontSize: "calc(12.5 * var(--u))" }}>{p.items} ref.{p.suggested ? ` · ${p.suggested} sugest.` : ""}</span>
                  </Link>
                ))}
              </section>
            )}
            {data.suggestions.length > 0 && (
              <section>
                <div className="section-head"><h2>Conexões encontradas</h2></div>
                {data.suggestions.map((s, i) => (
                  <Link key={i} href={`/ficha?id=${s.a_id}`} className="mini" style={{ display: "block" }}>
                    <span className="seal">{RELATION_TYPES[s.type]}</span> <span className="t">#{s.a_seq} {s.a_title}</span> <span className="muted">→ #{s.b_seq} {s.b_title}</span>
                  </Link>
                ))}
              </section>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
