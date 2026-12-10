// Busca contextual: entende a intenção (filtros e sinônimos), combina texto completo, similaridade de título
// e — quando configurado — similaridade semântica. Cada resultado explica por que apareceu.
import { sql } from "./db";
import { ApiError } from "./http";
import { LIST_COLS } from "./items";
import { embed, hasEmbeddings } from "./ai";
import { getSettings } from "./settings";
import { fold, tokens } from "@/lib/text";
import { CATEGORIES, CATEGORY_BY_SLUG, PRICING, CONTENT_TYPES } from "@/lib/taxonomy";

export type Filters = {
  categories?: string[];
  types?: string[];
  pricing?: string[];
  platforms?: string[];
  install?: string[];
  personal?: string[];
  linkStatus?: string[];
  completeness?: string[];
  favorite?: boolean;
  from?: string | null;
  to?: string | null;
  projectId?: string | null;
  collectionId?: string | null;
};

const SYNONYMS: [RegExp, string[]][] = [
  [/\b(gratis|gratuit[oa]s?|free|sem pagar|sem mensalidade|de graca)\b/, ["free", "gratuito", "gratis", "open source"]],
  [/\b(segundo monitor|tela extra|monitor extra|second screen)\b/, ["second screen", "monitor", "display", "tela", "tablet"]],
  [/\b(iphone|ios)\b/, ["ios", "iphone", "swift", "apple"]],
  [/\bandroid\b/, ["android", "kotlin"]],
  [/\bdocker\b/, ["docker", "compose", "self-hosted", "container"]],
  [/\bwhatsapp\b/, ["whatsapp", "mensagem", "chatbot"]],
  [/\b(design de sites?|web design|visual de sites?)\b/, ["design", "ui", "ux", "landing", "web design"]],
  [/\b(performance|desempenho|velocidade|rapido)\b/, ["performance", "otimizacao", "cache", "speed", "lighthouse"]],
  [/\b(clientes|leads|prospec)/, ["leads", "prospeccao", "crm", "vendas", "sales", "clientes"]],
  [/\b(skills?|agentes?|plugins?)\b/, ["skill", "plugin", "agent", "mcp", "claude code"]],
  [/\bapis?\b/, ["api", "endpoint", "integracao"]],
  [/\b(geracao de video|gerar video|video com ia)\b/, ["video", "geracao", "generation", "ai video"]],
  [/\b(aplicativos?|apps?) (para )?(celular|mobile)\b/, ["mobile", "ios", "android", "react native", "expo", "flutter"]],
];

export type Intent = { terms: string[]; filters: Filters; hints: string[]; projectNames: string[] };

export async function understand(userId: string, q: string): Promise<Intent> {
  const f = fold(q);
  const filters: Filters = {};
  const hints: string[] = [];
  if (/\b(gratis|gratuit[oa]s?|sem pagar|sem mensalidade|de graca|free)\b/.test(f)) { filters.pricing = ["gratuito", "open_source", "freemium"]; hints.push("Gratuito ou open source"); }
  if (/\bopen ?source|codigo aberto\b/.test(f)) { filters.pricing = ["open_source", "freemium", "gratuito"]; hints.push("Open source"); }
  if (/\b(instalar|instalaveis?) com docker|\bdocker\b/.test(f)) { filters.install = ["Docker"]; hints.push("Instala com Docker"); }
  if (/\b(skills?|plugins?|agentes?)\b/.test(f) && !/\bsem skill/.test(f)) hints.push("Skills, agentes e plugins");
  if (/\brepositorios?\b|\bgithub\b/.test(f)) { filters.types = ["github", "skill"]; hints.push("Repositórios"); }
  if (/\b(curso|aula|estudar)\b/.test(f)) hints.push("Aprendizado");
  if (/\b(no|para o|para a|do|da) computador|\bwindows\b/.test(f)) { filters.platforms = ["Windows", "Web"]; hints.push("Funciona no Windows ou na web"); }
  for (const c of CATEGORIES) if (c.slug !== "outros" && f.includes(fold(c.label))) hints.push(c.label);
  const projects = await sql`select name from projects where user_id = ${userId} and deleted_at is null`;
  const projectNames = projects.map((p) => p.name as string).filter((n) => f.includes(fold(n)));
  const extra = SYNONYMS.filter(([re]) => re.test(f)).flatMap(([, s]) => s);
  const drop = new Set(["como", "quais", "qual", "ajudam", "ajuda", "posso", "utilizar", "usar", "salvei", "tenho", "ferramenta", "ferramentas", "transformar", "melhorar", "encontrar", "integrar", "desenvolver", "substituem", "substituir"]);
  const base = tokens(q).filter((t) => !drop.has(t) && t.length > 2);
  const terms = [...new Set([...base, ...extra.flatMap((e) => tokens(e))])].slice(0, 24);
  return { terms, filters, hints, projectNames };
}

function filterSql(userId: string, f: Filters) {
  return sql`i.user_id = ${userId} and i.deleted_at is null
    ${f.categories?.length ? sql`and i.categories && ${f.categories}` : sql``}
    ${f.types?.length ? sql`and i.content_type = any(${f.types})` : sql``}
    ${f.pricing?.length ? sql`and i.pricing = any(${f.pricing})` : sql``}
    ${f.platforms?.length ? sql`and i.platforms && ${f.platforms}` : sql``}
    ${f.install?.length ? sql`and i.install && ${f.install}` : sql``}
    ${f.personal?.length ? sql`and i.personal_status = any(${f.personal})` : sql``}
    ${f.linkStatus?.length ? sql`and i.link_status = any(${f.linkStatus})` : sql``}
    ${f.completeness?.length ? sql`and i.completeness = any(${f.completeness})` : sql``}
    ${f.favorite ? sql`and i.favorite` : sql``}
    ${f.from ? sql`and i.added_at >= ${f.from}` : sql``}
    ${f.to ? sql`and i.added_at < (${f.to}::date + 1)` : sql``}
    ${f.projectId ? sql`and exists (select 1 from project_items pi where pi.item_id = i.id and pi.project_id = ${f.projectId} and pi.status <> 'rejeitada')` : sql``}
    ${f.collectionId ? sql`and exists (select 1 from collection_items ci where ci.item_id = i.id and ci.collection_id = ${f.collectionId})` : sql``}`;
}

// Ordenações da Biblioteca. Todas terminam em `seq` (único por usuário): sem empates, a ordem é total e estável entre páginas.
// Cada chave tem a mesma direção, o que permite paginar por cursor ("keyset") com comparação de tupla.
export const SORTS = ["recent", "oldest", "title", "updated", "priority"] as const;
type SortKey = { expr: ReturnType<typeof sql>; type: "timestamptz" | "int" | "boolean" | "text" };
function sortSpec(sort: string): { dir: "asc" | "desc"; keys: SortKey[] } {
  const AT: SortKey = { expr: sql`i.added_at`, type: "timestamptz" };
  const SEQ: SortKey = { expr: sql`i.seq`, type: "int" };
  switch (sort) {
    case "oldest": return { dir: "asc", keys: [AT, SEQ] };
    case "updated": return { dir: "desc", keys: [{ expr: sql`i.updated_at`, type: "timestamptz" }, SEQ] };
    case "priority": return { dir: "desc", keys: [{ expr: sql`i.priority`, type: "int" }, AT, SEQ] };
    // sem título por último (equivale a `lower(title) asc nulls last`), desempate por seq
    case "title": return { dir: "asc", keys: [{ expr: sql`(i.title is null)`, type: "boolean" }, { expr: sql`coalesce(lower(i.title), '')`, type: "text" }, SEQ] };
    default: return { dir: "desc", keys: [AT, SEQ] };
  }
}
const joinSql = (parts: ReturnType<typeof sql>[], sep: ReturnType<typeof sql>) => parts.reduce((a, b, i) => (i ? sql`${a}${sep}${b}` : b));
export const encodeCursor = (sort: string, k: string[]) => Buffer.from(JSON.stringify({ s: sort, k })).toString("base64url");
export function decodeCursor(sort: string, c: string): string[] {
  try {
    const j = JSON.parse(Buffer.from(c, "base64url").toString("utf8"));
    if (j?.s === sort && Array.isArray(j.k) && j.k.length === sortSpec(sort).keys.length && j.k.every((x: unknown) => typeof x === "string")) return j.k;
  } catch { /* cai no erro abaixo */ }
  throw new ApiError(400, "Cursor inválido para esta ordenação. Recarregue a lista.");
}

/** Uma página da lista. Com `cursor` (devolvido como next_cursor) a paginação não duplica nem omite itens quando outros entram ou saem; `offset` segue valendo. */
export async function listItems(userId: string, f: Filters, sort: string, limit: number, offset: number, cursor?: string | null) {
  const { dir, keys } = sortSpec(sort);
  const order = joinSql(keys.map((k) => sql`${k.expr} ${dir === "asc" ? sql`asc` : sql`desc`}`), sql`, `);
  const keyCols = joinSql(keys.map((k, n) => sql`${k.expr}::text as ${sql("_k" + n)}`), sql`, `);
  const after = cursor
    ? (() => {
        const vals = decodeCursor(sort, cursor);
        const lhs = joinSql(keys.map((k) => k.expr), sql`, `);
        const rhs = joinSql(keys.map((k, n) => sql`${vals[n]}::text::${sql.unsafe(k.type)}`), sql`, `);
        return sql`and (${lhs}) ${dir === "asc" ? sql`>` : sql`<`} (${rhs})`;
      })()
    : sql``;
  const where = sql`${filterSql(userId, f)} ${after}`;
  const [rows, [{ total }]] = await Promise.all([
    sql`select ${LIST_COLS}, ${keyCols} from items i where ${where} order by ${order} limit ${limit + 1} offset ${cursor ? 0 : offset}`,
    sql`select count(*)::int as total from items i where ${filterSql(userId, f)}`,
  ]);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor = hasMore && last ? encodeCursor(sort, keys.map((_, n) => String(last["_k" + n]))) : null;
  const items = page.map((r) => {
    const o: Record<string, unknown> = { ...r };
    keys.forEach((_, n) => delete o["_k" + n]);
    return o;
  });
  return { items, total: total as number, hasMore, nextCursor, nextOffset: hasMore ? (cursor ? null : offset + limit) : null };
}

// Cache de vetores por usuário para similaridade semântica (escala pessoal: milhares de itens).
const vecCache = new Map<string, { stamp: string; rows: { id: string; v: number[] }[] }>();
async function vectors(userId: string) {
  const [{ stamp }] = await sql`select coalesce(max(updated_at)::text, '') || count(*)::text as stamp from items where user_id = ${userId} and embedding is not null and deleted_at is null`;
  const c = vecCache.get(userId);
  if (c && c.stamp === stamp) return c.rows;
  const rows = (await sql`select id, embedding as v from items where user_id = ${userId} and embedding is not null and deleted_at is null`) as unknown as { id: string; v: number[] }[];
  vecCache.set(userId, { stamp, rows });
  return rows;
}
const cos = (a: number[], b: number[]) => {
  let d = 0, x = 0, y = 0;
  for (let i = 0; i < a.length && i < b.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; }
  return d / (Math.sqrt(x * y) || 1);
};

export type SearchHit = Record<string, unknown> & { id: string; score: number; reasons: string[]; snippet: string | null };

// Candidatos que a busca ranqueia por consulta; "mais resultados" (offset) percorre esta lista, não a biblioteca inteira.
export const SEARCH_CAP = 200;

export async function search(userId: string, q: string, f: Filters = {}, limit = 30, opts: { semantic?: boolean; offset?: number } = {}): Promise<{ results: SearchHit[]; intent: Intent; semantic: boolean; total: number; capped: boolean }> {
  const intent = await understand(userId, q);
  const merged: Filters = { ...intent.filters, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v != null && (!Array.isArray(v) || v.length))) };
  const terms = intent.terms.map((t) => t.replace(/[^a-z0-9]/g, "")).filter((t) => t.length > 1);
  const tsq = terms.map((t) => `${t}:*`).join(" | ");
  const qf = fold(q).trim();
  const rows = terms.length
    ? await sql`
      with q as (select to_tsquery('portuguese', ${tsq}) || to_tsquery('simple', ${tsq}) as tq)
      select ${LIST_COLS},
        ts_rank_cd(i.search_doc, q.tq, 32) as rank,
        similarity(lower(coalesce(i.title,'')), ${qf}) as tsim,
        ts_headline('portuguese', coalesce(i.summary, i.what_it_does, left(i.content_text, 4000), ''), to_tsquery('portuguese', ${tsq}),
          'MaxFragments=1, MaxWords=26, MinWords=10, StartSel=«, StopSel=»') as snippet
      from items i, q
      where ${filterSql(userId, merged)} and (i.search_doc @@ q.tq or similarity(lower(coalesce(i.title,'')), ${qf}) > 0.25
            or lower(coalesce(i.url,'')) like ${"%" + qf.replace(/[%_]/g, "") + "%"})
      order by rank desc, i.seq desc limit ${SEARCH_CAP}`
    : (await listItems(userId, merged, "recent", SEARCH_CAP, 0)).items;

  const scored = new Map<string, SearchHit>();
  for (const r of rows as unknown as Record<string, unknown>[]) {
    const reasons: string[] = [];
    const title = fold(r.title as string);
    const tags = ((r.tags as string[]) || []).map(fold);
    const cats = ((r.categories as string[]) || []).map((c) => fold(CATEGORY_BY_SLUG[c]?.label));
    const body = fold([r.summary, r.what_it_does, r.use_cases, r.how_to_use].join(" "));
    const w = (hay: string, t: string) => new RegExp(`(^|[^a-z0-9])${t}`).test(hay);
    const inTitle = terms.filter((t) => w(title, t));
    const inTags = terms.filter((t) => tags.some((x) => w(x, t)) || cats.some((c) => w(c, t)));
    const inBody = terms.filter((t) => w(body, t));
    const typeLabel = fold(CONTENT_TYPES[r.content_type as string]);
    const inType = terms.filter((t) => w(typeLabel, t));
    if (inTitle.length) reasons.push(`Título contém: ${inTitle.slice(0, 4).join(", ")}`);
    if (inTags.length) reasons.push(`Tags/categorias: ${inTags.slice(0, 4).join(", ")}`);
    if (inBody.length) reasons.push(`Resumo/finalidade cita: ${inBody.slice(0, 4).join(", ")}`);
    if (inType.length) reasons.push(`Tipo: ${CONTENT_TYPES[r.content_type as string]}`);
    if (!inTitle.length && !inTags.length && !inBody.length && !inType.length && Number(r.rank) > 0) reasons.push("Termos encontrados no conteúdo lido da página");
    if (merged.pricing?.length) reasons.push(`Preço: ${PRICING[r.pricing as string]}`);
    if (merged.install?.length) reasons.push(`Instalação: ${((r.install as string[]) || []).join(", ")}`);
    const coverage = terms.length ? new Set([...inTitle, ...inTags, ...inBody, ...inType]).size / terms.length : 0;
    const score = Number(r.rank || 0) * 2 + Number(r.tsim || 0) * 1.5 + coverage + inTitle.length * 0.3 + (r.favorite ? 0.05 : 0);
    const { rank, tsim, snippet, total, ...item } = r;
    void rank; void tsim; void total;
    scored.set(r.id as string, { ...item, id: r.id as string, score, reasons, snippet: (snippet as string) || null });
  }

  // Projetos citados na pergunta reforçam itens já ligados ao projeto
  if (intent.projectNames.length) {
    const linked = await sql`select pi.item_id, p.name from project_items pi join projects p on p.id = pi.project_id
                             where p.user_id = ${userId} and pi.status <> 'rejeitada' and p.name = any(${intent.projectNames})`;
    for (const l of linked) {
      const h = scored.get(l.item_id);
      if (h) { h.score += 0.8; h.reasons.unshift(`Ligado ao projeto ${l.name}`); }
      else {
        const [it] = await sql`select ${LIST_COLS} from items i where i.id = ${l.item_id} and i.deleted_at is null`;
        if (it) scored.set(it.id, { ...it, id: it.id, score: 0.8, reasons: [`Ligado ao projeto ${l.name}`], snippet: null });
      }
    }
  }

  // Similaridade semântica (somente com provedor de embeddings configurado e autorizado)
  let semantic = false;
  const s = await getSettings(userId);
  if (opts.semantic !== false && s.ai.enabled && s.ai.semanticSearch && q.trim().length > 3 && (await hasEmbeddings(userId))) {
    try {
      const vecs = await vectors(userId);
      if (vecs.length) {
        const e = await embed(userId, [q]);
        if (e) {
          semantic = true;
          const sims = vecs.map((r) => ({ id: r.id, s: cos(e.vectors[0], r.v) })).sort((a, b) => b.s - a.s).slice(0, 40);
          for (const { id, s: sim } of sims) {
            if (sim < 0.3) continue;
            const h = scored.get(id);
            if (h) { h.score += sim; h.reasons.push(`Significado semelhante (${Math.round(sim * 100)}%)`); }
            else {
              const [it] = await sql`select ${LIST_COLS} from items i where i.id = ${id} and ${filterSql(userId, merged)}`;
              if (it) scored.set(id, { ...it, id, score: sim * 0.9, reasons: [`Significado semelhante (${Math.round(sim * 100)}%)`], snippet: null });
            }
          }
        }
      }
    } catch {
      semantic = false;
    }
  }
  // empate de pontuação desfeito por seq: a mesma consulta sempre devolve a mesma ordem, então offset não repete nem pula itens
  const ranked = [...scored.values()].sort((a, b) => b.score - a.score || Number(b.seq) - Number(a.seq));
  const offset = Math.max(0, Math.floor(opts.offset || 0));
  return { results: ranked.slice(offset, offset + limit), intent, semantic, total: ranked.length, capped: (rows as unknown[]).length >= SEARCH_CAP };
}

export function describeItemForContext(i: Record<string, unknown>) {
  const cats = ((i.categories as string[]) || []).map((c) => CATEGORY_BY_SLUG[c]?.label || c).join(", ");
  return [
    `[#${i.seq}] ${i.title || i.url || "(sem título)"}`,
    i.url ? `URL: ${i.url}` : "URL: (pendente de identificação)",
    `Tipo: ${CONTENT_TYPES[i.content_type as string] || i.content_type || "?"} · Categorias: ${cats || "?"} · Preço: ${PRICING[i.pricing as string] || "?"}`,
    i.summary ? `Resumo: ${i.summary}` : null,
    i.what_it_does ? `O que faz: ${i.what_it_does}` : null,
    i.use_cases ? `Para que serve: ${i.use_cases}` : null,
    i.how_to_use ? `Como usar: ${i.how_to_use}` : null,
    (i.platforms as string[])?.length ? `Plataformas: ${(i.platforms as string[]).join(", ")}` : null,
    (i.install as string[])?.length ? `Instalação: ${(i.install as string[]).join(", ")}` : null,
    (i.tags as string[])?.length ? `Tags: ${(i.tags as string[]).join(", ")}` : null,
    `Status pessoal: ${i.personal_status}${i.notes ? ` · Anotações: ${String(i.notes).slice(0, 300)}` : ""}`,
  ]
    .filter(Boolean)
    .join("\n");
}
