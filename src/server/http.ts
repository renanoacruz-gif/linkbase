export class ApiError extends Error {
  constructor(public status: number, message: string, public data?: unknown) {
    super(message);
  }
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

export async function readJson<T = Record<string, unknown>>(req: Request, maxBytes = 2_000_000): Promise<T> {
  const len = Number(req.headers.get("content-length") || 0);
  if (len > maxBytes) throw new ApiError(413, "Conteúdo grande demais.");
  const text = await req.text();
  if (text.length > maxBytes) throw new ApiError(413, "Conteúdo grande demais.");
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError(400, "JSON inválido.");
  }
}

// Validação leve de campos de entrada.
export const v = {
  str(x: unknown, max = 5000, field = "campo"): string | null {
    if (x === undefined || x === null || x === "") return null;
    if (typeof x !== "string") throw new ApiError(400, `${field}: texto esperado.`);
    if (x.length > max) throw new ApiError(400, `${field}: máximo de ${max} caracteres.`);
    return x;
  },
  req(x: unknown, max = 5000, field = "campo"): string {
    const s = v.str(x, max, field);
    if (!s || !s.trim()) throw new ApiError(400, `${field} é obrigatório.`);
    return s.trim();
  },
  arr(x: unknown, max = 50, field = "lista"): string[] {
    if (x === undefined || x === null) return [];
    if (!Array.isArray(x) || x.some((i) => typeof i !== "string")) throw new ApiError(400, `${field}: lista de textos esperada.`);
    return (x as string[]).slice(0, max).map((s) => s.slice(0, 200));
  },
  oneOf<T extends string>(x: unknown, allowed: Record<string, unknown> | readonly string[], field = "campo"): T | null {
    if (x === undefined || x === null || x === "") return null;
    const keys = Array.isArray(allowed) ? allowed : Object.keys(allowed);
    if (typeof x !== "string" || !keys.includes(x)) throw new ApiError(400, `${field}: valor inválido.`);
    return x as T;
  },
  uuid(x: unknown, field = "id"): string {
    if (typeof x !== "string" || !/^[0-9a-f-]{36}$/i.test(x)) throw new ApiError(400, `${field} inválido.`);
    return x;
  },
};
