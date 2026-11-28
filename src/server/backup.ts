// Exportação (JSON completo, CSV, favoritos HTML, Markdown) e restauração de backup.
import { sql } from "./db";
import { ApiError } from "./http";
import { entitlementsOf } from "./plans";
import { CATEGORY_BY_SLUG, CONTENT_TYPES, PERSONAL_STATUS, PRICING } from "@/lib/taxonomy";

const ITEM_FIELDS = `id, seq, client_id, kind, url, url_normalized, domain, title, summary, what_it_does, use_cases, how_to_use, content_type, categories, subcategory, tags,
  pricing, open_source, platforms, install, requirements, details, meta, content_text, content_hash, link_status, http_status, final_url, analysis_status,
  analysis_source, analysis_error, completeness, personal_status, favorite, priority, notes, decision, is_private, source, source_ref, file_id, added_at,
  analyzed_at, last_checked_at, created_at, updated_at`;

// O backup não carrega arquivos (anexos, prints da captura, imagens da ficha). Para não deixar referências quebradas,
// file_id e os prints saem do backup e o item é marcado com files_omitted (quantos arquivos ficaram de fora).
type Rec = Record<string, unknown>;
const shotsOf = (details: unknown) => {
  const cap = (details as Rec | null)?.capture as Rec | undefined;
  return Array.isArray(cap?.screenshots) ? (cap!.screenshots as unknown[]).length : 0;
};
export function withoutFileRefs(details: unknown) {
  const d = details && typeof details === "object" && !Array.isArray(details) ? (details as Rec) : {};
  const cap = d.capture as Rec | undefined;
  if (!cap || typeof cap !== "object" || !("screenshots" in cap)) return d;
  return { ...d, capture: { ...cap, screenshots: [] } };
}

const withoutSnapshotFiles = (snap: unknown) => (snap && typeof snap === "object" && !Array.isArray(snap) && "details" in snap ? { ...(snap as Rec), details: withoutFileRefs((snap as Rec).details) } : snap);

export async function buildExport(userId: string, format: string) {
  const items = await sql.unsafe(`select ${ITEM_FIELDS} from items where user_id = $1 and deleted_at is null order by seq`, [userId]);
  if (format === "json") {
    const imageCounts = new Map<string, number>(
      (await sql`select ii.item_id::text as id, count(*)::int as n from item_images ii join items i on i.id = ii.item_id where i.user_id = ${userId} and i.deleted_at is null group by 1`).map((r) => [r.id as string, r.n as number]),
    );
    let filesOmitted = 0;
    const itemsOut = (items as unknown as Rec[]).map((i) => {
      const omitted = (i.file_id ? 1 : 0) + shotsOf(i.details) + (imageCounts.get(i.id as string) || 0);
      filesOmitted += omitted;
      return { ...i, file_id: null, details: withoutFileRefs(i.details), ...(omitted ? { files_omitted: omitted } : {}) };
    });
    const [collections, collectionItems, projects, projectItems, prompts, promptVersions, relations, history, settings, conversations, messages, batches] = await Promise.all([
      sql`select * from collections where user_id = ${userId} and deleted_at is null`,
      sql`select ci.* from collection_items ci join collections c on c.id = ci.collection_id where c.user_id = ${userId}`,
      sql`select * from projects where user_id = ${userId} and deleted_at is null`,
      sql`select * from project_items where user_id = ${userId}`,
      sql`select * from prompts where user_id = ${userId} and deleted_at is null`,
      sql`select * from prompt_versions where user_id = ${userId}`,
      sql`select a, b, type, score, reason, source, status, created_at from relations where user_id = ${userId}`,
      sql`select item_id, reason, snapshot, created_at from item_history where user_id = ${userId}`,
      sql`select data from settings where user_id = ${userId}`,
      sql`select * from conversations where user_id = ${userId}`,
      sql`select m.* from messages m join conversations c on c.id = m.conversation_id where c.user_id = ${userId}`,
      sql`select * from import_batches where user_id = ${userId}`,
    ]);
    const body = JSON.stringify(
      { format: "linkbase-backup", version: 1, exported_at: new Date().toISOString(), counts: { items: items.length, files_omitted: filesOmitted }, items: itemsOut, collections, collectionItems, projects, projectItems, prompts, promptVersions, relations, history, settings: settings[0]?.data || {}, conversations, messages, importBatches: batches, note: "Chaves de API, arquivos, prints e imagens não são incluídos. As referências a eles foram retiradas (file_id nulo, prints removidos); files_omitted indica quantos arquivos cada item tinha." },
      null,
      1,
    );
    return { body, type: "application/json; charset=utf-8", ext: "json" };
  }
  if (format === "csv") {
    const cols = ["seq", "title", "url", "domain", "content_type", "categories", "tags", "pricing", "platforms", "personal_status", "favorite", "summary", "what_it_does", "use_cases", "how_to_use", "notes", "link_status", "completeness", "added_at"];
    const esc = (x: unknown) => {
      const s = Array.isArray(x) ? x.join("; ") : x instanceof Date ? x.toISOString() : x == null ? "" : String(x);
      return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [cols.join(","), ...items.map((i) => cols.map((c) => esc(c === "categories" ? (i.categories as string[]).map((x) => CATEGORY_BY_SLUG[x]?.label || x) : i[c])).join(","))];
    return { body: "﻿" + lines.join("\n"), type: "text/csv; charset=utf-8", ext: "csv" };
  }
  if (format === "html") {
    const h = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    const groups = new Map<string, Record<string, unknown>[]>();
    for (const i of items.filter((x) => x.url) as Record<string, unknown>[]) {
      const g = CATEGORY_BY_SLUG[(i.categories as string[])[0]]?.label || "Outros assuntos";
      groups.set(g, [...(groups.get(g) || []), i]);
    }
    const body = `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>LinkBase</TITLE>\n<H1>LinkBase</H1>\n<DL><p>\n${[...groups.entries()]
      .map(([g, list]) => `  <DT><H3>${h(g)}</H3>\n  <DL><p>\n${list.map((i) => `    <DT><A HREF="${h(i.url)}" ADD_DATE="${Math.floor(new Date(i.added_at as string).getTime() / 1000)}" TAGS="${h((i.tags as string[]).join(","))}">${h(i.title || i.url)}</A>${i.summary ? `\n    <DD>${h(i.summary)}` : ""}`).join("\n")}\n  </DL><p>`)
      .join("\n")}\n</DL><p>\n`;
    return { body, type: "text/html; charset=utf-8", ext: "html" };
  }
  if (format === "md") {
    const body = `# LinkBase — exportação de ${new Date().toLocaleDateString("pt-BR")}\n\n${items
      .map((i) => `## #${i.seq} ${i.title || i.url || "(sem título)"}\n${i.url ? `<${i.url}>\n` : "_Endereço pendente de identificação_\n"}\n- Tipo: ${CONTENT_TYPES[i.content_type as string] || "—"} · Preço: ${PRICING[i.pricing as string]} · Status: ${PERSONAL_STATUS[i.personal_status as string]}\n- Categorias: ${(i.categories as string[]).map((c) => CATEGORY_BY_SLUG[c]?.label || c).join(", ") || "—"}\n- Tags: ${(i.tags as string[]).join(", ") || "—"}\n${i.summary ? `\n${i.summary}\n` : ""}${i.notes ? `\n> ${String(i.notes).replace(/\n/g, "\n> ")}\n` : ""}`)
      .join("\n")}`;
    return { body, type: "text/markdown; charset=utf-8", ext: "md" };
  }
  throw new ApiError(400, "Formato inválido. Use json, csv, html ou md.");
}

type Backup = Record<string, unknown[]> & { format?: string; settings?: unknown };

export async function restoreBackup(userId: string, data: Backup, mode: "merge" | "replace") {
  const ent = await entitlementsOf(userId);
  if (!data || data.format !== "linkbase-backup" || !Array.isArray(data.items)) throw new ApiError(400, "Arquivo não é um backup do LinkBase.");
  const idMap = new Map<string, string>();
  // skipped conta só referências (itens) que já existiam; prompts e coleções homônimos ignorados têm contadores próprios.
  const report = { mode, items: 0, skipped: 0, collections: 0, projects: 0, prompts: 0, relations: 0, blocked: 0, promptsIgnorados: 0, colecoesIgnoradas: 0, semArquivos: 0 };
  const itemIds: string[] = [];
  await sql.begin(async (tx) => {
    if (mode === "replace") {
      await tx`update items set deleted_at = now(), updated_at = now(), version = version + 1 where user_id = ${userId} and deleted_at is null`;
      await tx`update collections set deleted_at = now(), updated_at = now() where user_id = ${userId} and deleted_at is null`;
      await tx`update projects set deleted_at = now(), updated_at = now() where user_id = ${userId} and deleted_at is null`;
      await tx`update prompts set deleted_at = now(), updated_at = now() where user_id = ${userId} and deleted_at is null`;
    }
    await tx`select pg_advisory_xact_lock(hashtext(${"items:" + userId}))`;
    const seqRow = await tx`select coalesce(max(seq), 0)::int as max from items where user_id = ${userId}`;
    let max = seqRow[0].max as number;
    const alive = await tx`select id, url_normalized, kind, title, notes, content_text, added_at from items where user_id = ${userId} and deleted_at is null`;
    const existing = new Map(alive.filter((r) => r.url_normalized).map((r) => [r.url_normalized, r.id]));
    // Sem URL não há chave de duplicidade: notas e pendentes se reconhecem por tipo, título, texto e data de inclusão (idempotência ao mesclar).
    const noUrlKey = (r: Record<string, unknown>) => JSON.stringify([r.kind || "link", r.title ?? "", r.notes ?? "", r.content_text ?? "", r.added_at ? new Date(r.added_at as string).getTime() : ""]);
    // A comparação é só com o que já existia antes do lote: cada nota do backup consome uma correspondente existente; notas idênticas dentro do próprio backup são todas restauradas.
    const existingNoUrl = new Map<string, string[]>();
    for (const r of alive.filter((x) => !x.url_normalized)) existingNoUrl.set(noUrlKey(r), [...(existingNoUrl.get(noUrlKey(r)) || []), r.id as string]);
    let slots = ent.max_items == null ? Infinity : Math.max(0, ent.max_items - alive.length);
    const aliveIds = new Set(alive.map((r) => r.id as string));
    for (const raw of data.items as Record<string, unknown>[]) {
      const norm = raw.url_normalized as string | null;
      if (mode === "merge" && aliveIds.has(raw.id as string)) {
        idMap.set(raw.id as string, raw.id as string);
        report.skipped++;
        continue;
      }
      if (norm && existing.has(norm)) {
        idMap.set(raw.id as string, existing.get(norm)!);
        report.skipped++;
        continue;
      }
      const match = !norm ? existingNoUrl.get(noUrlKey(raw)) : undefined;
      if (match?.length) {
        idMap.set(raw.id as string, match.shift()!);
        report.skipped++;
        continue;
      }
      if (slots <= 0) {
        report.blocked++;
        continue;
      }
      slots -= 1;
      max += 1;
      const row = {
        user_id: userId, seq: max, kind: raw.kind || "link", url: raw.url ?? null, url_normalized: norm ?? null, domain: raw.domain ?? null, title: raw.title ?? null,
        summary: raw.summary ?? null, what_it_does: raw.what_it_does ?? null, use_cases: raw.use_cases ?? null, how_to_use: raw.how_to_use ?? null,
        content_type: raw.content_type ?? null, categories: raw.categories || [], subcategory: raw.subcategory ?? null, tags: raw.tags || [], pricing: raw.pricing || "desconhecido",
        open_source: raw.open_source || "nao_verificado", platforms: raw.platforms || [], install: raw.install || [], requirements: raw.requirements ?? null,
        details: withoutFileRefs(raw.details), meta: raw.meta || {}, content_text: raw.content_text ?? null, content_hash: raw.content_hash ?? null, link_status: raw.link_status || "pendente",
        http_status: raw.http_status ?? null, final_url: raw.final_url ?? null, analysis_status: raw.analysis_status || "pendente", analysis_source: raw.analysis_source ?? null,
        completeness: raw.completeness || "completo", personal_status: raw.personal_status || "salvo", favorite: !!raw.favorite, priority: Number(raw.priority) || 0,
        notes: raw.notes ?? null, decision: raw.decision ?? null, is_private: !!raw.is_private, source: "backup", source_ref: (raw.source as string) ?? null,
        added_at: raw.added_at || new Date(), analyzed_at: raw.analyzed_at ?? null, last_checked_at: raw.last_checked_at ?? null,
      };
      // Nunca grava file_id nem prints do backup: o backup não carrega os arquivos, e a referência ficaria quebrada (ou apontaria para arquivo de outro registro).
      const lost = (raw.file_id ? 1 : 0) + shotsOf(raw.details) + (Number(raw.files_omitted) || 0);
      if (lost > 0) report.semArquivos++;
      const [ins] = await tx`insert into items ${tx(row as never)} returning id`;
      idMap.set(raw.id as string, ins.id);
      if (norm) existing.set(norm, ins.id);
      itemIds.push(ins.id);
      report.items++;
    }
    const colMap = new Map<string, string>();
    const existingCols = new Map((await tx`select id, name from collections where user_id = ${userId} and deleted_at is null`).map((r) => [String(r.name).toLowerCase(), r.id as string]));
    for (const c of (data.collections || []) as Record<string, unknown>[]) {
      const same = existingCols.get(String(c.name).toLowerCase());
      if (same) {
        colMap.set(c.id as string, same);
        report.colecoesIgnoradas++;
        continue;
      }
      const [ins] = await tx`insert into collections (user_id, name, description, icon) values (${userId}, ${c.name as string}, ${(c.description as string) ?? null}, ${(c.icon as string) ?? null}) returning id`;
      colMap.set(c.id as string, ins.id);
      report.collections++;
    }
    for (const ci of (data.collectionItems || []) as Record<string, string>[]) {
      const c = colMap.get(ci.collection_id), i = idMap.get(ci.item_id);
      if (c && i) await tx`insert into collection_items (collection_id, item_id) values (${c}, ${i}) on conflict do nothing`;
    }
    const projMap = new Map<string, string>();
    for (const p of (data.projects || []) as Record<string, unknown>[]) {
      const [same] = await tx`select id from projects where user_id = ${userId} and lower(name) = lower(${p.name as string}) and deleted_at is null`;
      const id = same?.id || (await tx`insert into projects (user_id, name, description, status, stack, keywords) values (${userId}, ${p.name as string}, ${(p.description as string) ?? null}, ${(p.status as string) || "ativo"}, ${(p.stack as string[]) || []}, ${(p.keywords as string[]) || []}) returning id`)[0].id;
      projMap.set(p.id as string, id);
      if (!same) report.projects++;
    }
    for (const pi of (data.projectItems || []) as Record<string, unknown>[]) {
      const p = projMap.get(pi.project_id as string), i = idMap.get(pi.item_id as string);
      if (p && i) await tx`insert into project_items (project_id, item_id, user_id, purpose, status, reason, score) values (${p}, ${i}, ${userId}, ${(pi.purpose as string) ?? null}, ${(pi.status as string) || "sugerida"}, ${(pi.reason as string) ?? null}, ${Number(pi.score) || 0}) on conflict do nothing`;
    }
    const prMap = new Map<string, string>();
    const existingPrompts = new Set((await tx`select title from prompts where user_id = ${userId} and deleted_at is null`).map((r) => String(r.title).toLowerCase()));
    for (const p of (data.prompts || []) as Record<string, unknown>[]) {
      // Prompt com o mesmo título de um que já existia: o existente prevalece. Não é alterado, não recebe versões do backup (fora do prMap) e conta em promptsIgnorados (não em skipped, que é só de itens).
      if (existingPrompts.has(String(p.title).toLowerCase())) {
        report.promptsIgnorados++;
        continue;
      }
      const [ins] = await tx`insert into prompts (user_id, title, objective, tool, context, applications, tags, favorite, item_id) values (${userId}, ${p.title as string}, ${(p.objective as string) ?? null}, ${(p.tool as string) ?? null}, ${(p.context as string) ?? null}, ${(p.applications as string) ?? null}, ${(p.tags as string[]) || []}, ${!!p.favorite}, ${idMap.get(p.item_id as string) ?? null}) returning id`;
      prMap.set(p.id as string, ins.id);
      report.prompts++;
    }
    for (const v of (data.promptVersions || []) as Record<string, unknown>[]) {
      const p = prMap.get(v.prompt_id as string);
      if (p) await tx`insert into prompt_versions (prompt_id, user_id, n, body, note, created_at) values (${p}, ${userId}, ${Number(v.n)}, ${v.body as string}, ${(v.note as string) ?? null}, ${(v.created_at as string) || new Date()}) on conflict do nothing`;
    }
    for (const r of (data.relations || []) as Record<string, unknown>[]) {
      const a = idMap.get(r.a as string), b = idMap.get(r.b as string);
      if (a && b && a !== b) {
        await tx`insert into relations (user_id, a, b, type, score, reason, source, status) values (${userId}, ${a}, ${b}, ${r.type as string}, ${Number(r.score) || 0}, ${(r.reason as string) ?? null}, ${(r.source as string) || "backup"}, ${(r.status as string) || "sugerida"}) on conflict do nothing`;
        report.relations++;
      }
    }
    for (const h of (data.history || []) as Record<string, unknown>[]) {
      const i = idMap.get(h.item_id as string);
      if (i) await tx`insert into item_history (item_id, user_id, reason, snapshot, created_at) values (${i}, ${userId}, ${h.reason as string}, ${tx.json(withoutSnapshotFiles(h.snapshot) as never)}, ${(h.created_at as string) || new Date()})`;
    }
    if (data.settings && mode === "replace") await tx`insert into settings (user_id, data) values (${userId}, ${tx.json(data.settings as never)}) on conflict (user_id) do update set data = excluded.data`;
  });
  return { ...report, itemIds };
}
