// Endereços de push aceitos. O servidor envia um POST a cada endpoint inscrito: sem esta lista, um usuário
// poderia apontar para um host interno (SSRF cego). Só os serviços de push dos navegadores: Chrome, Edge,
// Firefox e Safari. Sem dependências: também é usado pelos testes.
const PUSH_HOSTS = ["fcm.googleapis.com", "push.services.mozilla.com", "notify.windows.com", "push.apple.com"];

export function isPushEndpoint(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
  const host = u.hostname.toLowerCase();
  return PUSH_HOSTS.some((d) => host === d || host.endsWith("." + d));
}
