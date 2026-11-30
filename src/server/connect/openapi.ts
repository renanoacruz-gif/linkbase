// OpenAPI 3.1 gerado a partir da tabela de operações (src/server/connect/v1.ts): rota e documento nunca divergem.
import type { Op } from "./v1";
import { PERSONAL_STATUS } from "@/lib/taxonomy";

const ERR = (description: string) => ({ description, content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } });

export function buildOpenApi(ops: Op[]) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of ops) {
    const p = `/v1/${op.path}`.replace(/:([a-zA-Z]+)/g, "{$1}");
    const params = [
      ...(op.path.match(/:([a-zA-Z]+)/g) || []).map((x) => ({ name: x.slice(1), in: "path", required: true, schema: { type: "string", ...(x === ":id" && op.path.startsWith("links") ? { format: "uuid" } : {}) } })),
      ...(op.query || []),
    ];
    const headers = op.idempotent ? [{ name: "Idempotency-Key", in: "header", required: false, description: "Repetir a mesma chave não cria um segundo registro.", schema: { type: "string", maxLength: 80 } }] : [];
    paths[p] = {
      ...paths[p],
      [op.method.toLowerCase()]: {
        operationId: op.id,
        summary: op.summary,
        tags: [op.tag],
        ...(op.public ? { security: [] } : { security: [{ bearer: [] }] }),
        ...(op.scope ? { "x-required-scope": op.scope } : {}),
        parameters: [...params, ...headers],
        ...(op.body ? { requestBody: { required: true, content: { "application/json": { schema: op.body } } } } : {}),
        responses: {
          [String(op.ok.status)]: { description: op.ok.description, content: { "application/json": { schema: op.ok.schema } } },
          "400": ERR("Entrada inválida."),
          ...(op.public ? {} : { "401": ERR("Token ausente, inválido ou revogado."), "403": ERR("Token sem a permissão exigida.") }),
          ...(op.rate !== "none" ? { "429": ERR("Limite de uso atingido.") } : {}),
          "503": ERR("Integração desativada neste servidor."),
        },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "LinkBase Connect API",
      version: "1.0.0",
      description: "API versionada do LinkBase. Autenticação por token no cabeçalho `Authorization: Bearer lbx_…` (nunca na URL). Tudo é filtrado pela conta dona do token. Não há exclusão por token.",
    },
    servers: [{ url: "/api" }],
    components: {
      securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "lbx_" } },
      schemas: {
        Link: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" }, seq: { type: "integer" }, kind: { type: "string", enum: ["link", "note", "file"] }, url: { type: ["string", "null"] }, domain: { type: ["string", "null"] },
            title: { type: ["string", "null"] }, summary: { type: ["string", "null"] }, content_type: { type: ["string", "null"] }, categories: { type: "array", items: { type: "string" } }, tags: { type: "array", items: { type: "string" } },
            personal_status: { type: "string", enum: Object.keys(PERSONAL_STATUS) }, favorite: { type: "boolean" }, is_private: { type: "boolean" }, link_status: { type: "string" },
            source: { type: ["string", "null"], description: "Canal de entrada (extensao, api, compartilhar…)." }, source_ref: { type: ["string", "null"], description: "Origem declarada pelo cliente (ex.: n8n)." },
            added_at: { type: "string", format: "date-time" }, updated_at: { type: "string", format: "date-time" }, version: { type: "integer" },
          },
        },
        Page: { type: "object", properties: { limit: { type: "integer" }, offset: { type: "integer" }, total: { type: "integer" }, next_offset: { type: ["integer", "null"] } } },
        Error: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" }, details: { type: "object" } } }, request_id: { type: "string" } } },
        Integration: {
          type: "object",
          properties: {
            id: { type: "string" }, name: { type: "string" }, version: { type: "string" }, status: { type: "string", enum: ["disponivel", "experimental", "em_desenvolvimento", "planejada"] },
            state: { type: "string", enum: ["ativa", "desativada", "nao_implementada"] }, enabled: { type: "boolean" }, summary: { type: "string" },
            limitations: { type: "array", items: { type: "string" } },
          },
        },
      },
    },
    paths,
  };
}
