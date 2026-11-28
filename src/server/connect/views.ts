// Visões públicas da API v1. Lista branca de campos: conteúdo extraído, vetores, arquivos e detalhes internos nunca saem.
import { ApiError } from "../http";

type Row = Record<string, unknown>;

const BASE = ["id", "seq", "kind", "url", "domain", "title", "summary", "content_type", "categories", "tags", "personal_status", "favorite", "is_private", "link_status", "source", "source_ref", "added_at", "updated_at", "version"] as const;
const DETAIL = ["what_it_does", "use_cases", "how_to_use", "requirements", "platforms", "install", "pricing", "open_source", "notes", "decision", "priority", "analysis_status", "completeness"] as const;

export function linkView(r: Row, detail = false): Row {
  const o: Row = {};
  for (const k of BASE) o[k] = r[k] ?? null;
  if (detail) for (const k of DETAIL) o[k] = r[k] ?? null;
  return o;
}

export type Page = { limit: number; offset: number; total: number; next_offset: number | null };
export const pageOf = (limit: number, offset: number, total: number, returned: number): Page => ({ limit, offset, total, next_offset: offset + returned < total ? offset + returned : null });

export function pagination(qs: (k: string) => string | null, max = 100, def = 50) {
  const l = qs("limit"), o = qs("offset");
  const limit = l === null || l === "" ? def : Number(l);
  const offset = o === null || o === "" ? 0 : Number(o);
  if (!Number.isInteger(limit) || limit < 1 || limit > max) throw new ApiError(400, `limit: inteiro de 1 a ${max}.`);
  if (!Number.isInteger(offset) || offset < 0 || offset > 1_000_000) throw new ApiError(400, "offset: inteiro maior ou igual a 0.");
  return { limit, offset };
}

const CODES: Record<number, string> = { 400: "invalid_request", 401: "unauthorized", 402: "plan_limit", 403: "forbidden", 404: "not_found", 409: "conflict", 413: "payload_too_large", 415: "unsupported_media_type", 429: "rate_limited", 503: "integration_disabled" };

/** Corpo de erro padronizado da v1. Detalhes só quando o erro os declara (nunca pilha nem texto de exceção interna). */
export function errorBody(status: number, message: string, data: unknown, requestId: string) {
  const d = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  const code = d?.codigo === "LIMITE_PLANO" ? "plan_limit" : typeof d?.code === "string" ? d.code : CODES[status] || (status >= 500 ? "internal_error" : "error");
  return { error: { code, message, ...(d ? { details: d } : {}) }, request_id: requestId };
}
