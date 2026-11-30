// Utilitários de texto e URL (servidor e cliente).

export function fold(s: string | null | undefined): string {
  return (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

const STOP = new Set(
  "a o as os um uma de da do das dos e em no na nos nas para por com sem que se ao aos como mais menos sobre the and or of to in on for with from by is are be this that it as at an your you meu minha meus minhas eu voce qual quais quero posso ja tenho tem ter ser esta este isso essa esse".split(" "),
);

export function tokens(s: string | null | undefined): string[] {
  return fold(s)
    .split(/[^a-z0-9+#.]+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ""))
    .filter((t) => t.length > 1 && !STOP.has(t));
}

export function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const A = new Set(a), B = new Set(b);
  let i = 0;
  for (const x of A) if (B.has(x)) i++;
  return i / (A.size + B.size - i);
}

const TRACKING = /^(utm_[a-z]+|fbclid|gclid|mc_cid|mc_eid|ref|ref_src|si|igshid|feature|s)$/i;

export function normalizeUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = "";
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
    for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
    u.searchParams.sort();
    let path = u.pathname.replace(/\/+$/, "");
    if (u.hostname === "github.com") path = path.toLowerCase().replace(/\.git$/, "");
    if (u.hostname === "youtu.be") return `youtube.com/watch?v=${path.slice(1)}`;
    const q = u.searchParams.toString();
    return `${u.hostname}${u.port ? ":" + u.port : ""}${path}${q ? "?" + q : ""}`;
  } catch {
    return null;
  }
}

export function domainOf(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    return new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

// Extrai URLs de texto livre (mensagens do WhatsApp, e-mails, notas).
const URL_RE = /\bhttps?:\/\/[^\s<>"'`\])}]+|\bwww\.[a-z0-9-]+(?:\.[a-z0-9-]+)+[^\s<>"'`\])}]*/gi;

export function extractUrls(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(URL_RE)) {
    let u = m[0].replace(/[.,;:!?…*_~]+$/, "");
    if (/^www\./i.test(u)) u = "https://" + u;
    try {
      const parsed = new URL(u);
      if (!/^https?:$/.test(parsed.protocol)) continue;
    } catch {
      continue;
    }
    const n = normalizeUrl(u);
    if (n && !seen.has(n)) {
      seen.add(n);
      out.push(u);
    }
  }
  return out;
}

export function truncate(s: string | null | undefined, n: number): string {
  if (!s) return "";
  return s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s;
}

export function sentences(s: string, max: number): string {
  const parts = s.replace(/\s+/g, " ").match(/[^.!?]+[.!?]+/g) || [s];
  return parts.slice(0, max).join(" ").trim();
}

// Título provisório de uma referência ainda sem título: endereço sem protocolo/www/barra final, curto.
export function titleOf(item: { title?: unknown; url?: unknown }) {
  if (item.title) return String(item.title);
  if (!item.url) return "(sem título)";
  const s = String(item.url).replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
  return s.length > 70 ? s.slice(0, 69) + "…" : s;
}

export function hostLabel(domain?: string | null) {
  return (domain || "").replace(/^(www|m)\./, "");
}

export function parseGithubRepo(raw: string | null | undefined): { owner: string; repo: string } | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.hostname.replace(/^www\./, "") !== "github.com") return null;
    const [owner, repo] = u.pathname.split("/").filter(Boolean);
    if (!owner || !repo) return null;
    if (["orgs", "topics", "features", "marketplace", "sponsors", "settings", "login", "about", "collections", "trending", "search"].includes(owner)) return null;
    return { owner, repo: repo.replace(/\.git$/, "") };
  } catch {
    return null;
  }
}

export function youtubeId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const h = u.hostname.replace(/^(www|m)\./, "");
    if (h === "youtu.be") return u.pathname.slice(1) || null;
    if (h === "youtube.com") {
      if (u.searchParams.get("v")) return u.searchParams.get("v");
      const m = u.pathname.match(/^\/(shorts|embed|live)\/([\w-]+)/);
      return m ? m[2] : null;
    }
    return null;
  } catch {
    return null;
  }
}
