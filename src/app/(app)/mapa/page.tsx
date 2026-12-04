"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { forceSimulation, forceLink, forceManyBody, forceCollide, forceX, forceY, type SimulationNodeDatum, type SimulationLinkDatum } from "d3-force";
import { useApi } from "@/client/api";
import { Empty } from "@/components/ui";
import { Icon } from "@/components/icons";
import { CATEGORIES, CATEGORY_BY_SLUG, RELATION_TYPES } from "@/lib/taxonomy";

type N = SimulationNodeDatum & { id: string; kind: "root" | "item" | "cat" | "proj"; label: string; ref?: string; deg: number; rel: number; cat?: string; tx?: number; ty?: number; sg: number };
// Matiz por categoria (ângulo áureo: vizinhas na lista ficam bem distintas). Luminosidade vem do tema (--cat-l).
const catHue = (slug?: string) => { const i = CATEGORIES.findIndex((c) => c.slug === slug); return i < 0 ? -1 : (i * 137.5) % 360; };
type L = SimulationLinkDatum<N> & { kind: "rel" | "cat" | "proj" | "root" | "leaf"; type?: string; confirmed?: boolean };
type G = { items: { id: string; seq: number; title: string | null; url: string | null; categories: string[] }[]; relations: { a: string; b: string; type: string; status: string }[]; projectLinks: { project_id: string; item_id: string; status: string }[]; projects: { id: string; name: string }[] };

export default function MapPage() {
  const { data, loading } = useApi<G>("graph");
  const { data: me, loading: meLoading } = useApi<{ user: { email: string; name: string | null } }>("auth/me");
  const rootName = (me?.user.name || me?.user.email?.split("@")[0] || "Você").trim();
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
    if (!data || (meLoading && !me)) return null;
    const sg = (id: string) => { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0; return h % 2 ? 1 : -1; };
    const mk = (n: Omit<N, "sg" | "deg" | "rel">): N => ({ ...n, deg: 0, rel: 0, sg: sg(n.id) });
    const nodes = new Map<string, N>();
    const links: L[] = [];
    nodes.set("root", mk({ id: "root", kind: "root", label: rootName, fx: 0, fy: 0, x: 0, y: 0 }));
    for (const i of data.items) nodes.set(i.id, mk({ id: i.id, kind: "item", label: `#${i.seq} ${i.title || i.url || ""}`, cat: (i.categories || [])[0] || "" }));
    for (const r of data.relations) if (nodes.has(r.a) && nodes.has(r.b)) links.push({ source: r.a, target: r.b, kind: "rel", type: r.type, confirmed: r.status === "confirmada" });
    if (show.proj) {
      for (const p of data.projects) { nodes.set("p:" + p.id, mk({ id: "p:" + p.id, kind: "proj", label: p.name, ref: p.id })); links.push({ source: "root", target: "p:" + p.id, kind: "root" }); }
      for (const l of data.projectLinks) if (nodes.has(l.item_id)) links.push({ source: "p:" + l.project_id, target: l.item_id, kind: "proj", confirmed: l.status === "aceita" });
    }
    for (const i of data.items) {
      const c = (i.categories || [])[0];
      if (show.cat && c) {
        if (!nodes.has("c:" + c)) { nodes.set("c:" + c, mk({ id: "c:" + c, kind: "cat", label: CATEGORY_BY_SLUG[c]?.label || c, ref: c })); links.push({ source: "root", target: "c:" + c, kind: "root" }); }
        links.push({ source: "c:" + c, target: i.id, kind: "cat" });
      } else links.push({ source: "root", target: i.id, kind: "leaf" });
    }
    for (const l of links) { if (l.kind === "root" || l.kind === "leaf") continue; const a = nodes.get(l.source as string)!, b = nodes.get(l.target as string)!; a.deg++; b.deg++; if (l.kind !== "cat") { a.rel++; b.rel++; } }
    nodes.get("root")!.deg = data.items.length;
    let list = [...nodes.values()];
    let out = links;
    if (show.onlyConnected) {
      const rp = links.filter((l) => l.kind === "rel" || l.kind === "proj");
      const keep = new Set(rp.flatMap((l) => [l.source as string, l.target as string]));
      keep.add("root");
      const viaProj = new Set(rp.filter((l) => l.kind === "proj").map((l) => l.target as string));
      out = rp.filter((l) => keep.has(l.source as string) && keep.has(l.target as string));
      list = list.filter((n) => keep.has(n.id));
      for (const n of list) { if (n.kind === "proj") out.push({ source: "root", target: n.id, kind: "root" }); else if (n.kind === "item" && !viaProj.has(n.id)) out.push({ source: "root", target: n.id, kind: "leaf" }); }
    }
    // Cérebro: tamanho cresce com o nº de nós; cada categoria ganha uma região (espiral áurea) dentro dos hemisférios, projetos ficam mais perto do núcleo
    const S = Math.max(200, Math.sqrt(list.length) * 26), ys = typeof window !== "undefined" && window.innerWidth < 768 ? 1.5 : 1; // celular (retrato): cérebro mais alto, para caber mais espaço entre os nós
    const spot = (i: number, n: number, sx: number, sy: number, r0 = 0, r1 = 0.82) => { const a = i * 2.39996, rho = r0 + (r1 - r0) * Math.sqrt((i + 0.5) / Math.max(1, n)); return [Math.cos(a) * rho * S * sx, Math.sin(a) * rho * S * sy] as const; };
    const counts = new Map<string, number>();
    for (const n of list) if (n.kind === "item") counts.set(n.cat || "", (counts.get(n.cat || "") || 0) + 1);
    const slugs = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
    const anchor = new Map(slugs.map((k, i) => [k, spot(i, slugs.length, 0.95, 0.72 * ys, 0.3, 0.86)] as const));
    const projs = list.filter((n) => n.kind === "proj");
    projs.forEach((n, i) => { const [x, y] = spot(i, projs.length, 0.9, 0.7 * ys, 0.3, 0.5); n.tx = x; n.ty = y; });
    let j = 0;
    for (const n of list) {
      if (n.kind === "root" || n.kind === "proj") continue;
      const [x, y] = anchor.get(n.kind === "cat" ? n.ref! : n.cat || "") || [0, 0];
      n.tx = x; n.ty = y;
      const a = j++ * 2.39996, rr = n.kind === "cat" ? 0 : 10 + Math.sqrt(j) * 3;
      n.x = x + Math.cos(a) * rr; n.y = y + Math.sin(a) * rr;
    }
    projs.forEach((n) => { n.x = n.tx; n.y = n.ty; });
    return { nodes: list, links: out, S, ys };
  }, [data, show, me, meLoading, rootName]);

  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !graph || !graph.nodes.length) return;
    const ctx = cv.getContext("2d")!;
    const rootNode = graph.nodes.find((x) => x.kind === "root")!;
    const css = getComputedStyle(document.documentElement);
    const col = { ink: css.getPropertyValue("--ink-2").trim(), muted: css.getPropertyValue("--muted").trim(), hair: css.getPropertyValue("--hair-3").trim(), hl: css.getPropertyValue("--hl").trim(), good: "#2FA36A", onHl: css.getPropertyValue("--bg").trim(), bg: css.getPropertyValue("--surface").trim() };
    const catL = css.getPropertyValue("--cat-l").trim() || "64%";
    const catColor = (slug?: string) => { const h = catHue(slug); return h < 0 ? col.ink : `hsl(${h} 70% ${catL})`; };
    let W = 0, H = 0, dpr = 1;
    const view = { x: 0, y: 0, k: 1 };
    const resize = () => { dpr = devicePixelRatio || 1; W = cv.clientWidth; H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr; };
    resize();
    const S = graph.S;
    // hemisférios: duas elipses lado a lado com uma fissura entre elas; nós ficam dentro delas (a raiz fica na fissura, como o corpo caloso)
    const HC = 0.53 * S, HX = 0.51 * S, HY = 0.8 * S * graph.ys, GAP = 0.04 * S;
    const contain = () => {
      for (const n of graph.nodes) {
        if (n.kind === "root") continue;
        const side = (n.x ?? 0) < 0 ? -1 : 1, ex = side * HC;
        const dx = ((n.x ?? 0) - ex) / HX, dy = (n.y ?? 0) / HY, d = Math.hypot(dx, dy);
        const lim = 0.9 - (r(n) + 2) / HX;
        if (d > lim) { n.vx! += ((n.x ?? 0) - ex) * (lim / d - 1) * 0.5; n.vy! += (n.y ?? 0) * (lim / d - 1) * 0.5; }
        const ax = Math.abs(n.x ?? 0);
        if (ax < GAP) n.vx! += side * (GAP - ax) * 0.5;
      }
    };
    const sim = forceSimulation<N>(graph.nodes)
      .force("link", forceLink<N, L>(graph.links).id((d) => d.id).distance((l) => (l.kind === "rel" ? 50 : l.kind === "proj" ? 70 : l.kind === "cat" ? 38 : 100)).strength((l) => (l.kind === "cat" ? 0.6 : l.kind === "rel" ? 0.15 : l.kind === "proj" ? 0.12 : 0)))
      .force("charge", forceManyBody<N>().strength((d) => (d.kind === "item" ? -28 : d.kind === "root" ? 0 : -180)))
      .force("x", forceX<N>((d) => d.tx ?? 0).strength((d) => (d.kind === "root" ? 0 : d.kind === "item" ? 0.07 : 0.3)))
      .force("y", forceY<N>((d) => d.ty ?? 0).strength((d) => (d.kind === "root" ? 0 : d.kind === "item" ? 0.07 : 0.3)))
      .force("contain", contain)
      .force("collide", forceCollide<N>().radius((d) => (d.kind === "root" ? 44 : r(d) + 3)));
    sim.stop();
    const f = focus.trim().toLowerCase();
    // item: maior = mais relações reais (relações e projetos); categorias e projetos crescem com o nº de ligações
    function r(n: N) { return n.kind === "root" ? 24 : n.kind === "item" ? 4 + Math.min(6, n.rel * 1.6) : 9 + Math.min(10, Math.sqrt(n.deg) * 1.6); }
    const draw = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.translate(W / 2 + view.x, H / 2 + view.y);
      ctx.scale(view.k, view.k);
      drawBrain();
      for (const l of graph.links) {
        const s = l.source as N, t = l.target as N;
        ctx.beginPath(); ctx.moveTo(s.x!, s.y!);
        if (l.kind === "root" || l.kind === "leaf") { const sgn = t.sg; ctx.quadraticCurveTo((s.x! + t.x!) / 2 - (t.y! - s.y!) * 0.12 * sgn, (s.y! + t.y!) / 2 + (t.x! - s.x!) * 0.12 * sgn, t.x!, t.y!); }
        else ctx.lineTo(t.x!, t.y!);
        ctx.strokeStyle = l.kind === "rel" ? (l.confirmed ? col.hl : col.ink) : l.kind === "proj" ? col.good : l.kind === "root" ? col.hl : col.hair;
        ctx.globalAlpha = l.kind === "root" ? 0.5 : l.kind === "leaf" ? 0.12 : l.kind === "cat" ? 0.25 : l.kind === "rel" ? (l.confirmed ? 0.9 : 0.45) : l.confirmed ? 0.7 : 0.3;
        ctx.lineWidth = (l.kind === "rel" || l.kind === "root" ? 1.4 : 0.8) / view.k;
        if (l.kind === "proj" && !l.confirmed) ctx.setLineDash([3 / view.k, 3 / view.k]); else ctx.setLineDash([]);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      for (const n of graph.nodes) {
        if (n.kind === "root") continue;
        const match = f && n.label.toLowerCase().includes(f);
        ctx.globalAlpha = f && !match ? 0.25 : 1;
        ctx.beginPath(); ctx.arc(n.x!, n.y!, r(n), 0, Math.PI * 2);
        if (n.kind === "item") { ctx.fillStyle = match ? col.hl : catColor(n.cat); ctx.fill(); }
        else { ctx.fillStyle = col.bg; ctx.fill(); ctx.lineWidth = 2 / view.k; ctx.strokeStyle = n.kind === "cat" ? catColor(n.ref) : col.good; ctx.stroke(); }
        if (n.kind !== "item" || match || view.k > 1.8 || (n.rel >= 2 && view.k > 1.6)) {
          const txt = n.label.slice(0, 40), ty = n.y! + 4;
          const px = (n.kind === "item" ? 10 : n.deg > 20 ? 13 : 12) / view.k; // texto com tamanho fixo na tela, qualquer que seja o zoom
          ctx.font = `${n.kind === "item" ? "" : "600 "}${px}px "Lucida Grande", sans-serif`;
          const flip = W / 2 + view.x + (n.x! + r(n) + 4 + ctx.measureText(txt).width) * view.k > W - 8; // sem espaço à direita: escreve à esquerda
          const tx = flip ? n.x! - r(n) - 4 : n.x! + r(n) + 4;
          ctx.textAlign = flip ? "right" : "start";
          ctx.lineJoin = "round"; ctx.lineWidth = 3 / view.k; ctx.strokeStyle = col.bg; ctx.strokeText(txt, tx, ty);
          ctx.fillStyle = n.kind === "item" ? col.muted : col.ink;
          ctx.fillText(txt, tx, ty);
          ctx.textAlign = "start";
        }
      }
      drawRoot();
      ctx.globalAlpha = 1;
    };
    // contorno do cérebro: dois hemisférios com borda ondulada, giros tracejados por dentro e a fissura central
    const wob = (t: number, ph: number, amp: number) => 1 + amp * Math.sin(7 * t + ph) + amp * 0.6 * Math.sin(11 * t + ph * 2) + amp * 0.3 * Math.sin(19 * t);
    const hemi = (side: number, scale: number, ph: number, amp: number) => {
      ctx.beginPath();
      for (let i = 0; i <= 120; i++) {
        const t = (i / 120) * Math.PI * 2, rho = scale * wob(t, ph, amp);
        const x = side * (HC + Math.cos(t) * HX * rho * (1 + 0.07 * Math.sin(t))), y = Math.sin(t) * HY * rho;
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.closePath();
    };
    function drawBrain() {
      for (const side of [-1, 1]) {
        hemi(side, 1, 0.4, 0.035);
        ctx.globalAlpha = 0.05; ctx.fillStyle = col.hl; ctx.fill();
        ctx.globalAlpha = 0.9; ctx.lineWidth = 2 / view.k; ctx.strokeStyle = col.hair; ctx.setLineDash([]); ctx.stroke();
        for (const [sc, ph] of [[0.74, 1.1], [0.5, 2.3]] as const) { hemi(side, sc, ph, 0.07); ctx.globalAlpha = 0.24; ctx.lineWidth = 1.4 / view.k; ctx.setLineDash([S * 0.07, S * 0.05]); ctx.stroke(); }
        ctx.setLineDash([]);
      }
      ctx.globalAlpha = 1;
    }
    function drawRoot() {
      const n = rootNode, rr = r(n), px = (v: number) => v / view.k;
      const g = ctx.createRadialGradient(0, 0, rr, 0, 0, rr * 3.2);
      g.addColorStop(0, col.hl); g.addColorStop(1, "transparent");
      ctx.globalAlpha = 0.28; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, rr * 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1; ctx.fillStyle = col.hl; ctx.beginPath(); ctx.arc(0, 0, rr, 0, Math.PI * 2); ctx.fill();
      const ini = n.label.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "•";
      ctx.font = `700 ${rr * 0.8}px "Lucida Grande", sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = col.onHl; ctx.fillText(ini, 0, 1);
      ctx.font = `700 ${px(14)}px "Lucida Grande", sans-serif`; ctx.textBaseline = "alphabetic";
      const txt = n.label.slice(0, 40), y = rr + px(22), w = ctx.measureText(txt).width, ph = px(22), pad = px(10);
      ctx.fillStyle = col.bg; ctx.strokeStyle = col.hl; ctx.lineWidth = px(1.5);
      ctx.beginPath(); ctx.roundRect(-w / 2 - pad, y - ph * 0.72, w + pad * 2, ph, ph / 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = col.ink; ctx.fillText(txt, 0, y);
      ctx.textAlign = "start";
    }
    // enquadra tudo ao abrir: roda a simulação antes do primeiro desenho e ajusta zoom/posição ao espaço livre (fora da legenda)
    const fit = () => {
      const padL = innerWidth >= 768 && legendOpenRef.current ? 300 : 0;
      const k = Math.max(0.05, Math.min(1.4, 0.94 * Math.min(Math.max(120, W - padL) / (2.3 * S), H / (1.9 * S * graph.ys))));
      view.k = k; view.x = padL / 2; view.y = 0;
      draw();
    };
    fitRef.current = fit;
    sim.tick(300);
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
      if (n && n.kind !== "root") { n.fx = n.x; n.fy = n.y; sim.alphaTarget(0.2).restart(); }
    };
    const move = (e: PointerEvent) => {
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (pointers.size === 2) { const [a, b] = [...pointers.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch) view.k = Math.max(0.05, Math.min(5, view.k * (d / pinch))); pinch = d; draw(); return; }
      if (drag) {
        if (Math.hypot(e.offsetX - drag.sx, e.offsetY - drag.sy) > 3) drag.moved = true;
        if (drag.n && drag.n.kind !== "root") { const p = toWorld(e.offsetX, e.offsetY); drag.n.fx = p.x; drag.n.fy = p.y; }
        else { view.x = drag.vx + e.offsetX - drag.sx; view.y = drag.vy + e.offsetY - drag.sy; draw(); }
        return;
      }
      const n = hit(e.offsetX, e.offsetY);
      if (tip.current) {
        tip.current.hidden = !n;
        if (n) { tip.current.textContent = n.kind === "item" ? n.label : n.kind === "root" ? `${n.label} · ${n.deg} referências` : `${n.kind === "cat" ? "Categoria" : "Projeto"}: ${n.label} · ${n.deg} conexões`; tip.current.style.left = `${e.offsetX + 14}px`; tip.current.style.top = `${e.offsetY + 14}px`; }
      }
      cv.style.cursor = n ? "pointer" : "grab";
    };
    const up = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = 0;
      if (drag?.n && drag.n.kind !== "root") { drag.n.fx = null; drag.n.fy = null; sim.alphaTarget(0); }
      if (drag && !drag.moved && drag.n) {
        const n = drag.n;
        router.push(n.kind === "item" ? `/ficha?id=${n.id}` : n.kind === "root" ? "/biblioteca" : n.kind === "cat" ? `/biblioteca?cat=${n.ref}` : `/projetos?id=${n.ref}`);
      }
      drag = null;
    };
    const wheel = (e: WheelEvent) => { e.preventDefault(); const k = Math.max(0.05, Math.min(5, view.k * (e.deltaY < 0 ? 1.12 : 0.9))); const p = toWorld(e.offsetX, e.offsetY); view.k = k; view.x = e.offsetX - W / 2 - p.x * k; view.y = e.offsetY - H / 2 - p.y * k; draw(); };
    cv.addEventListener("pointerdown", down); cv.addEventListener("pointermove", move); cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up); cv.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("resize", resize);
    return () => { fitRef.current = null; sim.stop(); cv.removeEventListener("pointerdown", down); cv.removeEventListener("pointermove", move); cv.removeEventListener("pointerup", up); cv.removeEventListener("pointercancel", up); cv.removeEventListener("wheel", wheel); window.removeEventListener("resize", resize); };
  }, [graph, focus, router]);

  if (loading && !data) return <div className="content"><div className="skeleton" style={{ height: 300 }} /></div>;
  if (!data?.items.length) return <div className="content"><Empty title="O mapa aparece quando houver referências.">Ele mostra conexões reais: relações entre conteúdos, categorias e projetos.</Empty></div>;
  const relCount = data.relations.length;
  return (
    <div className="graph-wrap">
      <canvas ref={canvas} role="img" aria-label={`Mapa de conhecimento em forma de cérebro: tudo parte de ${rootName}, com ${data.items.length} referências e ${relCount} relações. Use a Biblioteca para navegação por teclado.`} />
      <div ref={tip} className="graph-tip" hidden />
      <button type="button" className="btn graph-fit" onClick={() => fitRef.current?.()}><Icon name="refresh" size={14} /> Centralizar</button>
      <div className={`graph-legend${legendOpen ? "" : " closed"}`}>
        <div className="row-gap" style={{ justifyContent: "space-between" }}>
          <b style={{ fontFamily: "var(--f-head)", fontSize: 14 }}>Mapa de conhecimento</b>
          <button type="button" className="btn sm ghost m-only" aria-expanded={legendOpen} aria-controls="graph-legend-body" onClick={() => setLegendOpen((o) => !o)}><Icon name={legendOpen ? "chevronDown" : "filter"} size={14} /> {legendOpen ? "Recolher" : "Legenda e filtros"}</button>
        </div>
        <div id="graph-legend-body" className="legend-body" hidden={!legendOpen}>
        <span className="muted">{data.items.length} referências · {relCount} relações · {data.projectLinks.length} vínculos com projetos</span>
        <input className="input" style={{ minHeight: 32 }} placeholder="Destacar…" value={focus} onChange={(e) => setFocus(e.target.value)} aria-label="Destacar nós" />
        <span><i style={{ background: "var(--hl)" }} />Você <i style={{ background: "var(--ink-2)", marginLeft: 10 }} />Referência <i style={{ border: "2px solid var(--hl)", marginLeft: 10 }} />Categoria <i style={{ border: "2px solid #2FA36A", marginLeft: 10 }} />Projeto</span>
        <span className="muted">Tudo parte de {rootName} · cor = categoria principal · tamanho = nº de relações</span>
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
