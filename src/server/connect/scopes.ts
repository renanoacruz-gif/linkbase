// Modelo de permissões do LinkBase Connect.
// `captura` e `analise` são as permissões legadas (extensão e assistente) e continuam com o mesmo alcance.
// As demais são granulares. Nada destrutivo é concedível por token: exclusão só pela sessão do dono.

export type ScopeInfo = { risk: "baixo" | "medio" | "alto"; summary: string; legacy?: boolean };

/** Permissões que um token pode receber hoje. */
export const GRANTABLE_SCOPES = {
  captura: { risk: "baixo", legacy: true, summary: "Salvar links e páginas (extensão do navegador, compartilhamento)." },
  analise: { risk: "medio", legacy: true, summary: "Gravar análises e imagens em registros próprios (assistente de IA)." },
  "links:read": { risk: "medio", summary: "Ler fichas da biblioteca." },
  "links:write": { risk: "baixo", summary: "Salvar links e acrescentar tags, categorias e status. Não apaga nem sobrescreve texto." },
  "categories:read": { risk: "baixo", summary: "Listar categorias e contagens." },
  "tags:read": { risk: "baixo", summary: "Listar tags e contagens." },
  "library:search": { risk: "medio", summary: "Buscar na biblioteca." },
  "library:export": { risk: "alto", summary: "Exportar a biblioteca (Markdown, CSV, Obsidian). Só com concessão explícita." },
} as const satisfies Record<string, ScopeInfo>;

/** Reservadas no desenho, não concedíveis: não existe código que as honre. */
export const RESERVED_SCOPES = ["links:delete", "categories:write", "tags:write", "webhooks:manage", "integrations:manage"] as const;

export type GrantableScope = keyof typeof GRANTABLE_SCOPES;
export const SCOPE_LIST = Object.keys(GRANTABLE_SCOPES) as GrantableScope[];

/** Alcance já existente das permissões legadas, para os tokens atuais continuarem funcionando sem ganhar poder. */
const IMPLIES: Partial<Record<GrantableScope, readonly GrantableScope[]>> = {
  captura: ["links:write"],
};

export function hasScope(held: readonly string[] | undefined, need: string): boolean {
  if (!held?.length) return false;
  if (held.includes(need)) return true;
  return held.some((h) => IMPLIES[h as GrantableScope]?.includes(need as GrantableScope));
}

/** Tokens só com `captura` seguem livres em qualquer plano; qualquer outra permissão é de API e exige plano com `api_token`. */
export const needsPaidApi = (scopes: readonly string[]) => scopes.some((s) => s !== "captura");
