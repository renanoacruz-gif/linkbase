import { sql } from "./db";
import { ApiError } from "./http";
import { UPGRADE_MSG, entitlementsOf, planLimit } from "./plans";
import { domainOf, fold, normalizeUrl } from "@/lib/text";
import { CATEGORY_BY_SLUG, CONTENT_TYPES } from "@/lib/taxonomy";

export const LIST_COLS = sql`
  i.id, i.seq, i.kind, i.url, i.domain, i.title, i.summary, i.what_it_does, i.use_cases, i.how_to_use, i.content_type,
  i.categories, i.subcategory, i.tags, i.pricing, i.open_source, i.platforms, i.install, i.requirements,
  (i.details - 'links' - 'readme' - 'import_contexts' - 'capture') as details, (i.details ? 'capture') as captured, i.meta, i.link_status, i.http_status, i.final_url,
  i.analysis_status, i.analysis_source, i.analysis_error, i.completeness, i.personal_status, i.favorite, i.priority,
  i.notes, i.decision, i.is_private, i.source, i.source_ref, i.file_id, i.added_at, i.analyzed_at, i.last_checked_at, i.version,
  i.created_at, i.updated_at, i.deleted_at`;

export const EDITABLE_CONTENT = ["title", "summary", "what_it_does", "use_cases", "how_to_use", "content_type", "categories", "subcategory", "tags", "pricing", "open_source", "platforms", "install", "requirements"] as const;
export const EDITABLE_PERSONAL = ["personal_status", "favorite", "priority", "notes", "decision", "is_private"] as const;

export type Entry = {
  url?: string | null;
  title?: string | null;
  domain?: string | null;
  note?: string | null;
  context?: string | null;
  added_at?: string | Date | null;
  type_hint?: string | null;
  tags?: string[];
  source_ref?: string | null;
  client_id?: string | null;
  kind?: "link" | "note" | "file";
  file_id?: string | null;
  is_private?: boolean;
  content_text?: string | null;
  categories?: string[];
  personal_status?: string | null;
  favorite?: boolean;
};

export type CreateResult = {
  created: { id: string; seq: number; url: string | null; title: string | null; complete: boolean }[];
  duplicates: { input: string; existingId: string; existingSeq: number }[];
  invalid: string[];
  blocked?: string[];
};

function toDate(d: Entry["added_at"]) {
  if (!d) return null;
  const x = d instanceof Date ? d : new Date(d);
  return isNaN(+x) ? null : x;
}

export async function createEntries(userId: string, entries: Entry[], opts: { source: string; batchId?: string | null }): Promise<CreateResult> {
  const result: CreateResult = { created: [], duplicates: [], invalid: [], blocked: [] };
  if (!entries.length) return result;
  const ent = await entitlementsOf(userId);
  let limit = 0;
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${"items:" + userId}))`;
    const [{ max }] = await tx`select coalesce(max(seq), 0)::int as max from items where user_id = ${userId}`;
    let seq = max as number;
    let slots = Infinity;
    if (ent.max_items != null) {
      const [{ n }] = await tx`select count(*)::int as n from items where user_id = ${userId} and deleted_at is null`;
      slots = Math.max(0, ent.max_items - (n as number));
    }
    const norms = entries.map((e) => (e.url ? normalizeUrl(e.url) : null)).filter(Boolean) as string[];
    const existing = new Map<string, { id: string; seq: number }>();
    if (norms.length) {
      for (const r of await tx`select id, seq, url_normalized from items where user_id = ${userId} and deleted_at is null and url_normalized = any(${norms})`)
        existing.set(r.url_normalized, { id: r.id, seq: r.seq });
    }
    const tkey = (t: string | null | undefined) => fold(t).replace(/[^a-z0-9]+/g, " ").trim();
    const titleKeys = entries.filter((e) => !e.url && e.title).map((e) => tkey(e.title));
    const existingTitles = new Map<string, { id: string; seq: number }>();
    if (titleKeys.length) {
      const wanted = new Set(titleKeys);
      for (const r of await tx`select id, seq, title from items where user_id = ${userId} and deleted_at is null and kind = 'link' and title is not null`)
        if (wanted.has(tkey(r.title))) existingTitles.set(tkey(r.title), { id: r.id, seq: r.seq });
    }
    if (entries.some((e) => e.client_id)) {
      const ids = entries.map((e) => e.client_id).filter(Boolean) as string[];
      for (const r of await tx`select id, seq, client_id from items where user_id = ${userId} and client_id = any(${ids})`) existing.set("client:" + r.client_id, { id: r.id, seq: r.seq });
    }
    for (const e of entries) {
      const label = e.url || e.title || e.note?.slice(0, 60) || "(vazio)";
      if (e.client_id && existing.has("client:" + e.client_id)) {
        const ex = existing.get("client:" + e.client_id)!;
        result.duplicates.push({ input: label, existingId: ex.id, existingSeq: ex.seq });
        continue;
      }
      const norm = e.url ? normalizeUrl(e.url) : null;
      if (e.url && !norm) {
        result.invalid.push(e.url);
        continue;
      }
      const ctx = [e.context, e.note].filter(Boolean).join(" — ").slice(0, 1000) || null;
      const dupe = norm ? existing.get(norm) : e.title && !e.url && e.kind !== "note" && e.kind !== "file" ? existingTitles.get(tkey(e.title)) : undefined;
      if (dupe) {
        result.duplicates.push({ input: label, existingId: dupe.id, existingSeq: dupe.seq });
        if (ctx || e.tags?.length) {
          await tx`update items set details = jsonb_set(details, '{import_contexts}',
                     coalesce(details->'import_contexts', '[]'::jsonb) || ${sql.json([{ source: opts.source, context: ctx, tags: e.tags || [], at: new Date().toISOString() }] as never)}),
                   updated_at = now() where id = ${dupe.id}`;
        }
        continue;
      }
      const kind = e.kind || (e.url ? "link" : e.file_id ? "file" : e.title || e.domain ? "link" : "note");
      const incomplete = kind === "link" && !e.url;
      const domain = e.url ? domainOf(e.url) : e.domain?.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "") || null;
      if (slots <= 0) {
        result.blocked!.push(label);
        limit = ent.max_items!;
        continue;
      }
      slots -= 1;
      seq += 1;
      const [row] = await tx`
        insert into items (user_id, seq, client_id, kind, url, url_normalized, domain, title, notes, content_type, tags, categories,
          completeness, analysis_status, link_status, source, source_ref, import_batch_id, added_at, file_id, is_private, content_text,
          personal_status, favorite, details)
        values (${userId}, ${seq}, ${e.client_id || null}, ${kind}, ${e.url || null}, ${norm}, ${domain}, ${e.title?.slice(0, 300) || null},
          ${(kind === "note" ? e.note || e.context : ctx) ?? null}, ${e.type_hint || (kind === "note" ? "nota" : null)}, ${e.tags || []}, ${e.categories || []},
          ${incomplete ? "incompleto" : "completo"}, ${incomplete ? "aguardando_identificacao" : "pendente"}, ${e.url ? "pendente" : "sem_url"},
          ${opts.source}, ${e.source_ref || null}, ${opts.batchId || null}, ${toDate(e.added_at) || new Date()}, ${e.file_id || null},
          ${!!e.is_private}, ${e.content_text || null}, ${e.personal_status || "salvo"}, ${!!e.favorite},
          ${sql.json({ ...(e.type_hint ? { declared_type: e.type_hint } : {}), ...(opts.source === "api" && e.tags?.length ? { declared_tags: e.tags } : {}) } as never)})
        returning id, seq, url, title`;
      if (norm) existing.set(norm, { id: row.id, seq: row.seq });
      if (e.title && kind === "link") existingTitles.set(tkey(e.title), { id: row.id, seq: row.seq });
      result.created.push({ id: row.id, seq: row.seq, url: row.url, title: row.title, complete: !incomplete });
    }
  });
  if (result.blocked!.length && !result.created.length && !result.duplicates.length)
    throw planLimit("itens", UPGRADE_MSG.itens(limit), limit, limit);
  return result;
}

export async function writeSearchDoc(id: string) {
  const [i] = await sql`select title, domain, url, tags, categories, subcategory, content_type, notes, decision, summary, what_it_does, use_cases,
    how_to_use, requirements, details, left(coalesce(content_text, ''), 30000) as content from items where id = ${id}`;
  if (!i) return;
  const d = i.details || {};
  const A = fold([i.title, i.domain, d.github?.fullName].filter(Boolean).join(" "));
  const B = fold([...(i.tags || []), ...(i.categories || []).map((c: string) => CATEGORY_BY_SLUG[c]?.label || c), i.subcategory, CONTENT_TYPES[i.content_type] || i.content_type, i.notes, i.decision].filter(Boolean).join(" "));
  const C = fold(
    [i.summary, i.what_it_does, i.use_cases, i.how_to_use, i.requirements, d.github?.description, d.github?.language, ...(d.github?.topics || []), d.meta_description, JSON.stringify(d.specific || {}), d.assistant?.what_it_is,
     ...(d.assistant?.limitations || []), ...(d.assistant?.sources || []).map((x: { title?: string }) => x.title), ...(d.submitted || []).map((x: { text?: string }) => x.text)]
      .filter(Boolean)
      .join(" "),
  );
  const D = fold(i.content);
  await sql`update items set search_doc =
      setweight(to_tsvector('portuguese', ${A}), 'A') || setweight(to_tsvector('simple', ${A}), 'A') ||
      setweight(to_tsvector('portuguese', ${B}), 'B') || setweight(to_tsvector('simple', ${B}), 'B') ||
      setweight(to_tsvector('portuguese', ${C}), 'C') || setweight(to_tsvector('simple', ${C}), 'C') ||
      setweight(to_tsvector('portuguese', ${D}), 'D')
    where id = ${id}`;
}

export async function snapshot(itemId: string, userId: string, reason: string) {
  await sql`insert into item_history (item_id, user_id, reason, snapshot)
    select id, user_id, ${reason}, jsonb_build_object(
      'title', title, 'summary', summary, 'what_it_does', what_it_does, 'use_cases', use_cases, 'how_to_use', how_to_use,
      'content_type', content_type, 'categories', categories, 'tags', tags, 'pricing', pricing, 'link_status', link_status,
      'final_url', final_url, 'analysis_source', analysis_source, 'analyzed_at', analyzed_at, 'content_hash', content_hash,
      'details', details - 'links' - 'readme' - 'capture')
    from items where id = ${itemId} and user_id = ${userId} and (analyzed_at is not null or summary is not null)`;
}

export async function getOwned(userId: string, id: string) {
  const [row] = await sql`select ${LIST_COLS} from items i where i.id = ${id} and i.user_id = ${userId}`;
  if (!row) throw new ApiError(404, "Referência não encontrada.");
  return row;
}

// Regra de negócio (sync offline): reenviar uma edição que o servidor já aplicou não é conflito.
// Se o estado atual já contém todos os campos do patch, a operação é considerada aplicada (idempotente).
const igual = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
function jaAplicado(cur: Record<string, unknown>, body: Record<string, unknown>) {
  const campos = Object.keys(body).filter((k) => ([...EDITABLE_CONTENT, ...EDITABLE_PERSONAL, "url"] as readonly string[]).includes(k));
  if (!campos.length && body.reviewed !== true) return false;
  if (!campos.every((k) => igual(cur[k], body[k]))) return false;
  return body.reviewed !== true || (cur.details as { needs_review?: boolean } | null)?.needs_review === false;
}

async function registrarConflito(userId: string, id: string, body: Record<string, unknown>, current: Record<string, unknown>): Promise<never> {
  // A edição do usuário fica guardada em sync_conflicts até ele resolver; reenvio do mesmo pedido não duplica o registro.
  const [dup] = await sql`select id from sync_conflicts where user_id = ${userId} and entity = 'item' and entity_id = ${id} and resolved_at is null and local = ${sql.json(body as never)}`;
  if (!dup) await sql`insert into sync_conflicts (user_id, entity, entity_id, local, remote) values (${userId}, 'item', ${id}, ${sql.json(body as never)}, ${sql.json(current as never)})`;
  throw new ApiError(409, "Este item foi alterado em outro dispositivo. O conflito foi registrado na Caixa de entrada.", { current });
}

export async function patchItem(userId: string, id: string, body: Record<string, unknown>, baseVersion?: number | null) {
  const current = await getOwned(userId, id);
  if (baseVersion != null && Number(baseVersion) !== current.version) {
    if (jaAplicado(current, body)) return current;
    return registrarConflito(userId, id, body, current);
  }
  const set: Record<string, unknown> = {};
  const edited = new Set<string>((current.details?.user_edited as string[]) || []);
  for (const k of [...EDITABLE_CONTENT, ...EDITABLE_PERSONAL]) {
    if (!(k in body)) continue;
    set[k] = body[k];
    if ((EDITABLE_CONTENT as readonly string[]).includes(k)) edited.add(k);
  }
  if ("url" in body && body.url !== current.url) {
    const url = body.url ? String(body.url) : null;
    const norm = url ? normalizeUrl(url) : null;
    if (url && !norm) throw new ApiError(400, "Endereço inválido. Use http:// ou https://.");
    Object.assign(set, { url, url_normalized: norm, domain: url ? domainOf(url) : current.domain, completeness: url ? "completo" : "incompleto", link_status: url ? "pendente" : "sem_url", analysis_status: url ? "pendente" : "aguardando_identificacao" });
  }
  if (body.completeness === "verificado" || body.completeness === "completo") set.completeness = body.completeness;
  const reviewed = body.reviewed === true;
  if (!Object.keys(set).length && !reviewed) return current;
  const extra = sql.json({ user_edited: [...edited], ...(reviewed ? { needs_review: false } : {}) } as never);
  // Com versão-base, a escrita só vale se ninguém mudou o item entre a leitura e o UPDATE.
  const guarda = baseVersion != null ? sql`and version = ${Number(baseVersion)}` : sql``;
  const [row] = Object.keys(set).length
    ? await sql`update items set ${sql(set as never)}, details = details || ${extra}, version = version + 1, updated_at = now() where id = ${id} and user_id = ${userId} ${guarda} returning id`
    : await sql`update items set details = details || ${extra}, version = version + 1, updated_at = now() where id = ${id} and user_id = ${userId} ${guarda} returning id`;
  if (!row) return registrarConflito(userId, id, body, await getOwned(userId, id));
  await writeSearchDoc(row.id);
  return getOwned(userId, id);
}
