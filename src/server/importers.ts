// Conversores de importação → entradas. Nenhum endereço é inventado: o que não tem URL vira "pendente de identificação".
import { extractUrls, fold } from "@/lib/text";
import type { Entry } from "./items";

export type Parsed = { entries: Entry[]; lines: number; skipped: string[]; format: string };

const DOMAIN_RE = /\b((?:[a-z0-9-]+\.)+(?:com|org|net|io|ai|app|dev|br|co|me|so|sh|gg|tv|xyz|tech|tools|site|page|link|cloud|design|studio|info|edu|gov|us|uk|de|fr|es|it|pt|ly|to|run|codes|build|chat)(?:\.[a-z]{2})?)(?:\/[^\s)]*)?\b/i;
const MONTHS: Record<string, number> = { jan: 0, janeiro: 0, fev: 1, fevereiro: 1, mar: 2, marco: 2, abr: 3, abril: 3, mai: 4, maio: 4, jun: 5, junho: 5, jul: 6, julho: 6, ago: 7, agosto: 7, set: 8, setembro: 8, out: 9, outubro: 9, nov: 10, novembro: 10, dez: 11, dezembro: 11 };

export function parseDate(s: string | null | undefined): Date | null {
  if (!s) return null;
  const t = fold(s).trim();
  let m = t.match(/(\d{4})-(\d{2})-(\d{2})(?:[t ](\d{2}):(\d{2}))?/);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 12), +(m[5] || 0)));
  m = t.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:,?\s+(\d{1,2}):(\d{2}))?/);
  if (m) {
    let [d, mo] = [+m[1], +m[2]];
    if (mo > 12 && d <= 12) [d, mo] = [mo, d];
    const y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
    return new Date(Date.UTC(y, mo - 1, d, +(m[4] || 12), +(m[5] || 0)));
  }
  m = t.match(/\b(\d{1,2})\s+de\s+([a-z]+)(?:\s+de\s+(\d{4}))?/);
  if (m && MONTHS[m[2]] != null) return new Date(Date.UTC(+(m[3] || new Date().getFullYear()), MONTHS[m[2]], +m[1], 12));
  if (/^\d{9,13}$/.test(t)) return new Date(+t * (t.length <= 10 ? 1000 : 1));
  return null;
}

const TYPE_WORDS: [RegExp, string][] = [
  [/\b(guias?|guides?|materia(?:l|is) explicativos?|tutoria(?:l|is)|explicac(?:ao|oes))\b/, "guia"],
  [/\b(github|repositorios?|repos?)\b/, "github"],
  [/\b(videos?|youtube)\b/, "video"],
  [/\b(cursos?|aulas?)\b/, "curso"],
  [/\b(skills?|plugins?|mcp)\b/, "skill"],
  [/\b(prompts?)\b/, "prompt"],
  [/\b(documentacao|docs)\b/, "documentacao"],
];

function typeHint(s: string) {
  const f = fold(s);
  for (const [re, t] of TYPE_WORDS) if (re.test(f)) return t;
  return null;
}

// Texto livre: mensagens, listas coladas, conversas. Cada URL vira uma entrada com o contexto da linha.
export function parseFreeText(text: string): Parsed {
  const entries: Entry[] = [];
  const lines = text.split(/\r?\n/);
  const seen = new Set<string>();
  for (const line of lines) {
    for (const url of extractUrls(line)) {
      if (seen.has(url)) continue;
      seen.add(url);
      const ctx = line.replace(/\bhttps?:\/\/\S+|\bwww\.\S+/g, "").replace(/\s+/g, " ").replace(/^[\s\-–•*:>|]+|[\s\-–•*:|]+$/g, "").trim();
      entries.push({ url, context: ctx.length > 2 ? ctx.slice(0, 500) : null });
    }
  }
  if (!entries.length && text.trim()) entries.push({ kind: "note", note: text.trim().slice(0, 20000), title: text.trim().split(/\n/)[0].slice(0, 120) });
  return { entries, lines: lines.length, skipped: [], format: "texto" };
}

// Conversa exportada do WhatsApp (Android e iOS, PT/EN).
const WA_LINE = /^‎?\[?(\d{1,2}\/\d{1,2}\/\d{2,4})[,\s]+(\d{1,2}:\d{2}(?::\d{2})?(?:\s?[AP]M)?)\]?\s*(?:-\s*)?([^:]{1,60}):\s?([\s\S]*)$/i;
export function parseWhatsApp(text: string): Parsed {
  const msgs: { date: string; time: string; author: string; body: string }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.match(WA_LINE);
    if (m) msgs.push({ date: m[1], time: m[2], author: m[3].trim(), body: m[4] });
    else if (msgs.length) msgs[msgs.length - 1].body += "\n" + raw;
  }
  const entries: Entry[] = [];
  const seen = new Set<string>();
  for (const msg of msgs) {
    const urls = extractUrls(msg.body);
    for (const url of urls) {
      if (seen.has(url)) continue;
      seen.add(url);
      const ctx = msg.body.replace(/\bhttps?:\/\/\S+|\bwww\.\S+/g, "").replace(/<anexado:[^>]+>|<attached:[^>]+>|<mídia oculta>|<media omitted>/gi, "").replace(/\s+/g, " ").trim();
      entries.push({ url, added_at: parseDate(`${msg.date} ${msg.time}`), context: ctx ? `WhatsApp (${msg.author}): ${ctx}`.slice(0, 600) : `WhatsApp (${msg.author})` });
    }
  }
  return { entries, lines: msgs.length, skipped: [], format: "whatsapp" };
}

// Favoritos exportados do navegador (formato Netscape, usado por Chrome, Edge, Firefox e Safari).
const decodeEnt = (t: string) => t.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
const IGNORED_FOLDERS = /^(barra de favoritos|bookmarks bar|favorites bar|outros favoritos|other bookmarks|favoritos|bookmarks|bookmarks menu|menu de favoritos)$/i;
export function parseBookmarks(html: string): Parsed {
  const entries: Entry[] = [];
  const skipped: string[] = [];
  const stack: (string | null)[] = [];
  let pending: string | null = null;
  const re = /<(\/?)(dl|h3|a)\b([^>]*)>([^<]*)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const [, close, tag, attrs, text] = m;
    const t = tag.toLowerCase();
    if (t === "dl") {
      if (close) stack.pop();
      else { stack.push(pending); pending = null; }
    } else if (t === "h3" && !close) pending = decodeEnt(text);
    else if (t === "a" && !close) {
      const href = decodeEnt((attrs.match(/href\s*=\s*"([^"]*)"/i) || attrs.match(/href\s*=\s*'([^']*)'/i) || [])[1] || "");
      if (!/^https?:/i.test(href)) { if (href) skipped.push(href.slice(0, 80)); continue; }
      const add = (attrs.match(/add_date\s*=\s*"(\d+)"/i) || [])[1];
      const folders = stack.filter((f): f is string => !!f && !IGNORED_FOLDERS.test(f));
      entries.push({ url: href, title: decodeEnt(text) || null, added_at: add ? new Date(+add * 1000) : null, tags: [...new Set(folders.map((f) => fold(f).slice(0, 30)))].slice(0, 4), context: folders.length ? `Pasta: ${folders.join(" / ")}` : null });
    }
  }
  return { entries, lines: entries.length + skipped.length, skipped, format: "favoritos" };
}

function splitCsv(text: string): string[][] {
  const first = text.split(/\r?\n/)[0] || "";
  const delim = [";", "\t", ","].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

const FIELD_ALIASES: Record<string, string[]> = {
  title: ["title", "titulo", "nome", "name", "assunto"],
  url: ["url", "link", "endereco", "href", "uri", "address"],
  date: ["date", "data", "added", "added_at", "created", "created_at", "data de inclusao", "inclusao", "salvo em"],
  type: ["type", "tipo", "categoria do registro", "kind"],
  domain: ["domain", "dominio", "site", "origem", "fonte", "source"],
  notes: ["notes", "nota", "notas", "anotacoes", "descricao", "description", "observacao", "comentario"],
  tags: ["tags", "categoria", "category", "categorias", "labels", "pasta", "folder"],
};

function mapRecord(rec: Record<string, unknown>): Entry | null {
  const get = (field: string) => {
    for (const [k, v] of Object.entries(rec)) if (FIELD_ALIASES[field].includes(fold(k).trim())) return v == null ? null : String(v).trim();
    return null;
  };
  let url = get("url");
  const title = get("title");
  const domain = get("domain");
  if (url && !/^https?:\/\//i.test(url)) {
    if (/^www\.|^[a-z0-9-]+(\.[a-z0-9-]+)+\//i.test(url)) url = "https://" + url;
    else url = null;
  }
  if (!url && !title && !domain) return null;
  const tags = (get("tags") || "").split(/[,;|]/).map((t) => fold(t).trim()).filter(Boolean).slice(0, 8);
  const t = get("type");
  return { url, title, domain: url ? null : domain, added_at: parseDate(get("date")), type_hint: t ? typeHint(t) : null, note: get("notes"), tags };
}

export function parseCsv(text: string): Parsed {
  const rows = splitCsv(text.replace(/^﻿/, ""));
  if (!rows.length) return { entries: [], lines: 0, skipped: [], format: "csv" };
  const header = rows[0].map((h) => h.trim());
  const hasHeader = header.some((h) => Object.values(FIELD_ALIASES).flat().includes(fold(h)));
  const entries: Entry[] = [];
  const skipped: string[] = [];
  for (const r of hasHeader ? rows.slice(1) : rows) {
    const rec = hasHeader ? Object.fromEntries(header.map((h, i) => [h, r[i]])) : { url: r.find((c) => /https?:\/\//.test(c)), title: r.find((c) => c && !/https?:\/\//.test(c)) };
    const e = mapRecord(rec);
    if (e) entries.push(e);
    else skipped.push(r.join(" | ").slice(0, 120));
  }
  return { entries, lines: rows.length - (hasHeader ? 1 : 0), skipped, format: "csv" };
}

export function parseJsonImport(text: string): Parsed {
  const data = JSON.parse(text);
  const arr: unknown[] = Array.isArray(data) ? data : data.items || data.links || data.bookmarks || data.data || data.references || data.referencias || [];
  const entries: Entry[] = [];
  const skipped: string[] = [];
  for (const x of arr) {
    if (typeof x === "string") {
      const urls = extractUrls(x);
      if (urls.length) urls.forEach((url) => entries.push({ url }));
      else entries.push(...parseBaseLines(x).entries);
      continue;
    }
    const e = x && typeof x === "object" ? mapRecord(x as Record<string, unknown>) : null;
    if (e) entries.push(e);
    else skipped.push(JSON.stringify(x).slice(0, 120));
  }
  return { entries, lines: arr.length, skipped, format: "json" };
}

export function parseMarkdown(text: string): Parsed {
  const entries: Entry[] = [];
  const seen = new Set<string>();
  let heading: string | null = null;
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const h = line.match(/^#{1,6}\s+(.+)/);
    if (h) { heading = h[1].trim(); continue; }
    for (const m of line.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)) {
      if (seen.has(m[2])) continue;
      seen.add(m[2]);
      entries.push({ url: m[2], title: m[1].trim(), context: heading ? `Seção: ${heading}` : null, tags: heading ? [fold(heading).slice(0, 30)] : [] });
    }
    for (const url of extractUrls(line.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, ""))) {
      if (seen.has(url)) continue;
      seen.add(url);
      entries.push({ url, context: heading ? `Seção: ${heading}` : null });
    }
  }
  return { entries, lines: lines.length, skipped: [], format: "markdown" };
}

// Base inicial / listas estruturadas: uma referência por linha, com ou sem URL.
// Lista em cartões: título numa linha, "Guia" ou domínio na seguinte; datas ("19 de novembro") como cabeçalhos.
const BARE_DOMAIN = /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i;
const GUIDE_LINE = /^guias?$/i;
const DAY_HEADER = /^\d{1,2} de [a-zç]+(?: de \d{4})?$/i;

function parseCardList(lines: string[]): Parsed | null {
  const isMark = (l?: string) => !!l && (GUIDE_LINE.test(l) || BARE_DOMAIN.test(l));
  const marks = lines.filter((l) => isMark(l)).length;
  if (marks < 5 || marks < lines.length * 0.25) return null;
  // ano do período declarado ("... de nov de 2026"); datas futuras recuam um ano
  const years = [...fold(lines.join(" ")).matchAll(/\bde (20\d{2})\b/g)].map((m) => +m[1]);
  const year = years.length ? Math.max(...years) : new Date().getFullYear();
  const entries: Entry[] = [];
  const skipped: string[] = [];
  let day: Date | null = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (DAY_HEADER.test(l)) {
      day = parseDate(/\d{4}/.test(l) ? l : `${l} de ${year}`);
      if (day && day.getTime() > Date.now() + 86_400_000) day.setUTCFullYear(day.getUTCFullYear() - 1);
      continue;
    }
    const next = lines[i + 1];
    if (!isMark(l) && isMark(next) && !DAY_HEADER.test(next)) {
      const guide = GUIDE_LINE.test(next);
      entries.push({
        title: l.slice(0, 300),
        domain: guide ? null : next.toLowerCase(),
        added_at: day,
        type_hint: guide ? "guia" : typeHint(l) || (/^github\.com$/i.test(next) ? "github" : null),
        is_private: guide,
        context: guide ? "Guia preparado por você; o endereço não veio na lista." : null,
      });
      i++;
      continue;
    }
    if (/^\d+\s+links?$/i.test(l) || /^\d+$/.test(l)) continue; // contadores do resumo e dos dias
    skipped.push(l.slice(0, 120));
  }
  return { entries, lines: lines.length, skipped, format: "lista" };
}

export function parseBaseLines(text: string): Parsed {
  const entries: Entry[] = [];
  const skipped: string[] = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const cards = parseCardList(lines);
  if (cards) return cards;
  let section: string | null = null;
  for (const raw of lines) {
    if (/^#{1,6}\s/.test(raw) || (/^[A-ZÀ-Ú0-9 ()\-–:]{6,}$/.test(raw) && !DOMAIN_RE.test(raw))) {
      section = raw.replace(/^#+\s*/, "").replace(/\(\d+\)/, "").trim();
      continue;
    }
    if (/^(\|?\s*-{3,}|total|tabela)/i.test(raw)) continue;
    const line = raw.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").replace(/^\|\s*|\s*\|$/g, "");
    const cells = line.includes("|") ? line.split("|").map((c) => c.trim()) : null;
    if (cells && cells.every((c) => !c || /^(t[ií]tulo|nome|name|title|data|date|dom[ií]nio|domain|url|link|endere[cç]o|tipo|type|origem|fonte|tags?|categoria|n[ºo°]?|#|id)$/i.test(c))) continue;
    const urls = extractUrls(line);
    const md = line.match(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/);
    const date = parseDate(line);
    const hint = typeHint(section || "") || typeHint(line);
    let title = md ? md[1] : null;
    if (!title) {
      const base = cells ? cells.find((c) => c && !/^https?:/.test(c) && !DOMAIN_RE.test(c) && !parseDate(c)) || "" : line;
      title = base
        .replace(/https?:\/\/\S+/g, "")
        .replace(/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2} de [a-zç]+( de \d{4})?/gi, "")
        .replace(DOMAIN_RE, "")
        .replace(/\s+[—–-]\s+(guias?|guides?|refer[eê]ncias? externas?|externa|github|v[ií]deo|curso|skill|prompt|documenta[cç][aã]o)\s*$/i, "")
        .replace(/(\s*[—–|]\s*)+$/g, "")
        .replace(/^(\s*[—–|]\s*)+/g, "")
        .replace(/\s+[—–]\s+[—–]\s+/g, " — ")
        .replace(/\(\s*\)|\s{2,}/g, " ")
        .trim();
    }
    if (urls.length) {
      entries.push({ url: md ? md[2] : urls[0], title: title || null, added_at: date, type_hint: hint, context: section ? `Seção: ${section}` : null });
    } else {
      const dm = line.match(DOMAIN_RE);
      if (!title && !dm) { skipped.push(raw.slice(0, 120)); continue; }
      entries.push({ title: title || dm?.[1] || null, domain: dm ? dm[1].toLowerCase() : null, added_at: date, type_hint: hint, context: section ? `Seção: ${section}` : null });
    }
  }
  return { entries, lines: lines.length, skipped, format: "lista" };
}

export function detectAndParse(name: string, text: string, hint?: string | null): Parsed {
  const n = name.toLowerCase();
  if (hint === "whatsapp" || (/\.txt$/.test(n) && WA_LINE.test(text.split(/\r?\n/).find((l) => l.trim()) || ""))) return parseWhatsApp(text);
  if (hint === "favoritos" || /<!DOCTYPE NETSCAPE-Bookmark/i.test(text) || (/\.html?$/.test(n) && /<dt>\s*<a/i.test(text))) return parseBookmarks(text);
  if (hint === "csv" || /\.(csv|tsv)$/.test(n)) return parseCsv(text);
  if (hint === "json" || /\.json$/.test(n)) return parseJsonImport(text);
  if (hint === "markdown" || /\.(md|markdown)$/.test(n)) return parseMarkdown(text);
  if (hint === "lista" || hint === "base_inicial") return parseBaseLines(text);
  const free = parseFreeText(text);
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length > 3 && free.entries.length < lines.length * 0.6) return parseBaseLines(text);
  return free;
}
