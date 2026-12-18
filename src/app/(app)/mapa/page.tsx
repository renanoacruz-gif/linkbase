"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { forceSimulation, forceLink, forceManyBody, forceCenter, forceCollide, forceX, forceY, type SimulationNodeDatum, type SimulationLinkDatum } from "d3-force";
import { useApi } from "@/client/api";
import { Empty } from "@/components/ui";
import { Icon } from "@/components/icons";
import { CATEGORIES, CATEGORY_BY_SLUG, RELATION_TYPES } from "@/lib/taxonomy";

type N = SimulationNodeDatum & { id: string; kind: "item" | "cat" | "proj"; label: string; ref?: string; deg: number; rel: number; cat?: string };
// Matiz por categoria (ângulo áureo: vizinhas na lista ficam bem distintas). Luminosidade vem do tema (--cat-l).
const catHue = (slug?: string) => { const i = CATEGORIES.findIndex((c) => c.slug === slug); return i < 0 ? -1 : (i * 137.5) % 360; };
type L = SimulationLinkDatum<N> & { kind: "rel" | "cat" | "proj"; type?: string; confirmed?: boolean };
type G = { items: { id: string; seq: number; title: string | null; url: string | null; categories: string[] }[]; relations: { a: string; b: string; type: string; status: string }[]; projectLinks: { project_id: string; item_id: string; status: string }[]; projects: { id: string; name: string }[] };

export default function MapPage() {
  const { data, loading } = useApi<G>("graph");
  const [show, setShow] = useState({ cat: true, proj: true, onlyConnected: false });
  const [focus, setFocus] = useState("");
  const [legendOpen, setLegendOpen] = useState(true);
  useEffect(() => { if (window.matchMedia("(max-width: 767px)").matches) setLegendOpen(false); }, []);
  const canvas = useRef<HTMLCanvasElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const fitRef = useRef<(() => void) | null>(null);
  const legendOpenRef = useRef(true);
  legendOpenRef.current = legendOpen;
  const topCats = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of data?.items || []) { const c = (i.categories || [])[0]; if (c) m.set(c, (m.get(c) || 0) + 1); }
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([slug, n]) => ({ slug, n, label: CATEGORY_BY_SLUG[slug]?.label || slug }));
  }, [data]);

  const graph = useMemo(() => {
    if (!data) return null;
    const nodes = new Map<string, N>();
    const links: L[] = [];
    for (const i of data.items) nodes.set(i.id, { id: i.id, kind: "item", label: `#${i.seq} ${i.title || i.url || ""}`, deg: 0, rel: 0, cat: (i.categories || [])[0] });
    for (const r of data.relations) if (nodes.has(r.a) && nodes.has(r.b)) links.push({ source: r.a, target: r.b, kind: "rel", type: r.type, confirmed: r.status === "confirmada" });
    if (show.proj) {
      for (const p of data.projects) nodes.set("p:" + p.id, { id: "p:" + p.id, kind: "proj", label: p.name, ref: p.id, deg: 0, rel: 0 });
      for (const l of data.projectLinks) if (nodes.has(l.item_id)) links.push({ source: "p:" + l.project_id, target: l.item_id, kind: "proj", confirmed: l.status === "aceita" });
    }
    if (show.cat) for (const i of data.items) for (const c of (i.categories || []).slice(0, 1)) {
      if (!nodes.has("c:" + c)) nodes.set("c:" + c, { id: "c:" + c, kind: "cat", label: CATEGORY_BY_SLUG[c]?.label || c, ref: c, deg: 0, rel: 0 });
      links.push({ source: "c:" + c, target: i.id, kind: "cat" });
    }
    for (const l of links) { const a = nodes.get(l.source as string)!, b = nodes.get(l.target as string)!; a.deg++; b.deg++; if (l.kind !== "cat") { a.rel++; b.rel++; } }
    let list = [...nodes.values()];
    if (show.onlyConnected) {
      const keep = new Set(links.filter((l) => l.kind !== "cat").flatMap((l) => [l.source as string, l.target as string]));
      list = list.filter((n) => keep.has(n.id));
      return { nodes: list, links: links.filter((l) => l.kind !== "cat" && keep.has(l.source as string) && keep.has(l.target as string)) };
    }
    return { nodes: list, links };
  }, [data, show]);

  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !graph || !graph.nodes.length) return;
    const ctx = cv.getContext("2d")!;
    const css = getComputedStyle(document.documentElement);
    const col = { ink: css.getPropertyValue("--ink-2").trim(), muted: css.getPropertyValue("--muted").trim(), hair: css.getPropertyValue("--hair-3").trim(), hl: css.getPropertyValue("--hl").trim(), good: "#2FA36A", bg: css.getPropertyValue("--surface").trim() };
    const catL = css.getPropertyValue("--cat-l").trim() || "64%";
    const catColor = (slug?: string) => { const h = catHue(slug); return h < 0 ? col.ink : `hsl(${h} 70% ${catL})`; };
    let W = 0, H = 0, dpr = 1;
    const view = { x: 0, y: 0, k: 1 };
    const resize = () => { dpr = devicePixelRatio || 1; W = cv.clientWidth; H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr; };
    resize();
    const sim = forceSimulation<N>(graph.nodes)
      .force("link", forceLink<N, L>(graph.links).id((d) => d.id).distance((l) => (l.kind === "rel" ? 50 : l.kind === "proj" ? 80 : 60)).strength((l) => (l.kind === "rel" ? 0.6 : 0.15)))
      .force("charge", forceManyBody().strength((d) => ((d as N).kind === "item" ? -40 : -260)))
      .force("center", forceCenter(0, 0))
      .force("x", forceX(0).strength(0.06))
      .force("y", forceY(0).strength(0.06))
      .force("collide", forceCollide<N>().radius((d) => r(d) + 3));
    sim.stop();
    const f = focus.trim().toLowerCase();
    // item: maior = mais relações reais (relações e projetos); categorias e projetos crescem com o nº de ligações
    function r(n: N) { return n.kind === "item" ? 4 + Math.min(6, n.rel * 1.6) : 9 + Math.min(10, Math.sqrt(n.deg) * 1.6); }
    const draw = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.translate(W / 2 + view.x, H / 2 + view.y);
      ctx.scale(view.k, view.k);
      for (const l of graph.links) {
        const s = l.source as N, t = l.target as N;
        ctx.beginPath(); ctx.moveTo(s.x!, s.y!); ctx.lineTo(t.x!, t.y!);
        ctx.strokeStyle = l.kind === "rel" ? (l.confirmed ? col.hl : col.ink) : l.kind === "proj" ? col.good : col.hair;
        ctx.globalAlpha = l.kind === "cat" ? 0.25 : l.kind === "rel" ? (l.confirmed ? 0.9 : 0.45) : l.confirmed ? 0.7 : 0.3;
        ctx.lineWidth = (l.kind === "rel" ? 1.4 : 0.8) / view.k;
        if (l.kind === "proj" && !l.confirmed) ctx.setLineDash([3 / view.k, 3 / view.k]); else ctx.setLineDash([]);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      for (const n of graph.nodes) {
        const match = f && n.label.toLowerCase().includes(f);
        ctx.globalAlpha = f && !match ? 0.25 : 1;
        ctx.beginPath(); ctx.arc(n.x!, n.y!, r(n), 0, Math.PI * 2);
        if (n.kind === "item") { ctx.fillStyle = match ? col.hl : catColor(n.cat); ctx.fill(); }
        else { ctx.fillStyle = col.bg; ctx.fill(); ctx.lineWidth = 2 / view.k; ctx.strokeStyle = n.kind === "cat" ? catColor(n.ref) : col.good; ctx.stroke(); }
      }
      // rótulos por prioridade (filtro > categorias/projetos > itens com mais relações); sem sobreposição e sempre dentro da tela
      const ox = W / 2 + view.x, oy = H / 2 + view.y;
      const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
      const cand = graph.nodes.filter((n) => n.kind !== "item" || (f && n.label.toLowerCase().includes(f)) || view.k > 1.8 || (n.rel >= 2 && view.k > 1.6));
      const prio = (n: N) => ((f && n.label.toLowerCase().includes(f)) ? 1e6 : 0) + (n.kind === "item" ? n.rel : 1000 + n.deg);
      cand.sort((a, b) => prio(b) - prio(a));
      ctx.lineJoin = "round";
      for (const n of cand) {
        const match = !!f && n.label.toLowerCase().includes(f);
        ctx.globalAlpha = f && !match ? 0.25 : 1;
        const txt = n.label.slice(0, 40);
        const px = (n.kind === "item" ? 10 : n.deg > 20 ? 13 : 12) / view.k; // texto com tamanho fixo na tela, qualquer que seja o zoom
        ctx.font = `${n.kind === "item" ? "" : "600 "}${px}px "Lucida Grande", sans-serif`;
        const w = ctx.measureText(txt).width, rr = r(n);
        let tx = n.x! + rr + 4;
        if (ox + (tx + w) * view.k > W - 8) tx = n.x! - rr - 4 - w; // não cabe à direita: vai para a esquerda
        const ty = n.y! + 4, m = 2 / view.k;
        const box = { x0: tx - m, y0: ty - px - m, x1: tx + w + m, y1: ty + px * 0.3 + m };
        const sx0 = ox + box.x0 * view.k, sx1 = ox + box.x1 * view.k, sy0 = oy + box.y0 * view.k, sy1 = oy + box.y1 * view.k;
        if (sx0 < 4 || sx1 > W - 4 || sy0 < 4 || sy1 > H - 4) continue;
        if (!match && placed.some((q) => box.x0 < q.x1 && box.x1 > q.x0 && box.y0 < q.y1 && box.y1 > q.y0)) continue;
        placed.push(box);
        ctx.lineWidth = 3 / view.k; ctx.strokeStyle = col.bg; ctx.strokeText(txt, tx, ty);
        ctx.fillStyle = n.kind === "item" ? col.muted : col.ink;
        ctx.fillText(txt, tx, ty);
      }
      ctx.globalAlpha = 1;
    };
    // enquadra tudo ao abrir: roda a simulação antes do primeiro desenho e ajusta zoom/posição ao espaço livre (fora da legenda)
    const fit = () => {
      if (!graph.nodes.length) return;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const n of graph.nodes) { const rr = r(n) + 16; x0 = Math.min(x0, n.x! - rr); y0 = Math.min(y0, n.y! - rr); x1 = Math.max(x1, n.x! + rr); y1 = Math.max(y1, n.y! + rr); }
      const padL = innerWidth >= 768 && legendOpenRef.current ? 300 : 0;
      const k = Math.max(0.2, Math.min(1.4, 0.92 * Math.min(Math.max(120, W - padL) / (x1 - x0), H / (y1 - y0))));
      view.k = k; view.x = padL / 2 - ((x0 + x1) / 2) * k; view.y = -((y0 + y1) / 2) * k;
      draw();
    };
    fitRef.current = fit;
    sim.tick(250);
    fit();
    sim.on("tick", draw);
    sim.alpha(0.08).restart();
    const toWorld = (cx: number, cy: number) => ({ x: (cx - W / 2 - view.x) / view.k, y: (cy - H / 2 - view.y) / view.k });
    const hit = (cx: number, cy: number) => { const p = toWorld(cx, cy); let best: N | null = null, bd = Infinity; for (const n of graph.nodes) { const d = Math.hypot(n.x! - p.x, n.y! - p.y); if (d < r(n) + 6 / view.k && d < bd) { best = n; bd = d; } } return best; };
    let drag: { n: N | null; sx: number; sy: number; vx: number; vy: number; moved: boolean } | null = null;
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch = 0;
    const down = (e: PointerEvent) => {
      cv.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); return; }
      const n = hit(e.offsetX, e.offsetY);
      drag = { n, sx: e.offsetX, sy: e.offsetY, vx: view.x, vy: view.y, moved: false };
      if (n) { n.fx = n.x; n.fy = n.y; sim.alphaTarget(0.2).restart(); }
    };
    const move = (e: PointerEvent) => {
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (pointers.size === 2) { const [a, b] = [...pointers.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch) view.k = Math.max(0.2, Math.min(5, view.k * (d / pinch))); pinch = d; draw(); return; }
      if (drag) {
        if (Math.hypot(e.offsetX - drag.sx, e.offsetY - drag.sy) > 3) drag.moved = true;
        if (drag.n) { const p = toWorld(e.offsetX, e.offsetY); drag.n.fx = p.x; drag.n.fy = p.y; }
        else { view.x = drag.vx + e.offsetX - drag.sx; view.y = drag.vy + e.offsetY - drag.sy; draw(); }
        return;
      }
      const n = hit(e.offsetX, e.offsetY);
      if (tip.current) {
        tip.current.hidden = !n;
        if (n) { tip.current.textContent = n.kind === "item" ? n.label : `${n.kind === "cat" ? "Categoria" : "Projeto"}: ${n.label} · ${n.deg} conexões`; tip.current.style.left = `${e.offsetX + 14}px`; tip.current.style.top = `${e.offsetY + 14}px`; }
      }
      cv.style.cursor = n ? "pointer" : "grab";
    };
    const up = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = 0;
      if (drag?.n) { drag.n.fx = null; drag.n.fy = null; sim.alphaTarget(0); }
      if (drag && !drag.moved && drag.n) {
        const n = drag.n;
        router.push(n.kind === "item" ? `/ficha?id=${n.id}` : n.kind === "cat" ? `/biblioteca?cat=${n.ref}` : `/projetos?id=${n.ref}`);
      }
      drag = null;
    };
    const wheel = (e: WheelEvent) => { e.preventDefault(); const k = Math.max(0.2, Math.min(5, view.k * (e.deltaY < 0 ? 1.12 : 0.9))); const p = toWorld(e.offsetX, e.offsetY); view.k = k; view.x = e.offsetX - W / 2 - p.x * k; view.y = e.offsetY - H / 2 - p.y * k; draw(); };
    cv.addEventListener("pointerdown", down); cv.addEventListener("pointermove", move); cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up); cv.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("resize", resize);
    return () => { fitRef.current = null; sim.stop(); cv.removeEventListener("pointerdown", down); cv.removeEventListener("pointermove", move); cv.removeEventListener("pointerup", up); cv.removeEventListener("pointercancel", up); cv.removeEventListener("wheel", wheel); window.removeEventListener("resize", resize); };
  }, [graph, focus, router]);

  if (loading && !data) return <div className="content"><div className="skeleton" style={{ height: 300 }} /></div>;
  if (!data?.items.length) return <div className="content"><h1 className="sr">Mapa de conhecimento</h1><Empty title="O mapa aparece quando houver referências.">Ele mostra conexões reais: relações entre conteúdos, categorias e projetos.</Empty></div>;
  const relCount = data.relations.length;
  return (
    <div className="graph-wrap">
      <h1 className="sr">Mapa de conhecimento</h1>
      <canvas ref={canvas} role="img" aria-label={`Mapa de conhecimento com ${data.items.length} referências e ${relCount} relações. Use a Biblioteca para navegação por teclado.`} />
      <div ref={tip} className="graph-tip" hidden />
      <button type="button" className="btn graph-fit" onClick={() => fitRef.current?.()}><Icon name="refresh" size={14} /> Centralizar</button>
      <div className={`graph-legend${legendOpen ? "" : " closed"}`}>
        <div className="row-gap" style={{ justifyContent: "space-between" }}>
          <b style={{ fontFamily: "var(--f-head)", fontSize: "calc(14 * var(--u))" }}>Mapa de conhecimento</b>
          <button type="button" className="btn sm ghost m-only" aria-expanded={legendOpen} aria-controls="graph-legend-body" onClick={() => setLegendOpen((o) => !o)}><Icon name={legendOpen ? "chevronDown" : "filter"} size={14} /> {legendOpen ? "Recolher" : "Legenda e filtros"}</button>
        </div>
        <div id="graph-legend-body" className="legend-body" hidden={!legendOpen}>
        <span className="muted">{data.items.length} referências · {relCount} relações · {data.projectLinks.length} vínculos com projetos</span>
        <input className="input" style={{ minHeight: 32 }} placeholder="Destacar…" value={focus} onChange={(e) => setFocus(e.target.value)} aria-label="Destacar nós" />
        <span><i style={{ background: "var(--ink-2)" }} />Referência <i style={{ border: "2px solid var(--hl)", marginLeft: 10 }} />Categoria <i style={{ border: "2px solid #2FA36A", marginLeft: 10 }} />Projeto</span>
        <span className="muted">Cor = categoria principal · tamanho = nº de relações</span>
        <span className="cat-keys">{topCats.map((c) => <span key={c.slug}><i style={{ background: `hsl(${catHue(c.slug)} 70% var(--cat-l))` }} />{c.label} · {c.n}</span>)}</span>
        <span className="muted">Linha clara: relação confirmada · tracejado: sugestão de projeto</span>
        <label className="row-gap"><input type="checkbox" className="check" checked={show.cat} onChange={(e) => setShow({ ...show, cat: e.target.checked })} /> Categorias</label>
        <label className="row-gap"><input type="checkbox" className="check" checked={show.proj} onChange={(e) => setShow({ ...show, proj: e.target.checked })} /> Projetos</label>
        <label className="row-gap"><input type="checkbox" className="check" checked={show.onlyConnected} onChange={(e) => setShow({ ...show, onlyConnected: e.target.checked })} /> Só itens com relações</label>
        <span className="muted" title={Object.values(RELATION_TYPES).join(", ")}>Arraste para mover · role ou faça pinça para zoom · clique para abrir</span>
        </div>
      </div>
    </div>
  );
}
