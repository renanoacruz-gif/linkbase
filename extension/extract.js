// Lê a página na aba do usuário. Roda no mundo isolado da extensão: não executa nada da página
// e não envia valores de formulários, campos ocultos, tokens ou scripts (exceto JSON-LD).
globalThis.__linkbaseExtract = (opts = {}) => {
  const doc = document;
  const MAX_HTML = 2_000_000;
  const abs = (u) => { if (!u) return null; try { return new URL(u, location.href).href; } catch { return null; } };
  const http = (u) => (u && /^https?:\/\//i.test(u) ? u : null);
  const meta = (sel) => doc.querySelector(sel)?.getAttribute("content")?.trim() || null;
  const clean = (t) => (t || "").replace(/[ \t ]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

  const jsonld = [];
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try { jsonld.push(JSON.parse(s.textContent)); } catch { /* JSON inválido na página */ }
    if (jsonld.length >= 20) break;
  }

  let readable = null;
  try {
    const r = new Readability(doc.cloneNode(true), { charThreshold: 300 }).parse();
    if (r) {
      const d2 = new DOMParser().parseFromString(r.content || "", "text/html");
      d2.querySelectorAll("p,div,section,article,h1,h2,h3,h4,h5,h6,li,pre,blockquote,tr,br,figcaption,dt,dd").forEach((e) => e.append("\n"));
      readable = { title: r.title || null, text: clean(d2.body?.textContent).slice(0, 200_000), excerpt: r.excerpt || null, byline: r.byline || null, siteName: r.siteName || null };
    }
  } catch { /* Readability falha em páginas atípicas; usa o texto visível */ }
  const visible = clean(doc.body?.innerText);
  if (!readable || (readable.text || "").length < 200) {
    if (visible.length > (readable?.text?.length || 0)) readable = { ...(readable || {}), title: readable?.title || doc.title || null, text: visible.slice(0, 200_000) };
  }

  const seen = new Set();
  const images = [];
  const pin = http(opts.pinImage);
  const og = http(abs(meta('meta[property="og:image"]') || meta('meta[name="twitter:image"]')));
  for (const src of [pin, og]) if (src && !seen.has(src)) { seen.add(src); images.push({ src, alt: src === pin ? "imagem escolhida" : "imagem de capa" }); }
  [...doc.images]
    .map((i) => ({ src: http(i.currentSrc || i.src), alt: (i.alt || "").trim().slice(0, 160), w: i.naturalWidth, h: i.naturalHeight }))
    .filter((i) => i.src && i.w >= 160 && i.h >= 120)
    .sort((a, b) => b.w * b.h - a.w * a.h)
    .forEach((i) => { if (images.length < 24 && !seen.has(i.src)) { seen.add(i.src); images.push(i); } });

  const videos = [];
  const vid = (raw) => {
    const u = http(abs(raw));
    if (!u || videos.some((v) => v.src === u) || videos.length >= 12) return;
    let m, provider = null, id = null;
    if ((m = u.match(/(?:youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/))) [provider, id] = ["youtube", m[1]];
    else if ((m = u.match(/vimeo\.com\/(?:video\/)?(\d+)/))) [provider, id] = ["vimeo", m[1]];
    else if ((m = u.match(/loom\.com\/(?:share|embed)\/(\w+)/))) [provider, id] = ["loom", m[1]];
    videos.push({ src: u, provider, id });
  };
  doc.querySelectorAll("video").forEach((v) => vid(v.currentSrc || v.src || v.querySelector("source")?.src));
  doc.querySelectorAll("iframe[src]").forEach((f) => { if (/youtube|youtu\.be|vimeo|loom|wistia|vidyard/i.test(f.src)) vid(f.src); });
  vid(meta('meta[property="og:video:url"]') || meta('meta[property="og:video"]'));

  const code = [];
  const cseen = new Set();
  doc.querySelectorAll("pre, code").forEach((el) => {
    if (code.length >= 15 || (el.tagName === "CODE" && el.closest("pre"))) return;
    const t = (el.innerText || el.textContent || "").trim();
    if (t.length < 12 || (el.tagName === "CODE" && !t.includes("\n")) || cseen.has(t)) return;
    cseen.add(t);
    code.push(t.slice(0, 4000));
  });

  const frames = [];
  for (const f of doc.querySelectorAll("iframe[src]")) {
    const u = http(abs(f.getAttribute("src")));
    if (!u || frames.length >= 5 || frames.some((x) => x.src === u)) continue;
    const r = f.getBoundingClientRect();
    if (r.width < 200 || r.height < 120 || /doubleclick|googlesyndication|googletagmanager|recaptcha|facebook\.com\/plugins|platform\.twitter|youtube|youtu\.be|vimeo|loom\.com|wistia|vidyard/i.test(u)) continue;
    frames.push({ src: u, origin: new URL(u).origin, same: new URL(u).origin === location.origin });
  }

  // HTML limpo: metadados, JSON-LD e marcação do conteúdo. Sem scripts, estilos, valores de campos ou tokens.
  const root = doc.documentElement.cloneNode(true);
  root.querySelectorAll([
    'script:not([type="application/ld+json"])', "style", "noscript", "template", "svg", "canvas", "iframe", "object", "embed", "input", "textarea", "select", "dialog",
    'link[rel~="stylesheet"]', 'link[rel~="preload"]', 'link[rel~="modulepreload"]', 'link[rel~="prefetch"]',
    'meta[name*="csrf" i]', 'meta[name*="token" i]', "meta[http-equiv]",
  ].join(",")).forEach((n) => n.remove());
  for (const el of root.querySelectorAll("*")) {
    for (const a of [...el.attributes]) {
      const n = a.name;
      if (n === "style" || n === "value" || n === "nonce" || n === "integrity" || n.startsWith("on") || (n.startsWith("data-") && n !== "data-src") || n.startsWith("aria-")) el.removeAttribute(n);
    }
  }
  let html = "<!doctype html>" + root.outerHTML;
  if (html.length > MAX_HTML) {
    const head = root.querySelector("head")?.outerHTML || "";
    const main = root.querySelector("main, article, [role=main]")?.outerHTML || "";
    html = `<!doctype html><html lang="${doc.documentElement.lang || ""}">${head}<body>${main}</body></html>`.slice(0, MAX_HTML);
  }

  const sel = (opts.selection || String(getSelection() || "")).trim().slice(0, 4000);
  const jl = JSON.stringify(jsonld);
  return {
    url: location.href,
    title: doc.title || null,
    lang: doc.documentElement.lang || null,
    canonical: http(abs(doc.querySelector('link[rel="canonical"]')?.getAttribute("href"))),
    html,
    readable,
    jsonld: jl.length <= 200_000 ? jsonld : [],
    jsonldTypes: [...new Set(jsonld.flatMap((j) => (Array.isArray(j) ? j : j?.["@graph"] || [j])).map((j) => j?.["@type"]).flat().filter((t) => typeof t === "string"))].slice(0, 6),
    meta: Boolean(meta('meta[property="og:title"]') || meta('meta[name="description"]') || meta('meta[property="og:description"]')),
    images,
    videos,
    code,
    frames,
    selection: sel || null,
  };
};
