// IP do cliente para limites de tentativa e registros. Sem dependências: também é usado pelos testes.
// X-Forwarded-For é anexado pelo proxy, então o início da lista pode ser forjado pelo cliente: vale o valor
// que o proxy de confiança acrescentou, contado do fim (TRUSTED_PROXY_HOPS = proxies à frente do app, padrão 1).
// Na Netlify e na Vercel o IP vem do cabeçalho da própria plataforma, aceito só quando o app roda nela
// (fora dela o cliente poderia enviar esse cabeçalho).
type Env = Record<string, string | undefined>;

export function clientIp(h: Headers, env: Env = process.env, fallback = "local"): string {
  const first = (v: string | null) => (v || "").split(",")[0].trim();
  if (env.NETLIFY && first(h.get("x-nf-client-connection-ip"))) return first(h.get("x-nf-client-connection-ip"));
  if (env.VERCEL && first(h.get("x-vercel-forwarded-for"))) return first(h.get("x-vercel-forwarded-for"));
  const hops = Math.max(1, parseInt(env.TRUSTED_PROXY_HOPS || "1", 10) || 1);
  const list = (h.get("x-forwarded-for") || "").split(",").map((s) => s.trim()).filter(Boolean);
  return list[Math.max(0, list.length - hops)] || (h.get("x-real-ip") || "").trim() || fallback;
}
