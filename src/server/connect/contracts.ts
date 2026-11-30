// LinkBase Connect — contratos. Tudo que uma integração precisa declarar para existir.
// Nenhum adaptador acessa o banco: entrada passa por `receiveShare` (captura) e saída recebe linhas já lidas pelo núcleo.

export const CATALOG_STATUS = ["disponivel", "experimental", "em_desenvolvimento", "planejada"] as const;
export type CatalogStatus = (typeof CATALOG_STATUS)[number];

export type Direction = "entrada" | "saida" | "bidirecional";
export type Transport = "rest" | "file" | "uri" | "extension" | "share" | "mcp" | "webhook" | "email";
export type Capability = "capture" | "read" | "search" | "export" | "import" | "events" | "tools";

export type IntegrationManifest = {
  /** Identificador estável (minúsculas, hífen). Vai para `source_ref` e para LB_CONNECT_ENABLED. */
  id: string;
  name: string;
  version: string;
  direction: Direction;
  transports: Transport[];
  capabilities: Capability[];
  /** Permissões de token que a integração exige. */
  scopes: string[];
  /** Estado real do catálogo. "disponivel" só com evidência (arquivos de teste que existem no repositório). */
  status: CatalogStatus;
  summary: string;
  /** Arquivos de teste que provam o funcionamento. Obrigatório para "disponivel" e "experimental". */
  evidence: string[];
  /** true = desligada por padrão; só responde se o id estiver em LB_CONNECT_ENABLED. */
  gated: boolean;
  /** Limites conhecidos, pendências de homologação. Texto honesto, exibido ao usuário. */
  limitations?: string[];
  docs?: string;
};

/** Entrada normalizada: o único formato que o núcleo de captura aceita, qualquer que seja a origem. */
export type CaptureRequest = {
  url?: unknown;
  text?: unknown;
  title?: unknown;
  note?: unknown;
  tags?: string[];
  collectionId?: string | null;
  idempotencyKey?: string | null;
  /** Origem declarada (ex.: "n8n", "obsidian"). Gravada em `items.source_ref`. */
  origin?: string | null;
  receivedAt?: Date | null;
};

export interface InboundAdapter<I = unknown> {
  manifest: IntegrationManifest;
  /** Converte o formato da origem no contrato único. Não grava nada. */
  toCapture(input: I): CaptureRequest;
}

/** Linha de biblioteca já lida e filtrada pelo núcleo (nunca contém conteúdo extraído nem vetores). */
export type ExportLink = {
  id: string;
  seq: number;
  kind: string;
  url: string | null;
  title: string | null;
  summary: string | null;
  what_it_does: string | null;
  use_cases: string | null;
  how_to_use: string | null;
  content_type: string | null;
  categories: string[];
  tags: string[];
  notes: string | null;
  is_private: boolean;
  added_at: string | Date;
};

export type Artifact = { filename: string; mime: string; body: Uint8Array | string };

export interface OutboundAdapter<O = unknown> {
  manifest: IntegrationManifest;
  render(links: ExportLink[], options: O): Artifact;
}

export type ConnectEvent<T = Record<string, unknown>> = {
  id: string;
  type: EventType;
  version: 1;
  occurred_at: string;
  /** Interno: o roteador de entrega usa para isolar usuários. Nunca vai no corpo entregue a terceiros. */
  user_id: string;
  data: T;
};

export const EVENT_TYPES = [
  "link.created", "link.updated", "link.archived", "link.classified", "link.duplicate_detected",
  "import.completed", "export.completed", "integration.connected", "integration.disconnected", "integration.failed",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];
