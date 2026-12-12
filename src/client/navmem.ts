// Memória de navegação da sessão: filtros da Biblioteca e de onde a Ficha foi aberta.
// Só caminhos do app; sem conteúdo de itens. Fica em sessionStorage (some ao fechar a aba) e é apagada ao sair do aparelho.
export type NavMem = { bib?: string; last?: string };
const KEY = "lb.nav";

export function readNav(): NavMem {
  try {
    const m = JSON.parse(sessionStorage.getItem(KEY) || "{}");
    return { bib: typeof m.bib === "string" ? m.bib : undefined, last: typeof m.last === "string" ? m.last : undefined };
  } catch {
    return {};
  }
}

/** Registra a tela atual (a Ficha não conta: ela é o destino, não a origem). */
export function rememberNav(path: string, qs: string): NavMem {
  const m = readNav();
  if (path.startsWith("/ficha")) return m;
  const full = path + (qs ? "?" + qs : "");
  m.last = full;
  // Só a Biblioteca guarda a query: filtros são só visão; Buscar/Assistente refariam busca/pergunta sozinhos.
  if (path === "/biblioteca") m.bib = full;
  try { sessionStorage.setItem(KEY, JSON.stringify(m)); } catch { /* storage indisponível: segue sem memória */ }
  return m;
}

export function clearNav() {
  try { sessionStorage.removeItem(KEY); } catch { /* idem */ }
}

/** Voltar da Ficha: com origem dentro do app, volta no histórico; sem origem (link direto), vai à Biblioteca. */
export function voltarDaFicha(router: { back: () => void; push: (h: string) => void }) {
  if (readNav().last) router.back();
  else router.push("/biblioteca");
}
