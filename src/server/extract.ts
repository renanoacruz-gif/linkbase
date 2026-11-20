// Extração de metadados e texto principal. O HTML é apenas lido como dado: scripts nunca são executados.
import { parseHTML } from "linkedom";
import { Readability } from "@mozilla/readability";
import { normalizeUrl } from "@/lib/text";

export type Extracted = {
  title: string | null;
  description: string | null;
  siteName: string | null;
  image: string | null;
  favicon: string | null;
  canonical: string | null;
  lang: string | null;
  ogType: string | null;
  author: string | null;
  published: string | null;
  keywords: string[];
  jsonLdTypes: string[];
  software: { os?: string; category?: string; price?: string; currency?: string } | null;
  headings: string[];
  text: string;
  links: string[];
  installHints: string[];
};

const clean = (s: string | null | undefined, n = 600) => {
  const t = (s || "").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, n) : null;
};

function abs(href: string | null | undefined, base: string) {
  if (!href) return null;
  try {
    const u = new URL(href, base);
    return /^https?:$/.test(u.protocol) ? u.toString() : null;
  } catch {
    return null;
  }
}

const INSTALL_RE = /^(?:\$\s*)?((?:npx|npm (?:i|install)|pnpm (?:add|dlx)|yarn (?:add|dlx)|bunx?|pip3? install|pipx install|uv (?:tool )?(?:add|install|pip install)|brew install|docker (?:run|compose up|pull)|docker-compose up|cargo install|go install|winget install|choco install|scoop install|curl [^|]+\|\s*(?:ba)?sh|git clone|claude (?:mcp add|plugin)|\/plugin install)[^\n]{0,160})/gim;

// Tela de login servida no lugar do conteúdo (não é contornada; o item fica como "privado").
export function looksLikeLoginWall(text: string, title?: string | null): boolean {
  const t = `${title || ""} ${text || ""}`.replace(/\s+/g, " ").trim();
  if (t.length > 1500) return false;
  const strong = /\b(sign|log) in to (continue|view|access|open|see)\b|\bsign in with your\b|\byou (need|must) to (sign|log) in\b|\blogin required\b|\bare private to\b|fa[cç]a login para|entre (com sua conta )?para (continuar|acessar|ver)|acesso restrito/i;
  return strong.test(t) || (t.length <= 160 && /\b(sign in|log in|entrar|login)\b/i.test(t));
}

export function installHintsFrom(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(INSTALL_RE)) {
    out.add(m[1].trim().slice(0, 180));
    if (out.size >= 8) break;
  }
  return [...out];
}

export function extractHtml(html: string, url: string): Extracted {
  const { document } = parseHTML(html);
  const meta = (sel: string) => document.querySelector(sel)?.getAttribute("content") || null;
  const jsonLdTypes: string[] = [];
  let software: Extracted["software"] = null;
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const data = JSON.parse(s.textContent || "null");
      const nodes = Array.isArray(data) ? data : data?.["@graph"] || [data];
      for (const n of nodes) {
        const t = n?.["@type"];
        (Array.isArray(t) ? t : [t]).filter(Boolean).forEach((x: string) => jsonLdTypes.push(String(x)));
        if (/Application/i.test(String(t))) {
          const offer = Array.isArray(n.offers) ? n.offers[0] : n.offers;
          software = { os: n.operatingSystem, category: n.applicationCategory, price: offer?.price != null ? String(offer.price) : undefined, currency: offer?.priceCurrency };
        }
      }
    } catch {
      /* JSON-LD inválido: ignora */
    }
  }
  const iconHref =
    document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href") ||
    document.querySelector('link[rel~="icon"]')?.getAttribute("href") ||
    "/favicon.ico";
  const headings = [...document.querySelectorAll("h1,h2,h3")].map((h) => clean(h.textContent, 140)).filter(Boolean).slice(0, 40) as string[];
  const linkSet = new Set<string>();
  for (const a of document.querySelectorAll("a[href]")) {
    const h = abs(a.getAttribute("href"), url);
    if (h && !h.startsWith(url + "#")) {
      const n = normalizeUrl(h);
      if (n) linkSet.add(h);
    }
    if (linkSet.size >= 300) break;
  }
  const code = [...document.querySelectorAll("pre, code")].map((c) => c.textContent || "").join("\n");
  const head = {
    title: clean(meta('meta[property="og:title"]') || meta('meta[name="twitter:title"]') || document.querySelector("title")?.textContent || document.querySelector("h1")?.textContent, 200),
    description: clean(meta('meta[property="og:description"]') || meta('meta[name="description"]') || meta('meta[name="twitter:description"]'), 800),
    siteName: clean(meta('meta[property="og:site_name"]'), 120),
    image: abs(meta('meta[property="og:image"]') || meta('meta[name="twitter:image"]'), url),
    favicon: abs(iconHref, url),
    canonical: abs(document.querySelector('link[rel="canonical"]')?.getAttribute("href"), url),
    lang: document.documentElement?.getAttribute("lang") || null,
    ogType: meta('meta[property="og:type"]'),
    author: clean(meta('meta[name="author"]') || meta('meta[property="article:author"]'), 120),
    published: meta('meta[property="article:published_time"]') || meta('meta[name="date"]'),
    keywords: (meta('meta[name="keywords"]') || "").split(",").map((k) => k.trim()).filter(Boolean).slice(0, 20),
  };
  let text = "";
  try {
    for (const el of document.querySelectorAll("script,style,noscript,svg,iframe")) el.remove();
    const article = new Readability(document as unknown as Document, { charThreshold: 200 }).parse();
    text = article?.textContent || "";
  } catch {
    /* fallback abaixo */
  }
  if (text.trim().length < 200) text = document.body?.textContent || "";
  text = text.replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim().slice(0, 60000);
  return { ...head, jsonLdTypes, software, headings, text, links: [...linkSet], installHints: installHintsFrom(code + "\n" + text) };
}

export async function extractPdf(buf: Buffer): Promise<{ text: string; title: string | null; pages: number }> {
  const { extractText, getDocumentProxy, getMeta } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { totalPages, text } = await extractText(pdf, { mergePages: true });
  let title: string | null = null;
  try {
    const m = await getMeta(pdf);
    title = (m.info as { Title?: string })?.Title || null;
  } catch {
    /* sem metadados */
  }
  return { text: String(text).replace(/\s+\n/g, "\n").slice(0, 120000), title, pages: totalPages };
}
