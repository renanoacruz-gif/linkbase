// Leitor de URLs seguro: bloqueia redes internas (SSRF), valida cada redirecionamento,
// limita tempo e tamanho e nunca executa conteúdo recebido.
import { Agent, fetch as ufetch } from "undici";
import dns from "node:dns";
import net from "node:net";

const UNSAFE = process.env.LB_UNSAFE_ALLOW_PRIVATE_NETWORK === "true";
if (UNSAFE) console.warn("[LinkBase] ATENÇÃO: LB_UNSAFE_ALLOW_PRIVATE_NETWORK=true — proteção contra SSRF desativada. Use somente em testes.");
const UA = "Mozilla/5.0 (compatible; LinkBase/1.0; +https://github.com/) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";
const ALLOWED_PORTS = new Set(["", "80", "443", "8080", "8443"]);

function v4ToInt(ip: string) {
  return ip.split(".").reduce((a, o) => (a << 8) + Number(o), 0) >>> 0;
}
const V4_BLOCK: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];

export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const n = v4ToInt(ip);
    // operações bit a bit em JS são int32 com sinal: normaliza para sem sinal antes de comparar
    return V4_BLOCK.some(([base, bits]) => ((n & ((~0 << (32 - bits)) >>> 0)) >>> 0) === v4ToInt(base));
  }
  if (net.isIPv6(ip)) {
    const x = ip.toLowerCase();
    if (x === "::" || x === "::1") return true;
    const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/) || x.match(/^64:ff9b::(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    if (/^::ffff:/.test(x) || /^64:ff9b:/.test(x)) return true;
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(x) || x.startsWith("2001:db8") || x.startsWith("2001:0db8");
  }
  return true;
}

export class FetchBlocked extends Error {
  code = "BLOCKED";
}

export function assertSafeUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new FetchBlocked("Endereço inválido.");
  }
  if (!/^https?:$/.test(u.protocol)) throw new FetchBlocked("Somente http e https são permitidos.");
  if (u.username || u.password) throw new FetchBlocked("Endereços com credenciais não são aceitos.");
  if (UNSAFE) return u;
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!ALLOWED_PORTS.has(u.port)) throw new FetchBlocked("Porta não permitida.");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".lan") || !host.includes("."))
    if (!net.isIP(host)) throw new FetchBlocked("Rede interna bloqueada.");
  if (net.isIP(host) && isPrivateIp(host)) throw new FetchBlocked("Rede interna bloqueada.");
  return u;
}

// fetch com a mesma proteção de rede (bloqueia IPs internos na conexão e não segue redirecionamentos). Usado nas chamadas a provedores de IA.
export function guardedFetch(url: string, init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) {
  assertSafeUrl(url);
  return ufetch(url, { ...init, redirect: "error", dispatcher: agent } as never);
}

type LookupCb = (err: NodeJS.ErrnoException | null, address?: string | dns.LookupAddress[], family?: number) => void;
function safeLookup(hostname: string, options: dns.LookupOptions, cb: LookupCb) {
  dns.lookup(hostname, { all: true, family: options?.family ?? 0 }, (err, addrs) => {
    if (err) return cb(err);
    const list = addrs as dns.LookupAddress[];
    if (!UNSAFE && (!list.length || list.some((a) => isPrivateIp(a.address)))) {
      const e = new Error("Rede interna bloqueada.") as NodeJS.ErrnoException;
      e.code = "EBLOCKED";
      return cb(e);
    }
    if (options?.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}

const agent = new Agent({
  connect: { lookup: safeLookup as never, timeout: 8000 },
  headersTimeout: 12000,
  bodyTimeout: 15000,
} as never);

export type FetchResult = {
  ok: boolean;
  status: number;
  url: string;
  finalUrl: string;
  chain: string[];
  contentType: string;
  headers: Record<string, string>;
  body: Buffer;
  truncated: boolean;
};

export async function safeFetch(
  raw: string,
  opts: { maxBytes?: number; accept?: string; method?: "GET" | "HEAD"; headers?: Record<string, string> } = {},
): Promise<FetchResult> {
  const maxBytes = opts.maxBytes ?? 3_000_000;
  const chain: string[] = [];
  let current = assertSafeUrl(raw).toString();
  for (let hop = 0; hop < 6; hop++) {
    chain.push(current);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const res = await ufetch(current, {
        method: opts.method || "GET",
        redirect: "manual",
        dispatcher: agent,
        signal: ctrl.signal,
        headers: {
          "user-agent": UA,
          accept: opts.accept || "text/html,application/xhtml+xml,application/json;q=0.9,application/pdf;q=0.8,*/*;q=0.5",
          "accept-language": "pt-BR,pt;q=0.9,en;q=0.8",
          ...(opts.headers || {}),
        },
      });
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const loc = res.headers.get("location");
        await res.body?.cancel().catch(() => {});
        if (!loc) throw new Error("Redirecionamento sem destino.");
        current = assertSafeUrl(new URL(loc, current).toString()).toString();
        continue;
      }
      const headers: Record<string, string> = {};
      res.headers.forEach((val, k) => (headers[k] = val));
      const chunks: Buffer[] = [];
      let size = 0;
      let truncated = false;
      if (res.body && opts.method !== "HEAD") {
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          size += chunk.length;
          if (size > maxBytes) {
            truncated = true;
            chunks.push(Buffer.from(chunk).subarray(0, chunk.length - (size - maxBytes)));
            ctrl.abort();
            break;
          }
          chunks.push(Buffer.from(chunk));
        }
      }
      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        url: raw,
        finalUrl: current,
        chain,
        contentType: (headers["content-type"] || "").toLowerCase(),
        headers,
        body: Buffer.concat(chunks),
        truncated,
      };
    } catch (e) {
      if ((e as Error).name === "AbortError" && chain.length) {
        const err = new Error("Tempo esgotado ao acessar o endereço.") as NodeJS.ErrnoException;
        err.code = "ETIMEDOUT";
        throw err;
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("Redirecionamentos demais.");
}

export function decodeBody(r: FetchResult): string {
  let charset = (r.contentType.match(/charset=([\w-]+)/i) || [])[1];
  if (!charset) {
    const head = r.body.subarray(0, 4096).toString("latin1");
    charset = (head.match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1];
  }
  try {
    return new TextDecoder((charset || "utf-8").toLowerCase()).decode(r.body);
  } catch {
    return r.body.toString("utf8");
  }
}

// Classifica a disponibilidade a partir da resposta ou do erro.
export function linkStatusFrom(r: FetchResult | null, err?: unknown, previous?: string | null): { status: string; note?: string } {
  if (err) {
    const cause = (err as { cause?: NodeJS.ErrnoException }).cause;
    const code = (err as NodeJS.ErrnoException).code || cause?.code || "";
    if (err instanceof FetchBlocked || code === "EBLOCKED") return { status: "invalido", note: "Rede interna bloqueada." };
    if (code === "ECONNREFUSED") return { status: "indisponivel_temporario", note: "O servidor recusou a conexão." };
    if (code === "ENOTFOUND") return { status: previous === "indisponivel_temporario" || previous === "removido" ? "removido" : "indisponivel_temporario", note: "Domínio não encontrado." };
    return { status: "indisponivel_temporario", note: cause?.message || (err as Error).message || "Falha de conexão." };
  }
  if (!r) return { status: "pendente" };
  const s = r.status;
  const challenge = r.headers["cf-mitigated"] === "challenge" || (s === 403 && /cloudflare|akamai|incapsula|ddos-guard/i.test(r.headers.server || ""));
  if (challenge || s === 429 || s === 451) return { status: "bloqueado", note: s === 429 ? "Limite de acesso do site atingido." : "O site bloqueou leitura automática." };
  if (s === 401 || s === 403) return { status: "privado", note: "Conteúdo exige login ou permissão." };
  if (s === 410) return { status: "removido", note: "O site informa que a página foi removida (HTTP 410)." };
  if (s === 404) return previous === "removido" || previous === "indisponivel_temporario"
      ? { status: "removido", note: "Página não encontrada em verificações consecutivas (HTTP 404)." }
      : { status: "indisponivel_temporario", note: "Página não encontrada (HTTP 404). Será confirmada na próxima verificação." };
  if (s >= 500) return { status: "indisponivel_temporario", note: `HTTP ${s}` };
  if (s >= 200 && s < 400) {
    const a = new URL(r.chain[0]), b = new URL(r.finalUrl);
    const moved = a.hostname.replace(/^www\./, "") !== b.hostname.replace(/^www\./, "") || a.pathname.replace(/\/$/, "") !== b.pathname.replace(/\/$/, "");
    return { status: r.chain.length > 1 && moved ? "redirecionado" : "disponivel" };
  }
  return { status: "indisponivel_temporario", note: `HTTP ${s}` };
}
