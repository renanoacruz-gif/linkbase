// LB_UNSAFE_ALLOW_PRIVATE_NETWORK desliga a proteção contra SSRF e existe só para os testes alcançarem as fixtures locais.
// Só vale quando o banco também é local; em qualquer outro ambiente a flag é ignorada, e a proteção continua ligada.
// Sem dependências: também é usado pelos testes.
type Env = Record<string, string | undefined>;
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "::1", "[::1]"];

export function unsafeNetwork(env: Env): { on: boolean; msg?: string } {
  if (env.LB_UNSAFE_ALLOW_PRIVATE_NETWORK !== "true") return { on: false };
  let host = "";
  try { host = new URL(env.DATABASE_URL || "").hostname; } catch { /* sem banco válido: não é local */ }
  if (LOCAL_HOSTS.includes(host)) return { on: true, msg: "[LinkBase] ATENÇÃO: LB_UNSAFE_ALLOW_PRIVATE_NETWORK=true — proteção contra SSRF desativada. Use somente em testes." };
  return { on: false, msg: "[LinkBase] LB_UNSAFE_ALLOW_PRIVATE_NETWORK=true foi IGNORADA: só vale com banco local (DATABASE_URL em 127.0.0.1 ou localhost). A proteção contra SSRF continua ligada. Remova a variável deste ambiente." };
}
