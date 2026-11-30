// Serviço central de recebimento de referências compartilhadas.
//
// Um ponto só para todos os canais de entrada: o compartilhamento nativo do Android,
// o atalho do iPhone, a extensão do navegador e qualquer cliente com token de captura.
// Cada canal entrega o conteúdo de um jeito diferente — Instagram, WhatsApp e Threads
// mandam o endereço no meio de texto solto — e aqui isso é reduzido a um contrato só.
//
// A identidade do usuário NUNCA vem do payload: quem chama passa o `userId` já resolvido
// pela sessão validada ou pelo token, e o serviço não aceita nenhum campo que a altere.

import { createEntries, type Entry } from "./items";
import { parseFreeText } from "./importers";
import { normalizeUrl } from "@/lib/text";
import { ApiError } from "./http";

export const SHARE_CHANNELS = ["compartilhar", "atalho", "extensao", "manual", "api"] as const;
export type ShareChannel = (typeof SHARE_CHANNELS)[number];

/** Contrato de entrada. Tudo opcional menos o canal: cada origem preenche o que tem. */
export type ShareInput = {
  // Os quatro campos de texto chegam de aplicativos externos, então entram como `unknown`:
  // é o serviço que valida e corta, não o chamador.
  /** Endereço, quando o app que compartilhou preencheu o campo próprio. */
  url?: unknown;
  /** Texto compartilhado, que pode conter nenhum, um ou vários endereços. */
  text?: unknown;
  /** Título oferecido pelo app, quando houver. */
  title?: unknown;
  /** Anotação que o usuário digitou na tela de captura. */
  note?: unknown;
  /** Coleção escolhida na tela de captura. */
  collectionId?: string | null;
  /** Tags já normalizadas pelo chamador (API v1). */
  tags?: string[];
  /** Origem declarada pelo cliente (ex.: "n8n"); gravada em `items.source_ref`. */
  sourceRef?: string | null;
  /** Por onde a referência entrou. */
  channel: ShareChannel;
  /** Chave de idempotência: o mesmo envio repetido não cria um segundo registro. */
  idempotencyKey?: string | null;
  /** Momento em que o compartilhamento chegou ao dispositivo, que pode ser anterior ao envio (fila offline). */
  receivedAt?: Date | null;
};

export type ShareItem = { id: string; seq: number; title: string | null; url: string | null; duplicate: boolean };
export type ShareOutcome = {
  ok: true;
  saved: number;
  duplicates: number;
  invalid: string[];
  blocked: string[];
  item: ShareItem | null;
  /** Frase pronta para notificação do atalho do iPhone e para a tela de confirmação. */
  message: string;
  app_url: string;
};

const MAX_TEXT = 100_000;
const MAX_URL = 4000;

function str(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s ? s.slice(0, max) : null;
}

/**
 * Converte o que chegou em entradas de cadastro.
 *
 * Validação de protocolo: `normalizeUrl` só aceita http e https, então `javascript:`,
 * `data:` e `ftp:` são recusados aqui, antes de qualquer persistência. A normalização
 * serve apenas de chave de duplicidade — o endereço original é gravado intacto, com
 * todos os parâmetros que o conteúdo precisa para funcionar.
 */
export function shareEntries(input: ShareInput): Entry[] {
  const note = str(input.note, 20_000);
  const title = str(input.title, 300);
  const key = str(input.idempotencyKey, 80);
  const addedAt = input.receivedAt instanceof Date && !Number.isNaN(+input.receivedAt) ? input.receivedAt : undefined;

  let entries: Entry[];
  const url = str(input.url, MAX_URL);
  if (url) {
    if (!normalizeUrl(url)) throw new ApiError(400, "Endereço inválido. Use http:// ou https://.");
    entries = [{ url, title, note }];
  } else {
    const text = [str(input.text, MAX_TEXT), title].filter(Boolean).join("\n");
    if (!text) throw new ApiError(400, "Nada para salvar: envie um endereço ou um texto que contenha um.");
    entries = parseFreeText(text).entries.map((e) => ({ ...e, note: note || e.note }));
  }

  const tags = (input.tags || []).slice(0, 20);
  const sourceRef = str(input.sourceRef, 40);
  return entries.map((e) => ({
    ...e,
    ...(tags.length ? { tags: [...new Set([...(e.tags || []), ...tags])] } : {}),
    ...(sourceRef ? { source_ref: sourceRef } : {}),
    added_at: addedAt || e.added_at,
    // A chave vale por endereço: um texto com três links reenviado não duplica nenhum dos três.
    client_id: key ? `${key}:${normalizeUrl(e.url || "") || e.title || ""}`.slice(0, 120) : null,
  }));
}

/**
 * Recebe uma referência compartilhada e a grava na biblioteca de `userId`.
 *
 * `onCreated` recebe os itens novos para o chamador enfileirar a leitura da página e a
 * análise fora da resposta: a confirmação ao usuário não espera metadados nem IA.
 */
export async function receiveShare(
  userId: string,
  input: ShareInput,
  onCreated?: (ids: string[], incomplete: string[]) => void | Promise<void>,
): Promise<ShareOutcome> {
  const entries = shareEntries(input);
  const res = await createEntries(userId, entries, { source: input.channel });

  if (onCreated) {
    await onCreated(
      res.created.filter((c) => c.complete).map((c) => c.id),
      res.created.filter((c) => !c.complete).map((c) => c.id),
    );
  }

  const made = res.created[0];
  const dup = res.duplicates[0];
  const item: ShareItem | null = made
    ? { id: made.id, seq: made.seq, title: made.title, url: made.url, duplicate: false }
    : dup
      ? { id: dup.existingId, seq: dup.existingSeq, title: null, url: null, duplicate: true }
      : null;
  const message = made
    ? `Salvo no LinkBase como #${made.seq}.`
    : dup
      ? `Já estava salvo como #${dup.existingSeq}.`
      : res.blocked?.length
        ? "Limite de itens do plano atingido: nada foi salvo."
        : "Nenhum endereço encontrado no que foi compartilhado.";

  return {
    ok: true,
    saved: res.created.length,
    duplicates: res.duplicates.length,
    invalid: res.invalid,
    blocked: res.blocked || [],
    item,
    message,
    app_url: item ? `/ficha?id=${item.id}` : "/entrada",
  };
}
