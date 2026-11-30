// Endereço público do app, usado nos links enviados por e-mail (confirmar e-mail, redefinir senha).
// Sem APP_URL, o endereço vem da própria plataforma quando o app roda nela; só em último caso vem do cabeçalho Host da requisição,
// que quem faz a chamada controla (o link do e-mail poderia apontar para outro domínio). Sem dependências: também é usado pelos testes.
type Env = Record<string, string | undefined>;

const clean = (u?: string) => (u || "").trim().replace(/\/+$/, "");
const isHttp = (u: string) => /^https?:\/\/[^\s/]+/i.test(u);

export function appBaseUrl(env: Env, origin: string): string {
  const own = clean(env.APP_URL);
  if (isHttp(own)) return own;
  const netlify = clean(env.URL);
  if (env.NETLIFY && isHttp(netlify)) return netlify;
  const vercel = clean(env.VERCEL_PROJECT_PRODUCTION_URL);
  if (env.VERCEL && vercel) return isHttp(vercel) ? vercel : `https://${vercel}`;
  return origin;
}
