// API pública v1. Cada operação é um registro de dados: dele saem a rota, o escopo exigido e o documento OpenAPI.
// Nenhuma rota acessa tabela de outro usuário: toda consulta é filtrada por `ctx.user.id`, resolvido pela sessão ou pelo token.
// Não há operação destrutiva: exclusão continua só pela sessão do dono, no aplicativo.
import { sql } from "../db";
import { ApiError, json, readJson, v } from "../http";
import { rateLimit } from "../auth";
import { listItems, search, type Filters } from "../search";
import { createEntries, getOwned, patchItem, writeSearchDoc } from "../items";
import { enqueue, processQueue } from "../pipeline";
import { receiveShare } from "../share";
import { detectAndParse } from "../importers";
import { buildExport } from "../backup";
import { CATEGORIES, CATEGORY_BY_SLUG, PERSONAL_STATUS } from "@/lib/taxonomy";
import { fold } from "@/lib/text";
import type { Ctx } from "../routes";
import { GRANTABLE_SCOPES, hasScope, type GrantableScope } from "./scopes";
import { MANIFESTS, REST_V1_ID, enabledIds, isEnabled, manifestById } from "./registry";
import { linkView, pageOf, pagination } from "./views";
import { emit, makeEvent } from "./events";
import { noteName, notePath, obsidianAdapter, obsidianUri, renderNote } from "./obsidian";
import { OBSIDIAN_MANIFEST } from "./obsidian";
import type { ExportLink } from "./contracts";
import { buildOpenApi } from "./openapi";

type Handler = (ctx: Ctx) => Promise<Response>;
export type On = (method: string, path: string, handler: Handler, opts?: { public?: boolean; token?: boolean; scope?: never }) => unknown;

export type Param = { name: string; in: "query"; description: string; schema: Record<string, unknown>; required?: boolean };
export type Op = {
  method: "GET" | "POST" | "PATCH";
  path: string;
  id: string;
  summary: string;
  tag: "Links" | "Biblioteca" | "Captura" | "Integrações" | "Exportação";
  scope: GrantableScope | null; // null = qualquer token (ou sessão)
  rate: "read" | "write" | "export" | "none";
  query?: Param[];
  body?: Record<string, unknown>;
  ok: { status: number; description: string; schema: Record<string, unknown> };
  idempotent?: boolean;
  public?: boolean;
  handler: Handler;
};

const qs = (u: URL, k: string) => u.searchParams.get(k);
const list = (u: URL, k: string) => (qs(u, k) || "").split(",").map((s) => s.trim()).filter(Boolean);
const data = (d: unknown, status = 200, extra: Record<string, unknown> = {}) => json({ data: d, ...extra }, status);
const ORIGIN = /^[a-z0-9][a-z0-9._-]{0,39}$/;

function origin(x: unknown): string | null {
  const s = v.str(x, 40, "origin");
  if (!s) return null;
  const o = s.trim().toLowerCase();
  if (!ORIGIN.test(o)) throw new ApiError(400, "origin: use letras minúsculas, números, ponto, hífen ou sublinhado (até 40).");
  return o;
}

function filtersOf(u: URL): Filters {
  return { categories: list(u, "category"), types: list(u, "type"), personal: list(u, "status"), favorite: qs(u, "favorite") === "true", from: qs(u, "from"), to: qs(u, "to"), collectionId: qs(u, "collection") ? v.uuid(qs(u, "collection"), "collection") : null };
}

async function link(userId: string, id: string) {
  const row = await getOwned(userId, id);
  if (row.deleted_at) throw new ApiError(404, "Referência não encontrada.");
  return row;
}

async function inCollection(userId: string, collectionId: string, ids: string[]) {
  const [c] = await sql`select id from collections where id = ${collectionId} and user_id = ${userId} and deleted_at is null`;
  if (!c) throw new ApiError(404, "Coleção não encontrada.");
  await sql`insert into collection_items (collection_id, item_id) select ${collectionId}, id from items where user_id = ${userId} and id = any(${ids}) on conflict do nothing`;
}

// ---------- captura ----------

async function doCapture(ctx: Ctx, b: Record<string, unknown>, requireUrl: boolean) {
  if (requireUrl && !b.url) throw new ApiError(400, "url é obrigatório.");
  const org = origin(b.origin);
  const tags = v.arr(b.tags, 20, "tags").map((t) => fold(t).trim()).filter(Boolean);
  const collection = b.collection_id ? v.uuid(b.collection_id, "collection_id") : null;
  const key = ctx.req.headers.get("idempotency-key") || v.str(b.client_id, 80, "client_id");
  const recebido = typeof b.received_at === "string" ? new Date(b.received_at) : null;
  const created: string[] = [];
  const out = await receiveShare(
    ctx.user.id,
    { url: b.url, text: b.text, title: b.title, note: b.note, tags, sourceRef: org, collectionId: collection, channel: "api", idempotencyKey: key, receivedAt: recebido && !Number.isNaN(+recebido) ? recebido : null },
    async (completos, incompletos) => {
      created.push(...completos, ...incompletos);
      if (completos.length) await enqueue(ctx.user.id, completos);
      for (const id of incompletos) await writeSearchDoc(id);
      ctx.defer(() => processQueue({ userId: ctx.user.id, budgetMs: 25_000, maxJobs: 12 }));
    },
  );
  if (collection && created.length) await inCollection(ctx.user.id, collection, created);
  ctx.defer(async () => {
    for (const id of created) await emit("link.created", ctx.user.id, { id, channel: "api", origin: org });
    if (out.duplicates) await emit("link.duplicate_detected", ctx.user.id, { existing_id: out.item?.duplicate ? out.item.id : null, count: out.duplicates, channel: "api", origin: org });
  });
  return out;
}

const captureBody = {
  type: "object",
  description: "Envie `url` ou `text` (que pode conter vários endereços).",
  properties: {
    url: { type: "string", maxLength: 4000 },
    text: { type: "string", maxLength: 100000 },
    title: { type: "string", maxLength: 300 },
    note: { type: "string", maxLength: 20000 },
    tags: { type: "array", items: { type: "string" }, maxItems: 20 },
    collection_id: { type: "string", format: "uuid" },
    origin: { type: "string", pattern: ORIGIN.source, description: "Quem enviou (ex.: n8n, obsidian). Gravado em source_ref." },
    received_at: { type: "string", format: "date-time" },
  },
};

// ---------- exportação ----------

async function exportRows(userId: string, ids: string[] | null): Promise<ExportLink[]> {
  const rows = await sql`select id, seq, kind, url, title, summary, what_it_does, use_cases, how_to_use, content_type, categories, tags, notes, is_private, added_at
                         from items where user_id = ${userId} and deleted_at is null ${ids ? sql`and id = any(${ids})` : sql``} order by seq limit 5000`;
  return rows as unknown as ExportLink[];
}

const download = (body: Uint8Array | string, mime: string, filename: string) =>
  new Response(body as BodyInit, { headers: { "content-type": mime, "content-disposition": `attachment; filename="${filename}"`, "cache-control": "no-store" } });

const LINK_SCHEMA = { $ref: "#/components/schemas/Link" };
const PAGE_OF = (item: Record<string, unknown>) => ({ type: "object", properties: { data: { type: "array", items: item }, page: { $ref: "#/components/schemas/Page" } } });

export const OPS: Op[] = [
  {
    method: "GET", path: "links", id: "listLinks", summary: "Lista links com filtros e paginação.", tag: "Links", scope: "links:read", rate: "read",
    query: [
      { name: "limit", in: "query", description: "1 a 100 (padrão 50).", schema: { type: "integer", minimum: 1, maximum: 100 } },
      { name: "offset", in: "query", description: "Deslocamento.", schema: { type: "integer", minimum: 0 } },
      { name: "sort", in: "query", description: "recent | oldest | title | updated | priority.", schema: { type: "string", enum: ["recent", "oldest", "title", "updated", "priority"] } },
      { name: "category", in: "query", description: "Slugs separados por vírgula (ver /categories).", schema: { type: "string" } },
      { name: "type", in: "query", description: "Tipos de conteúdo separados por vírgula.", schema: { type: "string" } },
      { name: "status", in: "query", description: "Status pessoal separados por vírgula.", schema: { type: "string" } },
      { name: "favorite", in: "query", description: "true = só favoritos.", schema: { type: "boolean" } },
      { name: "from", in: "query", description: "Salvos a partir de (AAAA-MM-DD).", schema: { type: "string", format: "date" } },
      { name: "to", in: "query", description: "Salvos até (AAAA-MM-DD).", schema: { type: "string", format: "date" } },
      { name: "collection", in: "query", description: "ID da coleção.", schema: { type: "string", format: "uuid" } },
    ],
    ok: { status: 200, description: "Página de links.", schema: PAGE_OF(LINK_SCHEMA) },
    handler: async (ctx) => {
      const { limit, offset } = pagination((k) => qs(ctx.url, k));
      const sort = v.oneOf<string>(qs(ctx.url, "sort"), ["recent", "oldest", "title", "updated", "priority"], "sort") || "recent";
      const rows = await listItems(ctx.user.id, filtersOf(ctx.url), sort, limit, offset);
      const total = (rows[0]?.total as number) || 0;
      return data(rows.map((r) => linkView(r)), 200, { page: pageOf(limit, offset, total, rows.length) });
    },
  },
  {
    method: "POST", path: "links", id: "createLink", summary: "Salva um link. Idempotente por Idempotency-Key e por endereço.", tag: "Links", scope: "links:write", rate: "write", idempotent: true,
    body: { ...captureBody, required: ["url"] },
    ok: { status: 201, description: "Criado (200 se o endereço já existia ou a chave já foi usada).", schema: { type: "object", properties: { data: LINK_SCHEMA } } },
    handler: async (ctx) => {
      const out = await doCapture(ctx, await readJson(ctx.req, 200_000), true);
      if (!out.item) throw new ApiError(out.blocked.length ? 402 : 400, out.message, out.blocked.length ? { codigo: "LIMITE_PLANO", recurso: "itens" } : undefined);
      const row = await link(ctx.user.id, out.item.id);
      return data({ ...linkView(row), duplicate: out.item.duplicate }, out.item.duplicate ? 200 : 201);
    },
  },
  {
    method: "GET", path: "links/:id", id: "getLink", summary: "Ficha completa de um link.", tag: "Links", scope: "links:read", rate: "read",
    ok: { status: 200, description: "O link.", schema: { type: "object", properties: { data: LINK_SCHEMA } } },
    handler: async (ctx) => data(linkView(await link(ctx.user.id, v.uuid(ctx.params.id)), true)),
  },
  {
    method: "PATCH", path: "links/:id", id: "updateLink", summary: "Acrescenta tags, define categorias, favorito ou status. Não apaga nem sobrescreve texto.", tag: "Links", scope: "links:write", rate: "write",
    body: {
      type: "object", additionalProperties: false,
      properties: {
        add_tags: { type: "array", items: { type: "string" }, maxItems: 20 },
        categories: { type: "array", items: { type: "string", enum: CATEGORIES.map((c) => c.slug) }, maxItems: 4 },
        favorite: { type: "boolean" },
        personal_status: { type: "string", enum: Object.keys(PERSONAL_STATUS) },
        append_note: { type: "string", maxLength: 5000, description: "Acrescentado ao fim das anotações, nunca substitui." },
        base_version: { type: "integer", description: "Se informado e diferente da versão atual, responde 409." },
      },
    },
    ok: { status: 200, description: "O link atualizado.", schema: { type: "object", properties: { data: LINK_SCHEMA } } },
    handler: async (ctx) => {
      const b = await readJson(ctx.req, 50_000);
      const allowed = ["add_tags", "categories", "favorite", "personal_status", "append_note", "base_version"];
      const extra = Object.keys(b).filter((k) => !allowed.includes(k));
      if (extra.length) throw new ApiError(400, `Campos não aceitos nesta rota: ${extra.join(", ")}.`, { code: "invalid_fields", fields: extra });
      const id = v.uuid(ctx.params.id);
      const cur = await link(ctx.user.id, id);
      const patch: Record<string, unknown> = {};
      if ("add_tags" in b) patch.tags = [...new Set([...((cur.tags as string[]) || []), ...v.arr(b.add_tags, 20, "add_tags").map((t) => fold(t).trim()).filter(Boolean)])].slice(0, 40);
      if ("categories" in b) {
        const cats = v.arr(b.categories, 4, "categories");
        const bad = cats.filter((c) => !CATEGORY_BY_SLUG[c]);
        if (bad.length) throw new ApiError(400, `categories: valores inválidos (${bad.join(", ")}).`);
        patch.categories = cats;
      }
      if ("favorite" in b) patch.favorite = b.favorite === true;
      if ("personal_status" in b) patch.personal_status = v.oneOf(b.personal_status, PERSONAL_STATUS, "personal_status");
      if ("append_note" in b) {
        const add = v.str(b.append_note, 5000, "append_note");
        if (add) patch.notes = [cur.notes, add].filter(Boolean).join("\n\n");
      }
      let base: number | null = null;
      if (b.base_version != null) {
        base = Number(b.base_version);
        if (!Number.isInteger(base)) throw new ApiError(400, "base_version: inteiro esperado.");
      }
      let row;
      try {
        row = await patchItem(ctx.user.id, id, patch, base);
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) throw new ApiError(409, e.message, { code: "version_conflict", current: linkView(cur, true) });
        throw e;
      }
      if (Object.keys(patch).length) ctx.defer(() => emit("link.updated", ctx.user.id, { id, fields: Object.keys(patch), channel: "api" }).then(() => undefined));
      return data(linkView(row, true));
    },
  },
  {
    method: "GET", path: "categories", id: "listCategories", summary: "Categorias da taxonomia com a contagem da sua biblioteca.", tag: "Biblioteca", scope: "categories:read", rate: "read",
    ok: { status: 200, description: "Categorias.", schema: { type: "object", properties: { data: { type: "array", items: { type: "object", properties: { slug: { type: "string" }, label: { type: "string" }, count: { type: "integer" } } } } } } },
    handler: async (ctx) => {
      const rows = await sql`select c as slug, count(*)::int as n from items, unnest(categories) c where user_id = ${ctx.user.id} and deleted_at is null group by c`;
      const n = new Map(rows.map((r) => [r.slug as string, r.n as number]));
      return data(CATEGORIES.map((c) => ({ slug: c.slug, label: c.label, count: n.get(c.slug) || 0 })));
    },
  },
  {
    method: "GET", path: "tags", id: "listTags", summary: "Tags da sua biblioteca com contagem.", tag: "Biblioteca", scope: "tags:read", rate: "read",
    query: [{ name: "limit", in: "query", description: "1 a 500 (padrão 200).", schema: { type: "integer", minimum: 1, maximum: 500 } }],
    ok: { status: 200, description: "Tags, da mais usada para a menos.", schema: { type: "object", properties: { data: { type: "array", items: { type: "object", properties: { tag: { type: "string" }, count: { type: "integer" } } } } } } },
    handler: async (ctx) => {
      const { limit } = pagination((k) => qs(ctx.url, k), 500, 200);
      const rows = await sql`select t as tag, count(*)::int as count from items, unnest(tags) t where user_id = ${ctx.user.id} and deleted_at is null group by t order by count desc, t limit ${limit}`;
      return data(rows);
    },
  },
  {
    method: "GET", path: "search", id: "searchLinks", summary: "Busca textual explicada. Não usa IA nem embeddings (sem custo) a menos que semantic=true.", tag: "Biblioteca", scope: "library:search", rate: "read",
    query: [
      { name: "q", in: "query", description: "Pergunta ou termos.", schema: { type: "string", maxLength: 500 }, required: true },
      { name: "limit", in: "query", description: "1 a 50 (padrão 20).", schema: { type: "integer", minimum: 1, maximum: 50 } },
      { name: "semantic", in: "query", description: "true = inclui similaridade semântica (usa a chave de IA do próprio usuário, se houver).", schema: { type: "boolean" } },
    ],
    ok: { status: 200, description: "Resultados com o motivo de cada um.", schema: { type: "object", properties: { data: { type: "array", items: { allOf: [LINK_SCHEMA, { type: "object", properties: { score: { type: "number" }, reasons: { type: "array", items: { type: "string" } }, snippet: { type: ["string", "null"] } } }] } } } } },
    handler: async (ctx) => {
      const q = v.req(qs(ctx.url, "q"), 500, "q");
      const { limit } = pagination((k) => qs(ctx.url, k), 50, 20);
      const r = await search(ctx.user.id, q, filtersOf(ctx.url), limit, { semantic: qs(ctx.url, "semantic") === "true" });
      return data(r.results.map((h) => ({ ...linkView(h), score: h.score, reasons: h.reasons, snippet: h.snippet })), 200, { meta: { semantic: r.semantic } });
    },
  },
  {
    method: "POST", path: "capture", id: "capture", summary: "Entrada universal: um endereço ou um texto com vários. Idempotente.", tag: "Captura", scope: "links:write", rate: "write", idempotent: true,
    body: captureBody,
    ok: { status: 201, description: "Resultado da captura (200 se nada novo foi criado).", schema: { type: "object", properties: { data: { type: "object", properties: { saved: { type: "integer" }, duplicates: { type: "integer" }, invalid: { type: "array", items: { type: "string" } }, blocked: { type: "array", items: { type: "string" } }, item: { type: ["object", "null"] }, message: { type: "string" } } } } } },
    handler: async (ctx) => {
      const { ok: _ok, app_url: _u, ...out } = await doCapture(ctx, await readJson(ctx.req, 200_000), false);
      return data(out, out.saved ? 201 : 200);
    },
  },
  {
    method: "POST", path: "import", id: "importLinks", summary: "Importa texto em Markdown, CSV, JSON, favoritos HTML ou lista de links.", tag: "Captura", scope: "links:write", rate: "write",
    body: { type: "object", required: ["text"], properties: { text: { type: "string", maxLength: 2000000 }, format: { type: "string", enum: ["markdown", "csv", "json", "favoritos", "text"], description: "Omitido = detecção automática." }, name: { type: "string", maxLength: 120 }, origin: { type: "string" } } },
    ok: { status: 201, description: "Contagens da importação.", schema: { type: "object", properties: { data: { type: "object", properties: { format: { type: "string" }, saved: { type: "integer" }, duplicates: { type: "integer" }, invalid: { type: "integer" }, blocked: { type: "integer" } } } } } },
    handler: async (ctx) => {
      const b = await readJson(ctx.req, 2_100_000);
      const text = v.req(b.text, 2_000_000, "text");
      const org = origin(b.origin);
      const fmt = v.oneOf<string>(b.format, ["markdown", "csv", "json", "favoritos", "text"], "format");
      const hint = fmt === "text" ? null : fmt;
      let parsed;
      try {
        parsed = detectAndParse(v.str(b.name, 120, "name") || "importacao.txt", text, hint);
      } catch (e) {
        throw new ApiError(400, `Não foi possível interpretar o conteúdo: ${(e as Error).message}`);
      }
      if (parsed.entries.length > 1000) throw new ApiError(413, "Máximo de 1000 itens por importação.");
      const res = await createEntries(ctx.user.id, parsed.entries.map((e) => ({ ...e, source_ref: org })), { source: "api" });
      const ids = res.created.filter((c) => c.complete).map((c) => c.id);
      if (ids.length) await enqueue(ctx.user.id, ids);
      for (const c of res.created.filter((c) => !c.complete)) await writeSearchDoc(c.id);
      ctx.defer(async () => {
        await processQueue({ userId: ctx.user.id, budgetMs: 25_000, maxJobs: 12 });
        await emit("import.completed", ctx.user.id, { format: parsed.format, saved: res.created.length, duplicates: res.duplicates.length, channel: "api", origin: org });
      });
      return data({ format: parsed.format, saved: res.created.length, duplicates: res.duplicates.length, invalid: res.invalid.length, blocked: res.blocked?.length || 0 }, 201);
    },
  },
  {
    method: "GET", path: "links/:id/export", id: "exportLinkObsidian", summary: "Uma nota do Obsidian: caminho, Markdown e URI de criação.", tag: "Exportação", scope: "library:export", rate: "read",
    query: [
      { name: "vault", in: "query", description: "Nome do cofre para a URI (opcional).", schema: { type: "string", maxLength: 100 } },
      { name: "root", in: "query", description: "Pasta raiz das notas (padrão LinkBase).", schema: { type: "string", maxLength: 60 } },
    ],
    ok: { status: 200, description: "Nota.", schema: { type: "object", properties: { data: { type: "object", properties: { path: { type: "string" }, name: { type: "string" }, markdown: { type: "string" }, obsidian_uri: { type: ["string", "null"] }, obsidian_uri_note: { type: ["string", "null"] } } } } } },
    handler: async (ctx) => {
      const [l] = await exportRows(ctx.user.id, [v.uuid(ctx.params.id)]);
      if (!l) throw new ApiError(404, "Referência não encontrada.");
      const root = v.str(qs(ctx.url, "root"), 60, "root") || "LinkBase";
      const u = obsidianUri(l, v.str(qs(ctx.url, "vault"), 100, "vault"), root);
      ctx.defer(() => emit("export.completed", ctx.user.id, { format: "obsidian-note", count: 1, channel: "api" }).then(() => undefined));
      return data({ path: notePath(l, root), name: noteName(l), markdown: renderNote(l), obsidian_uri: u.uri, obsidian_uri_note: u.reason ?? null });
    },
  },
  {
    method: "POST", path: "export", id: "exportLibrary", summary: "Exporta a biblioteca (ou ids escolhidos). Exige a permissão library:export, concedida à parte.", tag: "Exportação", scope: "library:export", rate: "export",
    body: { type: "object", required: ["format"], properties: { format: { type: "string", enum: ["obsidian", "json", "csv", "md"] }, ids: { type: "array", items: { type: "string", format: "uuid" }, maxItems: 500, description: "Somente obsidian e json." }, root: { type: "string", maxLength: 60 } } },
    ok: { status: 200, description: "Arquivo (zip, csv, md) ou JSON com os links.", schema: { type: "object" } },
    handler: async (ctx) => {
      const b = await readJson(ctx.req, 100_000);
      const format = v.oneOf<"obsidian" | "json" | "csv" | "md">(b.format, ["obsidian", "json", "csv", "md"], "format");
      if (!format) throw new ApiError(400, "format é obrigatório.");
      const ids = b.ids == null ? null : v.arr(b.ids, 500, "ids").map((i) => v.uuid(i, "ids"));
      if (ids && (format === "csv" || format === "md")) throw new ApiError(400, "ids só vale para obsidian e json.");
      const stamp = new Date().toISOString().slice(0, 10);
      ctx.defer(() => emit("export.completed", ctx.user.id, { format, count: ids?.length ?? null, channel: "api" }).then(() => undefined));
      if (format === "csv" || format === "md") {
        const out = await buildExport(ctx.user.id, format);
        return download(out.body, out.type, `linkbase-${stamp}.${out.ext}`);
      }
      const rows = await exportRows(ctx.user.id, ids);
      if (ids && !rows.length) throw new ApiError(404, "Nenhuma referência encontrada para os ids informados.");
      if (format === "json") return data(rows.map((r) => linkView(r as unknown as Record<string, unknown>, true)), 200, { meta: { count: rows.length } });
      const art = obsidianAdapter.render(rows, { root: v.str(b.root, 60, "root") || undefined });
      return download(art.body, art.mime, art.filename);
    },
  },
  {
    method: "GET", path: "integrations", id: "listIntegrations", summary: "Catálogo de integrações com o estado real de cada uma.", tag: "Integrações", scope: null, rate: "read",
    ok: { status: 200, description: "Integrações.", schema: { type: "object", properties: { data: { type: "array", items: { $ref: "#/components/schemas/Integration" } } } } },
    handler: async () => data(MANIFESTS.map(integrationView)),
  },
  {
    method: "GET", path: "integrations/:id/status", id: "integrationStatus", summary: "Estado operacional de uma integração.", tag: "Integrações", scope: null, rate: "read",
    ok: { status: 200, description: "Estado.", schema: { type: "object", properties: { data: { $ref: "#/components/schemas/Integration" } } } },
    handler: async (ctx) => {
      const m = manifestById(String(ctx.params.id));
      if (!m) throw new ApiError(404, "Integração não encontrada.");
      const mine = TOKEN_SCOPE_OF[m.id];
      let tokens: number | null = null;
      if (mine) {
        const [r] = await sql`select count(*)::int as n from api_tokens where user_id = ${ctx.user.id} and revoked_at is null and (${mine === ":" ? sql`scope like '%:%'` : sql`scope like ${"%" + mine + "%"}`})`;
        tokens = r.n as number;
      }
      return data({ ...integrationView(m), active_tokens: tokens });
    },
  },
  {
    method: "GET", path: "openapi.json", id: "openapi", summary: "Este documento.", tag: "Integrações", scope: null, rate: "none", public: true,
    ok: { status: 200, description: "OpenAPI 3.1.", schema: { type: "object" } },
    handler: async () => new Response(JSON.stringify(buildOpenApi(OPS)), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300" } }),
  },
];

const TOKEN_SCOPE_OF: Record<string, string> = { [REST_V1_ID]: ":", "assistente-analise": "analise", "extensao-navegador": "captura" };

function integrationView(m: (typeof MANIFESTS)[number]) {
  const on = isEnabled(m.id);
  return {
    id: m.id, name: m.name, version: m.version, direction: m.direction, status: m.status, summary: m.summary,
    capabilities: m.capabilities, transports: m.transports, scopes: m.scopes, gated: m.gated,
    enabled: on, state: m.status === "planejada" || m.status === "em_desenvolvimento" ? "nao_implementada" : on ? "ativa" : "desativada",
    limitations: m.limitations ?? [], docs: m.docs ?? null,
  };
}

// ---------- registro ----------

const RATES = { read: [300, 60], write: [60, 60], export: [Math.min(1000, Math.max(1, Number(process.env.LB_CONNECT_EXPORT_PER_HOUR) || 5)), 3600], none: [0, 0] } as const;

export function registerV1(on: On) {
  for (const op of OPS) {
    const run: Handler = async (ctx) => {
      if (!isEnabled(REST_V1_ID)) throw new ApiError(503, "Esta integração está desativada neste servidor.", { code: "integration_disabled" });
      if (op.rate !== "none") {
        const [max, win] = RATES[op.rate];
        await rateLimit(`v1:${op.rate}:${ctx.user.id}`, max, win);
      }
      // O dispatcher já aplicou o escopo declarado; reforço defensivo caso uma rota seja registrada sem ele.
      if (op.scope && ctx.user.scopes && !hasScope(ctx.user.scopes, op.scope)) throw new ApiError(403, `Este token não tem a permissão "${op.scope}".`, { required_scope: op.scope });
      return op.handler(ctx);
    };
    on(op.method, `v1/${op.path}`, run, op.public ? { public: true } : ({ token: true, scope: op.scope ?? "any" } as never));
  }
  // Catálogo para a tela de Integrações: só sessão do dono, responde mesmo com a API v1 desligada.
  on("GET", "connect/catalog", async () => json({
    api_enabled: isEnabled(REST_V1_ID),
    integrations: MANIFESTS.map(integrationView),
    scopes: (Object.entries(GRANTABLE_SCOPES) as [GrantableScope, { risk: string; summary: string; legacy?: boolean }][]).filter(([, x]) => !x.legacy).map(([id, x]) => ({ id, risk: x.risk, summary: x.summary })),
    openapi: "/api/v1/openapi.json",
    export_per_hour: RATES.export[0],
  }));
}

export { enabledIds, makeEvent, OBSIDIAN_MANIFEST };
