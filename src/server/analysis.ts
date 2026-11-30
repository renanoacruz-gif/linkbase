// Análises e imagens enviadas por um assistente externo (token com a permissão "analise").
// Regras: nunca altera URL, notas, decisão ou campos editados à mão; nunca apaga nada; só dados do dono do token.
import { createHash } from "node:crypto";
import { sql } from "./db";
import { ApiError, v } from "./http";
import { createEntries, getOwned, snapshot, writeSearchDoc } from "./items";
import { assertStorage, entitlementsOf } from "./plans";
import { fold, normalizeUrl } from "@/lib/text";
import { CATEGORY_BY_SLUG, CONTENT_TYPES } from "@/lib/taxonomy";

type Rec = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const LIMITS = {
  title: 300, text: 4000, limitation: 500, limitations: 20, sources: 20, sourceNote: 500, tags: 20, tag: 40, categories: 3,
  submittedText: 20000, submittedEntries: 20, images: 12, imageBytes: 3_000_000, caption: 300, imageJsonBody: 4_400_000, maxPixels: 50_000_000, maxSide: 10_000,
} as const;

// Campo da API → coluna de items. what_it_is, limitations e sources ficam em details.assistant.
const COLUMN: Record<string, string> = {
  title: "title", summary: "summary", what_it_does: "what_it_does", how_to_apply: "how_to_use", where_applies: "use_cases",
  requirements: "requirements", content_type: "content_type", categories: "categories",
};
// Seções exigidas para a análise poder ser "completa".
export const REQUIRED = ["title", "summary", "what_it_is", "what_it_does", "how_to_apply", "where_applies", "sources"] as const;
const IMAGE_KINDS = ["print", "imagem_da_pagina", "diagrama", "outro"] as const;

export type SourceRef = { url: string; title?: string; note?: string };
export type AnalysisInput = {
  title?: string; summary?: string; what_it_is?: string; what_it_does?: string; how_to_apply?: string; where_applies?: string; requirements?: string;
  limitations?: string[]; sources?: SourceRef[]; tags?: string[]; categories?: string[]; content_type?: string;
  status?: "completa" | "parcial"; images_expected?: number;
};
export type Submitted = { text: string | null; tags: string[] };

const httpUrl = (x: unknown, field: string) => {
  if (typeof x !== "string" || !x.trim()) throw new ApiError(400, `${field}: endereço obrigatório.`);
  const s = x.trim();
  if (s.length > 2000 || !/^https?:\/\//i.test(s) || !normalizeUrl(s)) throw new ApiError(400, `${field}: use um endereço http(s) válido de até 2000 caracteres.`);
  return s;
};
const tagList = (x: unknown, field: string) => {
  if (x === undefined || x === null) return [];
  if (!Array.isArray(x) || x.some((t) => typeof t !== "string")) throw new ApiError(400, `${field}: lista de textos esperada.`);
  if (x.length > LIMITS.tags) throw new ApiError(400, `${field}: máximo de ${LIMITS.tags} itens.`);
  return [...new Set((x as string[]).map((t) => fold(t).trim()).filter(Boolean).map((t) => t.slice(0, LIMITS.tag)))];
};

export function parseAnalysis(raw: unknown): AnalysisInput {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw new ApiError(400, "analysis: objeto esperado.");
  const a = raw as Rec;
  const out: AnalysisInput = {};
  const t = v.str(a.title, LIMITS.title, "analysis.title");
  if (t?.trim()) out.title = t.trim();
  for (const k of ["summary", "what_it_is", "what_it_does", "how_to_apply", "where_applies", "requirements"] as const) {
    const s = v.str(a[k], LIMITS.text, `analysis.${k}`);
    if (s?.trim()) out[k] = s.trim();
  }
  if (a.limitations !== undefined && a.limitations !== null) {
    if (!Array.isArray(a.limitations) || a.limitations.some((x: unknown) => typeof x !== "string")) throw new ApiError(400, "analysis.limitations: lista de textos esperada.");
    if (a.limitations.length > LIMITS.limitations) throw new ApiError(400, `analysis.limitations: máximo de ${LIMITS.limitations} itens.`);
    out.limitations = a.limitations.map((x: string) => {
      if (x.length > LIMITS.limitation) throw new ApiError(400, `analysis.limitations: cada item aceita até ${LIMITS.limitation} caracteres.`);
      return x.trim();
    }).filter(Boolean);
  }
  if (a.sources !== undefined && a.sources !== null) {
    if (!Array.isArray(a.sources)) throw new ApiError(400, "analysis.sources: lista esperada.");
    if (a.sources.length > LIMITS.sources) throw new ApiError(400, `analysis.sources: máximo de ${LIMITS.sources} fontes.`);
    const seen = new Set<string>();
    out.sources = [];
    for (const s of a.sources as unknown[]) {
      const o = (typeof s === "string" ? { url: s } : s) as Rec;
      if (!o || typeof o !== "object") throw new ApiError(400, "analysis.sources: cada fonte é um endereço ou {url, title, note}.");
      const url = httpUrl(o.url, "analysis.sources[].url");
      if (seen.has(url)) continue;
      seen.add(url);
      out.sources.push({ url, ...(v.str(o.title, 200, "sources[].title") ? { title: v.str(o.title, 200)!.trim() } : {}), ...(v.str(o.note, LIMITS.sourceNote, "sources[].note") ? { note: v.str(o.note, LIMITS.sourceNote)!.trim() } : {}) });
    }
  }
  if (a.tags !== undefined) out.tags = tagList(a.tags, "analysis.tags");
  if (a.categories !== undefined && a.categories !== null) {
    if (!Array.isArray(a.categories) || a.categories.length > LIMITS.categories || a.categories.some((c: unknown) => typeof c !== "string" || !CATEGORY_BY_SLUG[c])) throw new ApiError(400, `analysis.categories: até ${LIMITS.categories} identificadores válidos de categoria.`);
    out.categories = [...new Set(a.categories as string[])];
  }
  const ct = v.oneOf<string>(a.content_type, CONTENT_TYPES, "analysis.content_type");
  if (ct) out.content_type = ct;
  const st = v.oneOf<"completa" | "parcial">(a.status, ["completa", "parcial"], "analysis.status");
  if (st) out.status = st;
  if (a.images_expected !== undefined && a.images_expected !== null) {
    if (!Number.isInteger(a.images_expected) || a.images_expected < 0 || a.images_expected > LIMITS.images) throw new ApiError(400, `analysis.images_expected: inteiro de 0 a ${LIMITS.images}.`);
    out.images_expected = a.images_expected;
  }
  return out;
}

export function parseSubmitted(raw: unknown): Submitted | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) throw new ApiError(400, "submitted: objeto esperado.");
  const s = raw as Rec;
  const text = v.str(s.text, LIMITS.submittedText, "submitted.text")?.trim() || null;
  const tags = tagList(s.tags, "submitted.tags");
  return text || tags.length ? { text, tags } : null;
}

// ---------- Estado da análise ----------

const REASON: Record<string, string> = {
  title: "Falta o título.", summary: "Falta o resumo.", what_it_is: "Falta “o que é”.", what_it_does: "Falta “o que faz”.",
  how_to_apply: "Falta “como aplicar”.", where_applies: "Falta “onde se aplica”.", sources: "Falta ao menos uma fonte consultada.",
};

export function evaluate(item: Rec, asst: Rec, imageCount: number) {
  const present: Record<string, boolean> = {
    title: !!item.title?.trim(), summary: !!item.summary?.trim(), what_it_is: !!asst.what_it_is?.trim(), what_it_does: !!item.what_it_does?.trim(),
    how_to_apply: !!item.how_to_use?.trim(), where_applies: !!item.use_cases?.trim(), sources: Array.isArray(asst.sources) && asst.sources.length > 0,
  };
  const missing: string[] = REQUIRED.filter((k) => !present[k]);
  const reasons = missing.map((k) => REASON[k]);
  const expected = Number(asst.images_expected || 0);
  if (imageCount < expected) {
    missing.push("images");
    reasons.push(`Imagens: ${imageCount} de ${expected} enviadas.`);
  }
  const declared = (asst.declared_status as string | null) || null;
  if (declared === "parcial") reasons.unshift("Marcada como parcial pelo assistente.");
  const status = declared === "parcial" || missing.length ? "parcial" : "completa";
  return { status, declared_status: declared, missing, reasons, downgraded: declared === "completa" && status === "parcial", images: { expected, received: imageCount } };
}

const statusColumn = (s: string) => (s === "completa" ? "concluido" : "parcial");

async function getActive(userId: string, id: string) {
  const it = await getOwned(userId, id); // 404 se for de outra conta
  if (it.deleted_at) throw new ApiError(409, "Este registro está na Lixeira. Restaure-o antes de enviar análise ou imagens.");
  return it;
}
const imageCount = async (itemId: string) => (await sql`select count(*)::int as n from item_images where item_id = ${itemId}`)[0].n as number;

// Recalcula o estado depois de mudar imagens ou análise; nunca promove sozinho uma análise declarada parcial.
async function refreshState(userId: string, itemId: string) {
  const it = await getOwned(userId, itemId);
  const asst = (it.details?.assistant || null) as Rec | null;
  if (!asst) return null;
  const st = evaluate(it, asst, await imageCount(itemId));
  const next = { ...asst, status: st.status, missing: st.missing, reasons: st.reasons };
  if (JSON.stringify([asst.status, asst.missing, asst.reasons]) !== JSON.stringify([next.status, next.missing, next.reasons]) || it.analysis_status !== statusColumn(st.status)) {
    await sql`update items set details = details || ${sql.json({ assistant: next } as never)}, analysis_status = ${statusColumn(st.status)}, analysis_source = 'assistente',
              version = version + 1, updated_at = now() where id = ${itemId} and user_id = ${userId}`;
  }
  return st;
}

// ---------- Gravar análise ----------

function recordSubmitted(details: Rec, s: Submitted | null) {
  const list: Rec[] = Array.isArray(details.submitted) ? details.submitted : [];
  if (!s) return { list, added: false };
  const same = list.some((e) => (e.text || null) === s.text && JSON.stringify(e.tags || []) === JSON.stringify(s.tags));
  if (same) return { list, added: false };
  return { list: [...list, { at: new Date().toISOString(), via: "assistente", text: s.text, tags: s.tags }].slice(-LIMITS.submittedEntries), added: true };
}

export async function applyAnalysis(userId: string, id: string, a: AnalysisInput, submitted: Submitted | null, expectUrl?: string | null) {
  const item = await getActive(userId, id);
  if (expectUrl && expectUrl !== item.url) throw new ApiError(409, "O endereço informado não é o do registro. A URL de um registro não pode ser alterada.", { stored_url: item.url });
  const details = (item.details || {}) as Rec;
  const edited = new Set<string>(details.user_edited || []);
  const prev = (details.assistant || {}) as Rec;
  const written = new Set<string>(prev.fields || []);

  const set: Rec = {};
  const applied: string[] = [], unchanged: string[] = [], skipped: { field: string; reason: string }[] = [];
  for (const [field, col] of Object.entries(COLUMN)) {
    const val = (a as Rec)[field];
    if (val === undefined) continue;
    if (edited.has(col)) { skipped.push({ field, reason: "editado_manualmente" }); continue; }
    written.add(col);
    if (JSON.stringify(item[col]) === JSON.stringify(val)) unchanged.push(field);
    else { set[col] = val; applied.push(field); }
  }
  // Tags: só acrescenta (as suas e as sugeridas), nunca remove.
  const newTags = [...(a.tags || []), ...(submitted?.tags || [])];
  const mergedTags = [...new Set([...(item.tags as string[] || []), ...newTags])];
  if (mergedTags.length !== (item.tags as string[] || []).length) { set.tags = mergedTags; applied.push("tags"); }
  else if (a.tags?.length) unchanged.push("tags");

  const asst: Rec = { ...prev, source: "assistente" };
  for (const k of ["what_it_is", "limitations", "sources"] as const) {
    if (a[k] === undefined) continue;
    if (JSON.stringify(prev[k]) === JSON.stringify(a[k])) unchanged.push(k); else applied.push(k);
    asst[k] = a[k];
  }
  if (a.status) asst.declared_status = a.status;
  if (a.images_expected !== undefined) asst.images_expected = a.images_expected;
  asst.fields = [...written];
  const imgs = await imageCount(id);
  const projected = { ...item, ...set };
  const st = evaluate(projected, asst, imgs);
  Object.assign(asst, { status: st.status, missing: st.missing, reasons: st.reasons });

  const core = (o: Rec) => JSON.stringify([o.what_it_is, o.limitations, o.sources, o.declared_status, o.images_expected, o.fields, o.status, o.missing, o.reasons]);
  const sub = recordSubmitted(details, submitted);
  // Nada aplicado e sem estado prévio do assistente (ex.: todos os campos pulados por edição manual):
  // não cria estado de análise nem altera indicadores.
  const contributed = applied.length > 0 || sub.added
    || (["what_it_is", "limitations", "sources", "status", "images_expected"] as const).some(k => (a as Rec)[k] !== undefined);
  if (!details.assistant && !contributed) {
    return {
      item: { id, seq: item.seq as number, url: item.url as string | null },
      state: null,
      applied_fields: applied, unchanged_fields: unchanged, skipped_fields: skipped,
      changed: false,
    };
  }
  const changed =Object.keys(set).length > 0 || core(asst) !== core(prev) || sub.added || item.analysis_status !== statusColumn(st.status) || item.analysis_source !== "assistente";

  if (changed) {
    if (Object.keys(set).length) await snapshot(id, userId, "assistente");
    asst.updated_at = new Date().toISOString();
    asst.revisions = Number(prev.revisions || 0) + 1;
    asst.first_at = prev.first_at || asst.updated_at;
    const cols: Rec = { ...set, analysis_status: statusColumn(st.status), analysis_source: "assistente", analysis_error: null, analyzed_at: new Date() };
    const patch: Rec = { assistant: asst };
    if (sub.added || Array.isArray(details.submitted)) patch.submitted = sub.list;
    await sql`update items set ${sql(cols as never)}, details = details || ${sql.json(patch as never)}, version = version + 1, updated_at = now() where id = ${id} and user_id = ${userId}`;
    await writeSearchDoc(id);
  }
  return {
    item: { id, seq: item.seq as number, url: item.url as string | null },
    state: { status: st.status, declared_status: st.declared_status, downgraded: st.downgraded, missing: st.missing, reasons: st.reasons, images: st.images },
    applied_fields: applied, unchanged_fields: unchanged, skipped_fields: skipped,
    ...(set.title !== undefined && item.title ? { previous: { title: item.title as string } } : {}),
    changed,
  };
}

// ---------- Criar (ou devolver o duplicado) ----------

export async function createWithAnalysis(userId: string, b: Rec) {
  const url = httpUrl(b.url, "url");
  const a = parseAnalysis(b.analysis);
  const submitted = parseSubmitted(b.submitted);
  const onDup = v.oneOf<"return" | "enrich">(b.on_duplicate, ["return", "enrich"], "on_duplicate") || "return";
  const res = await createEntries(userId, [{ url, title: a.title || null }], { source: "assistente" });
  const dup = res.duplicates[0];
  const created = res.created[0];
  const id = created?.id || dup?.existingId;
  if (!id) throw new ApiError(400, "Não foi possível salvar este endereço.", { invalid: res.invalid });
  if (dup && onDup === "return") {
    const it = await getActive(userId, id);
    // Texto e tags enviados junto com o link são guardados à parte; a análise e os campos existentes não mudam.
    const sub = recordSubmitted((it.details || {}) as Rec, submitted);
    const tags = [...new Set([...(it.tags as string[] || []), ...(submitted?.tags || [])])];
    if (sub.added || tags.length !== (it.tags as string[] || []).length) {
      await sql`update items set tags = ${tags}, details = details || ${sql.json({ submitted: sub.list } as never)}, version = version + 1, updated_at = now() where id = ${id} and user_id = ${userId}`;
      await writeSearchDoc(id);
    }
    return { status: 200, body: { created: false, duplicate: true, item: { id, seq: it.seq, url: it.url }, applied: false, submitted_recorded: sub.added, state: describe(it, await imageCount(id)) } };
  }
  const r = await applyAnalysis(userId, id, a, submitted);
  return { status: created ? 201 : 200, body: { created: !!created, duplicate: !!dup, applied: true, ...r } };
}

function describe(it: Rec, imgs: number) {
  const asst = it.details?.assistant as Rec | undefined;
  if (!asst) return { status: "sem_analise_do_assistente", analysis_status: it.analysis_status, images: { expected: 0, received: imgs } };
  return { ...evaluate(it, asst, imgs), recorded_status: asst.status };
}

// ---------- Ler de volta ----------

export async function readAnalysis(userId: string, id: string) {
  const it = await getActive(userId, id);
  const d = (it.details || {}) as Rec;
  const asst = (d.assistant || {}) as Rec;
  const images = await listImages(userId, id);
  const st = d.assistant ? evaluate(it, asst, images.length) : null;
  return {
    item: { id, seq: it.seq, url: it.url, domain: it.domain, link_status: it.link_status, analysis_status: it.analysis_status, analysis_source: it.analysis_source, version: it.version, updated_at: it.updated_at, source: it.source },
    analysis: {
      title: it.title, summary: it.summary, what_it_is: asst.what_it_is ?? null, what_it_does: it.what_it_does, how_to_apply: it.how_to_use, where_applies: it.use_cases,
      requirements: it.requirements, limitations: asst.limitations ?? [], sources: asst.sources ?? [], tags: it.tags, categories: it.categories, content_type: it.content_type,
    },
    state: st ? { ...st, updated_at: asst.updated_at ?? null, revisions: asst.revisions ?? 0, fields_written_by_assistant: asst.fields ?? [] } : null,
    protected_fields: [...new Set<string>(d.user_edited || [])],
    submitted: Array.isArray(d.submitted) ? d.submitted : [],
    images,
  };
}

// ---------- Imagens ----------

export function sniffImage(buf: Buffer): { mime: "image/png" | "image/jpeg"; ext: "png" | "jpg"; width: number; height: number } {
  const bad = (m: string) => new ApiError(400, m);
  let mime: "image/png" | "image/jpeg", ext: "png" | "jpg", width = 0, height = 0;
  if (buf.length > 33 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && buf.subarray(12, 16).toString("latin1") === "IHDR") {
    mime = "image/png"; ext = "png";
    width = buf.readUInt32BE(16); height = buf.readUInt32BE(20);
    if (buf.subarray(-64).indexOf("IEND") < 0) throw bad("PNG truncado: falta o final do arquivo.");
  } else if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    mime = "image/jpeg"; ext = "jpg";
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { height = buf.readUInt16BE(i + 5); width = buf.readUInt16BE(i + 7); break; }
      i += 2 + len;
    }
    if (!width || !height) throw bad("JPEG inválido: não foi possível ler as dimensões.");
    if (buf.subarray(-64).lastIndexOf(Buffer.from([0xff, 0xd9])) < 0) throw bad("JPEG truncado: falta o final do arquivo.");
  } else throw bad("Formato não aceito. Envie PNG ou JPEG (o conteúdo do arquivo é verificado, não só o nome ou o tipo declarado).");
  if (width < 1 || height < 1 || width > LIMITS.maxSide || height > LIMITS.maxSide || width * height > LIMITS.maxPixels) throw bad(`Dimensões fora do limite (máximo ${LIMITS.maxSide}px por lado e ${LIMITS.maxPixels / 1_000_000} megapixels).`);
  return { mime, ext, width, height };
}

const imageView = (r: Rec, itemId: string) => ({
  id: r.id, item_id: itemId, caption: r.caption, position: r.position, kind: r.kind, origin: r.origin, source_url: r.source_url,
  mime: r.mime ?? undefined, bytes: r.size ?? undefined, width: r.width, height: r.height, sha256: r.sha256, created_at: r.created_at,
  url: `/api/items/${itemId}/images/${r.id}`, view_url: `/api/files/${r.file_id}?inline=1`,
});

export async function listImages(userId: string, itemId: string) {
  const rows = await sql`select ii.*, f.mime, f.size from item_images ii join files f on f.id = ii.file_id
                         where ii.item_id = ${itemId} and ii.user_id = ${userId} order by ii.position, ii.created_at, ii.id`;
  return rows.map((r) => imageView(r, itemId));
}

export type ImageMeta = { caption?: string | null; position?: number | null; kind?: string | null; source_url?: string | null; filename?: string | null };
export function parseImageMeta(b: Rec): ImageMeta {
  const out: ImageMeta = {};
  if (b.caption !== undefined && b.caption !== null && b.caption !== "") out.caption = v.str(b.caption, LIMITS.caption, "caption")!.trim() || null;
  if (b.position !== undefined && b.position !== null && b.position !== "") {
    const p = Number(b.position);
    if (!Number.isInteger(p) || p < 0 || p > 1000) throw new ApiError(400, "position: inteiro de 0 a 1000.");
    out.position = p;
  }
  if (b.kind !== undefined && b.kind !== null && b.kind !== "") out.kind = v.oneOf<string>(b.kind, IMAGE_KINDS, "kind");
  if (b.source_url !== undefined && b.source_url !== null && b.source_url !== "") out.source_url = httpUrl(b.source_url, "source_url");
  if (typeof b.filename === "string") out.filename = b.filename.replace(/[^\w.\- ]+/g, "_").slice(0, 80);
  return out;
}

export async function addImage(userId: string, itemId: string, buf: Buffer, meta: ImageMeta) {
  const item = await getActive(userId, itemId);
  if (!buf.length) throw new ApiError(400, "Arquivo vazio.");
  if (buf.length > LIMITS.imageBytes) throw new ApiError(413, `Imagem acima de ${LIMITS.imageBytes / 1_000_000} MB. Reduza a resolução ou use JPEG.`);
  const info = sniffImage(buf);
  const sha = createHash("sha256").update(buf).digest("hex");
  const ent = await entitlementsOf(userId);
  const out = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${"img:" + itemId}))`;
    const [dup] = await tx`select id from item_images where item_id = ${itemId} and sha256 = ${sha}`;
    if (dup) {
      const upd: Rec = {};
      if (meta.caption !== undefined) upd.caption = meta.caption;
      if (meta.position !== undefined) upd.position = meta.position;
      if (meta.kind) upd.kind = meta.kind;
      if (meta.source_url !== undefined) upd.source_url = meta.source_url;
      if (Object.keys(upd).length) await tx`update item_images set ${tx(upd as never)}, updated_at = now() where id = ${dup.id}`;
      return { id: dup.id as string, duplicate: true };
    }
    const [{ n, mx }] = await tx`select count(*)::int as n, coalesce(max(position), -1)::int as mx from item_images where item_id = ${itemId}`;
    if (n >= LIMITS.images) throw new ApiError(409, `Limite de ${LIMITS.images} imagens por registro.`);
    const name = `${meta.filename || `imagem-${item.seq}-${n + 1}`}`.replace(/\.(png|jpe?g)$/i, "") + "." + info.ext;
    await assertStorage(userId, ent, buf.length);
    const [f] = await tx`insert into files (user_id, name, mime, size, data) values (${userId}, ${name}, ${info.mime}, ${buf.length}, ${buf}) returning id`;
    const [row] = await tx`insert into item_images (item_id, user_id, file_id, caption, position, kind, origin, source_url, sha256, width, height)
                           values (${itemId}, ${userId}, ${f.id}, ${meta.caption ?? null}, ${meta.position ?? mx + 1}, ${meta.kind || "outro"}, 'assistente', ${meta.source_url ?? null}, ${sha}, ${info.width}, ${info.height}) returning id`;
    return { id: row.id as string, duplicate: false };
  });
  await sql`update items set version = version + 1, updated_at = now() where id = ${itemId} and user_id = ${userId}`;
  const state = await refreshState(userId, itemId);
  const [r] = await sql`select ii.*, f.mime, f.size from item_images ii join files f on f.id = ii.file_id where ii.id = ${out.id}`;
  return { duplicate: out.duplicate, image: imageView(r, itemId), state };
}

export async function updateImage(userId: string, itemId: string, imageId: string, meta: ImageMeta) {
  await getActive(userId, itemId);
  const upd: Rec = {};
  if (meta.caption !== undefined) upd.caption = meta.caption;
  if (meta.position !== undefined) upd.position = meta.position;
  if (meta.kind) upd.kind = meta.kind;
  if (meta.source_url !== undefined) upd.source_url = meta.source_url;
  if (!Object.keys(upd).length) throw new ApiError(400, "Informe caption, position, kind ou source_url.");
  const [r] = await sql`update item_images set ${sql(upd as never)}, updated_at = now() where id = ${imageId} and item_id = ${itemId} and user_id = ${userId} returning id`;
  if (!r) throw new ApiError(404, "Imagem não encontrada.");
  await sql`update items set version = version + 1, updated_at = now() where id = ${itemId} and user_id = ${userId}`;
  const [row] = await sql`select ii.*, f.mime, f.size from item_images ii join files f on f.id = ii.file_id where ii.id = ${imageId}`;
  return { image: imageView(row, itemId) };
}

export async function readImage(userId: string, itemId: string, imageId: string) {
  const [r] = await sql`select f.mime, f.data, f.name from item_images ii join files f on f.id = ii.file_id
                        join items i on i.id = ii.item_id and i.user_id = ii.user_id and i.deleted_at is null
                        where ii.id = ${imageId} and ii.item_id = ${itemId} and ii.user_id = ${userId}`;
  if (!r) throw new ApiError(404, "Imagem não encontrada.");
  return r as { mime: string; data: Buffer; name: string };
}

// Remoção só pela sessão do dono (o token do assistente não exclui nada).
export async function removeImage(userId: string, itemId: string, imageId: string) {
  const [r] = await sql`delete from item_images where id = ${imageId} and item_id = ${itemId} and user_id = ${userId} returning file_id`;
  if (!r) throw new ApiError(404, "Imagem não encontrada.");
  await sql`delete from files where id = ${r.file_id} and user_id = ${userId}`;
  await sql`update items set version = version + 1, updated_at = now() where id = ${itemId} and user_id = ${userId}`;
  await refreshState(userId, itemId);
}
