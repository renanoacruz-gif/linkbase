// Registro de integrações. A fonte da verdade do que existe, em que estado e com que prova.
import { OBSIDIAN_MANIFEST } from "./obsidian";
import { CATALOG_STATUS, type IntegrationManifest } from "./contracts";

export const REST_V1_ID = "rest-api-v1";

const base = { version: "1.0.0", gated: false } as const;

export const MANIFESTS: IntegrationManifest[] = [
  // ---- já em produção antes do Connect (mantidos como estão) ----
  { ...base, id: "extensao-navegador", name: "Extensão Chrome/Edge", direction: "entrada", transports: ["extension", "rest"], capabilities: ["capture"], scopes: ["captura"], status: "disponivel",
    summary: "Salva a aba atual com o texto lido no navegador, prints e destaques.", evidence: ["tests/extension.spec.ts"],
    limitations: ["Instalação em modo desenvolvedor; publicação na Chrome Web Store pendente."], docs: "docs/LOJA-CHROME.md" },
  { ...base, id: "assistente-analise", name: "API do assistente (análises e imagens)", direction: "entrada", transports: ["rest"], capabilities: ["capture", "import"], scopes: ["analise"], status: "disponivel",
    summary: "Um assistente grava análises e imagens em registros da própria conta.", evidence: ["tests/assistant-api.spec.ts"], docs: "docs/API-ASSISTENTE.md" },
  { ...base, id: "importacao-arquivos", name: "Importação de arquivos", direction: "entrada", transports: ["file"], capabilities: ["import"], scopes: [], status: "disponivel",
    summary: "WhatsApp exportado, favoritos HTML, CSV, JSON, Markdown, TXT e PDF.", evidence: ["tests/e2e.spec.ts"], docs: "docs/USO.md" },
  { ...base, id: "exportacao-completa", name: "Exportação e restauração (sessão)", direction: "saida", transports: ["file"], capabilities: ["export"], scopes: [], status: "disponivel",
    summary: "JSON, CSV, favoritos HTML e Markdown, só pelo navegador logado.", evidence: ["tests/e2e.spec.ts"] },
  { ...base, id: "compartilhar-android", name: "Compartilhar (Android, PWA instalado)", direction: "entrada", transports: ["share"], capabilities: ["capture"], scopes: [], status: "experimental",
    summary: "Web Share Target por POST, interceptado pelo service worker.", evidence: ["tests/share.spec.ts"],
    limitations: ["Testado no formato do payload; falta homologar nos aparelhos reais (matriz em docs/COMPARTILHAMENTO.md)."], docs: "docs/COMPARTILHAMENTO.md" },
  { ...base, id: "atalho-iphone", name: "Atalho do iPhone", direction: "entrada", transports: ["share"], capabilities: ["capture"], scopes: [], status: "experimental",
    summary: "Atalho de duas ações, sem chave guardada no aparelho.", evidence: ["tests/share.spec.ts"],
    limitations: ["Não foi validado no menu de compartilhamento de um iPhone real."], docs: "docs/COMPARTILHAMENTO.md" },
  // ---- Connect (desligados por padrão; ligar com LB_CONNECT_ENABLED) ----
  { id: REST_V1_ID, name: "API REST v1", version: "1.0.0", direction: "bidirecional", transports: ["rest"], capabilities: ["capture", "read", "search", "export", "import"],
    scopes: ["links:read", "links:write", "categories:read", "tags:read", "library:search", "library:export"], status: "experimental", gated: true,
    summary: "API versionada em /api/v1 com tokens de escopo, paginação, idempotência e OpenAPI.", evidence: ["tests/connect.spec.ts", "tests/connect-unit.spec.ts"],
    limitations: ["Sem exclusão e sem webhooks por decisão de segurança desta fase.", "Tokens ainda não expiram sozinhos (exige migração).", "Ainda não exposta em produção: depende de aprovação e de LB_CONNECT_ENABLED."], docs: "docs/integrations/API_REFERENCE.md" },
  OBSIDIAN_MANIFEST,
  // ---- planejadas: nenhuma tem código ----
  ...(
    [
      ["webhooks", "Webhooks assinados", "saida", ["webhook"], ["events"], "em_desenvolvimento", "Eventos com assinatura HMAC, proteção contra replay e histórico. Exige tabela nova e aprovação."],
      ["mcp-server", "Servidor MCP", "bidirecional", ["mcp"], ["tools", "search", "read", "capture"], "planejada", "Consulta e captura em linguagem natural por Claude, ChatGPT e agentes. Especificação em MCP_SPECIFICATION.md."],
      ["email-captura", "Captura por e-mail", "entrada", ["email"], ["capture"], "planejada", "Endereço individual revogável que recebe e-mails encaminhados e extrai só os links."],
      ["rss", "RSS", "entrada", ["rest"], ["import"], "planejada", "Importar links de feeds escolhidos."],
      ["obsidian-nivel2", "Obsidian — leitura e importação", "entrada", ["rest", "file"], ["capture", "read"], "planejada", "Capturar a partir do Obsidian e importar notas selecionadas."],
      ["n8n", "n8n / Make / Zapier", "bidirecional", ["rest", "webhook"], ["capture", "events"], "planejada", "Prova de conceito sobre a API v1 e os webhooks."],
    ] as const
  ).map(([id, name, direction, transports, capabilities, status, summary]): IntegrationManifest => ({
    id, name, version: "0.0.0", direction, transports: [...transports], capabilities: [...capabilities], scopes: [], status, gated: true, summary, evidence: [],
  })),
];

const byId = new Map(MANIFESTS.map((m) => [m.id, m]));
export const manifestById = (id: string) => byId.get(id);

/** Ids liberados em LB_CONNECT_ENABLED ("all" libera todos os que têm código). Vazio = nenhuma integração nova responde. */
export function enabledIds(env: string | undefined = process.env.LB_CONNECT_ENABLED): Set<string> {
  const raw = (env || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (raw.includes("all")) return new Set(MANIFESTS.filter((m) => m.status === "experimental" || m.status === "disponivel").map((m) => m.id));
  return new Set(raw);
}

export function isEnabled(id: string, env?: string): boolean {
  const m = byId.get(id);
  if (!m) return false;
  if (m.status === "planejada" || m.status === "em_desenvolvimento") return false;
  return !m.gated || enabledIds(env).has(id);
}

/** Regras de consistência do catálogo; usadas pelo teste e úteis em CI. */
export function validateCatalog(manifests: IntegrationManifest[] = MANIFESTS): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const m of manifests) {
    if (!/^[a-z0-9][a-z0-9-]{1,38}$/.test(m.id)) errors.push(`${m.id}: id inválido`);
    if (ids.has(m.id)) errors.push(`${m.id}: id repetido`);
    ids.add(m.id);
    if (!(CATALOG_STATUS as readonly string[]).includes(m.status)) errors.push(`${m.id}: status inválido`);
    if ((m.status === "disponivel" || m.status === "experimental") && !m.evidence.length) errors.push(`${m.id}: ${m.status} sem evidência`);
    if (m.status === "disponivel" && m.gated) errors.push(`${m.id}: disponível não pode estar desligada por padrão`);
    if (m.status === "disponivel" && m.limitations?.some((l) => /não foi (validado|testado)|falta homologar/i.test(l))) errors.push(`${m.id}: limitação de homologação contradiz "disponível"`);
    if ((m.status === "planejada" || m.status === "em_desenvolvimento") && m.evidence.length) errors.push(`${m.id}: planejada não pode alegar evidência`);
  }
  return errors;
}
