// Sincronização entre dispositivos: espelho local (IndexedDB) + fila de alterações feitas sem conexão.
"use client";
import { api, bus, changed, toast, OfflineError } from "./api";
import { idb } from "./idb";
import { clearNav } from "./navmem";

type Rejeicao = { at: number; status?: number; error: string };
type Op = { qid?: number; op: "create" | "patch" | "delete"; text?: string; kind?: string; client_id?: string; id?: string; fields?: Record<string, unknown>; base_version?: number; at: number; account?: string; tries?: number; next?: number; rejected?: Rejeicao };

// Regras da fila offline (outbox) — regra de negócio, não detalhe técnico:
// 1. Uma edição só sai da fila quando o servidor a aplicou (ok) ou a guardou como conflito na Caixa de entrada.
// 2. Falha transitória (rede, 5xx, 429, resposta ausente) fica na fila, com contagem de tentativas e espera crescente.
// 3. Falha permanente (4xx de validação, limite do plano, item inexistente) vai para "não aplicadas" no próprio IndexedDB,
//    com a edição inteira preservada, até o usuário reenviar ou descartar. Nada é descartado em silêncio.
// 4. Toda operação carrega a conta que a criou: só é enviada quando a sessão atual é dessa conta. Sem isso, o que uma conta
//    enfileirou sem conexão seria enviado pela próxima conta que entrasse no mesmo navegador (a sessão pode expirar sozinha).
// 5. Pendências de OUTRA conta ficam guardadas (nunca enviadas, invisíveis) por até 14 dias, para o dono não perder o trabalho;
//    depois disso são apagadas. As da conta atual que passam de 14 dias não se aplicam mais ao estado da biblioteca: vão para "não aplicadas".
const PENDENTE_VALIDADE = 14 * 24 * 60 * 60 * 1000;
const LOTE_OPS = 500; // teto aceito pelo servidor em cada sync/push
const LOTE_BYTES = 1_000_000; // o servidor lê até 5 MB por pedido; lotes menores evitam 413 com anotações grandes
const ESPERA = [30_000, 120_000, 600_000, 1_800_000, 7_200_000];

export async function contaLocal() {
  return (await idb.meta.get<string>("account")) || null;
}

/** Zera o espelho legível e, por padrão, também a fila e os "não aplicadas". Chamado ao sair (com o usuário ciente do que será
 *  descartado) e ao detectar troca de conta; neste caso `soEspelho` mantém a fila do dono anterior (regra 5). */
export async function limparLocal(opts: { soEspelho?: boolean } = {}) {
  for (const s of ["items", "collections", "projects", "prompts"] as const) await idb.clear(s);
  if (!opts.soEspelho) await idb.clear("outbox");
  await idb.meta.set("since", null);
  await idb.meta.set("cursor", null);
  await idb.meta.set("collectionItems", []);
  await idb.meta.set("account", null);
  try { localStorage.removeItem("lb.recent-searches"); } catch { /* sem armazenamento */ }
  bus.emit("outbox");
}

let syncing = false;

type Pagina = { account?: string; now: string; items: Record<string, unknown>[]; collections: Record<string, unknown>[]; projects: Record<string, unknown>[]; prompts: Record<string, unknown>[]; collectionItems: { collection_id: string; item_id: string }[]; has_more?: boolean; next?: string | null; links_next?: string | null };
type Retomada = { account: string; since: string; now: string; next: string };

// Margem de segurança ao avançar o `since`: uma transação lenta no servidor grava updated_at do início dela, que pode ser
// anterior ao `now` já devolvido. Rebuscar alguns segundos é inofensivo (gravação por id é idempotente) e evita perder essa linha.
const SOBREPOSICAO = 10_000;
const POR_PAGINA = 1000;
const MAX_PAGINAS = 2000;

/** Baixa o que mudou no servidor, em páginas por cursor, até esgotar. O `since` só avança quando TODAS as páginas chegaram;
 *  se a conexão cair no meio, o cursor fica salvo e a próxima sincronização continua dali — sem truncar em silêncio. */
export async function syncDown() {
  if (syncing || !navigator.onLine) return;
  syncing = true;
  try {
    const retomada = await idb.meta.get<Retomada | null>("cursor");
    let since = (await idb.meta.get<string>("since")) || "1970-01-01T00:00:00Z";
    let agora: string | null = null;
    let next: string | null = null;
    if (retomada && retomada.since === since && retomada.account === (await idb.meta.get<string>("account"))) {
      agora = retomada.now;
      next = retomada.next;
    }
    const links: { collection_id: string; item_id: string }[] = [];
    let linksNext: string | null = null;
    let linksFeitos = false;
    let fim = false;
    let baixados = 0;
    for (let n = 0; n < MAX_PAGINAS && !fim; n++) {
      const q: string = `sync?since=${encodeURIComponent(since)}&limit=${POR_PAGINA}${next ? `&cursor=${next}` : ""}${linksFeitos ? "&links=none" : linksNext ? `&links_after=${encodeURIComponent(linksNext)}` : ""}`;
      const d: Pagina = await api<Pagina>(q);
      // Conta diferente da que o espelho guarda: o aparelho trocou de usuário. Apaga o espelho legível antes de escrever qualquer
      // coisa da nova conta. A fila de quem saiu fica guardada (nunca é enviada pela conta nova; ver regras no topo).
      const anterior = await idb.meta.get<string>("account");
      if (d.account && anterior && anterior !== d.account) {
        await limparLocal({ soEspelho: true });
        since = "1970-01-01T00:00:00Z";
        agora = null;
        next = null;
        linksNext = null;
        linksFeitos = false;
        links.length = 0;
        n = -1;
        await idb.meta.set("account", d.account);
        bus.emit("outbox"); // a contagem de pendências passa a ser só a da conta nova
        continue;
      }
      if (d.account) await idb.meta.set("account", d.account);
      agora ??= d.now;
      const alive = (l: Record<string, unknown>[]) => l.filter((x) => !x.deleted_at);
      await idb.bulkPut("items", alive(d.items));
      for (const x of d.items.filter((x) => x.deleted_at)) await idb.del("items", x.id as string);
      await idb.bulkPut("collections", alive(d.collections));
      for (const x of d.collections.filter((x) => x.deleted_at)) await idb.del("collections", x.id as string);
      await idb.bulkPut("projects", alive(d.projects));
      await idb.bulkPut("prompts", alive(d.prompts));
      links.push(...d.collectionItems);
      baixados += d.items.length;
      if (d.has_more && d.next === next && d.links_next === linksNext) throw new Error("sync sem progresso");
      next = d.next ?? next;
      linksNext = d.links_next ?? null;
      if (!linksNext) linksFeitos = true;
      fim = !d.has_more;
      if (!fim && next && d.account) await idb.meta.set("cursor", { account: d.account, since, now: agora ?? d.now, next } satisfies Retomada);
    }
    if (!fim) throw new Error("sync incompleto");
    await idb.meta.set("collectionItems", links);
    await idb.meta.set("since", new Date(Math.max(Date.parse(since) || 0, Date.parse(agora!) - SOBREPOSICAO)).toISOString());
    await idb.meta.set("cursor", null);
    await idb.meta.set("lastSync", new Date().toISOString());
    if (baixados > POR_PAGINA) toast(`${baixados} referências sincronizadas neste aparelho.`);
    bus.emit("synced");
  } catch {
    /* sem conexão ou interrompida: o cursor salvo faz a próxima tentativa continuar de onde parou */
  } finally {
    syncing = false;
  }
}

const dona = (o: Op, conta: string | null) => !o.account || !conta || o.account === conta;

/** Pendências a enviar da conta atual (as "não aplicadas" e as de outras contas não contam). */
export async function outboxCount() {
  const conta = await contaLocal();
  return (await idb.all<Op>("outbox")).filter((o) => !o.rejected && dona(o, conta)).length;
}

/** Alterações que o servidor recusou de forma permanente: ficam guardadas, inteiras, até o usuário decidir. */
export async function naoAplicadas() {
  const conta = await contaLocal();
  return (await idb.all<Op>("outbox")).filter((o) => o.rejected && dona(o, conta)).sort((a, b) => a.at - b.at);
}
export async function reenviarNaoAplicada(qid: number) {
  const o = await idb.get<Op>("outbox", qid);
  if (!o) return;
  await idb.put("outbox", { ...o, rejected: undefined, tries: 0, next: undefined });
  bus.emit("outbox");
  await flushOutbox();
}
export async function descartarNaoAplicada(qid: number) {
  await idb.del("outbox", qid);
  bus.emit("outbox");
}

/** Antes de Sair: tenta enviar o que está na fila; se sobrar trabalho não enviado (ou recusado), pede confirmação explícita.
 *  Sair nunca descarta alteração em silêncio. `confirmar` vem da tela (evita dependência circular com a interface). */
export async function prepararSaida(confirmar: (titulo: string, o: { detail: string; confirm: string; danger: boolean }) => Promise<boolean>) {
  await flushOutbox();
  const n = (await outboxCount()) + (await naoAplicadas()).length;
  if (!n) return true;
  return confirmar("Há alterações que ainda não foram enviadas", { detail: `${n} alteração(ões) feitas neste aparelho não chegaram ao servidor e serão apagadas se você sair agora.`, confirm: "Sair e descartar", danger: true });
}

/** Depois do logout no servidor: apaga o espelho e a fila da conta que está saindo. A fila de outra conta (regra 5) não é tocada. */
export async function sairDoAparelho() {
  clearNav();
  const conta = await contaLocal();
  for (const o of await idb.all<Op>("outbox")) if (dona(o, conta)) await idb.del("outbox", o.qid!);
  await limparLocal({ soEspelho: true });
}

export async function enqueueOp(op: Omit<Op, "at">) {
  await idb.put("outbox", { ...op, at: Date.now(), tries: 0, account: (await contaLocal()) || undefined });
  bus.emit("outbox");
}

const permanente = (status?: number) => status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429;
const espera = (tries: number) => ESPERA[Math.min(tries, ESPERA.length) - 1] ?? ESPERA[0];

let flushing = false;
/** Envia a fila. `auto` (reconexão/temporizador) respeita a espera entre tentativas; o botão "Enviar agora" não. */
export async function flushOutbox(opts: { auto?: boolean } = {}) {
  if (flushing || !navigator.onLine) return;
  flushing = true;
  try {
    const todas = (await idb.all<Op>("outbox")).sort((a, b) => a.at - b.at);
    if (!todas.length) return;
    // A conta de verdade é a da sessão, não a do espelho: o espelho ainda pode ser de quem saiu antes (sessão expirada, troca de usuário).
    let sessao: string;
    try {
      sessao = (await api<{ user: { id: string } }>("auth/me")).user.id;
    } catch {
      return;
    }
    const agora = Date.now();
    const alheias = todas.filter((o) => o.account && o.account !== sessao);
    for (const o of alheias.filter((o) => agora - o.at > PENDENTE_VALIDADE)) await idb.del("outbox", o.qid!); // regra 5
    const proprias = todas.filter((o) => !alheias.includes(o));
    // Vencidas: não se aplicam mais ao estado atual da biblioteca e surpreenderiam o usuário semanas depois; ficam em "não aplicadas".
    const vencidas = proprias.filter((o) => !o.rejected && agora - o.at > PENDENTE_VALIDADE);
    for (const o of vencidas) await idb.put("outbox", { ...o, rejected: { at: agora, error: "Pendente há mais de 14 dias; confira antes de reenviar." } });
    if (vencidas.length) toast(`${vencidas.length} alteração(ões) pendente(s) de mais de 14 dias foram guardadas em Configurações > Sincronização para você conferir.`, { error: true });
    const fila = proprias.filter((o) => !o.rejected && !vencidas.includes(o) && (!opts.auto || !o.next || o.next <= agora));
    if (vencidas.length) bus.emit("outbox");
    if (!fila.length) return;

    let ok = 0, conflitos = 0, recusadas = 0;
    const porQid = new Map(fila.map((o) => [o.qid!, o]));
    // Lotes de até 500 operações e ~1 MB, sempre na ordem em que o usuário fez as alterações.
    const lotes: Op[][] = [];
    let atual: Op[] = [], bytes = 0;
    for (const o of fila) {
      const t = JSON.stringify(o).length;
      if (atual.length && (atual.length >= LOTE_OPS || bytes + t > LOTE_BYTES)) { lotes.push(atual); atual = []; bytes = 0; }
      atual.push(o);
      bytes += t;
    }
    if (atual.length) lotes.push(atual);

    for (const lote of lotes) {
      const ops = lote.map(({ qid, op, text, kind, client_id, id, fields, base_version }) => ({ qid, op, text, kind, client_id, id, fields, base_version }));
      let resp: { results: { qid?: number; ok: boolean; conflict?: boolean; status?: number; error?: string; version?: number; blocked?: number }[] };
      try {
        resp = await api("sync/push", { body: { ops } });
      } catch (e) {
        // Sem resposta (rede, 5xx, 429): nada foi confirmado, tudo continua na fila e será reenviado com a mesma qid/client_id (idempotente).
        for (const o of lote) await idb.put("outbox", { ...o, tries: (o.tries || 0) + 1, next: Date.now() + espera((o.tries || 0) + 1) });
        if (!(e instanceof OfflineError)) toast((e as Error).message, { error: true });
        break;
      }
      const res = new Map(resp.results.map((r, i) => [r.qid ?? lote[i]?.qid, r]));
      for (const o of lote) {
        const r = res.get(o.qid!);
        if (!r) continue; // sem resultado para esta operação: continua na fila, intacta
        if (r.ok && !r.blocked) {
          ok++;
          await idb.del("outbox", o.qid!);
          // Edições seguintes do mesmo item que partiram da mesma versão-base são continuação desta: seguem da versão nova.
          if (o.op === "patch" && r.version != null && o.base_version != null)
            for (const p of porQid.values())
              if (p !== o && p.op === "patch" && p.id === o.id && p.base_version === o.base_version && !res.has(p.qid!)) {
                p.base_version = r.version;
                await idb.put("outbox", p);
              }
        } else if (r.conflict) {
          conflitos++; // a edição está guardada no servidor (Caixa de entrada) e pode ser aplicada na resolução
          await idb.del("outbox", o.qid!);
        } else if (r.ok || permanente(r.status)) {
          recusadas++;
          await idb.put("outbox", { ...o, rejected: { at: Date.now(), status: r.status, error: r.ok ? `${r.blocked} item(ns) não couberam no limite do plano.` : r.error || "Alteração recusada pelo servidor." } });
        } else {
          await idb.put("outbox", { ...o, tries: (o.tries || 0) + 1, next: Date.now() + espera((o.tries || 0) + 1) });
        }
      }
      if (resp.results.length < lote.length) break;
    }
    if (ok) toast(`${ok} alteração(ões) feitas sem conexão foram sincronizadas.`);
    if (conflitos) toast(`${conflitos} conflito(s) de sincronização — veja a Caixa de entrada.`, { error: true });
    if (recusadas) toast(`${recusadas} alteração(ões) não puderam ser aplicadas e ficaram guardadas em Configurações > Sincronização.`, { error: true });
    bus.emit("outbox");
    bus.emit("jobs");
    changed();
    await syncDown();
  } catch {
    /* falha local inesperada (ex.: IndexedDB indisponível): o que já estava na fila continua nela; o próximo ciclo tenta de novo */
  } finally {
    flushing = false;
  }
}

// Salva um link/mensagem: online → API; offline → fila local.
export async function saveText(text: string, extra: { kind?: "note"; collection_id?: string; project_id?: string; source?: string; intent?: string } = {}) {
  const client_id = crypto.randomUUID();
  if (navigator.onLine) {
    try {
      const r = await api<{ created: unknown[]; duplicates: { existingSeq: number }[]; invalid: string[]; blocked?: string[] }>("items", { body: { text, client_id, ...extra } });
      bus.emit("jobs");
      changed();
      return { queued: false, ...r };
    } catch (e) {
      if (!(e instanceof OfflineError)) throw e;
    }
  }
  await enqueueOp({ op: "create", text, kind: extra.kind, client_id });
  return { queued: true, created: [], duplicates: [], invalid: [], blocked: [] as string[] };
}

export type ShareResult = {
  queued: boolean;
  saved: number;
  duplicates: number;
  invalid: string[];
  blocked: string[];
  item: { id: string; seq: number; title: string | null; url: string | null; duplicate: boolean } | null;
  message: string;
  app_url?: string;
};

// Captura por compartilhamento: com rede vai pelo endpoint único; sem rede entra na fila local.
// Offline a anotação viaja na mesma linha do endereço, que é como o leitor de texto livre a preserva.
export async function shareCapture(body: { url?: string; text?: string; title?: string; note?: string; collection_id?: string; channel?: string; received_at?: string }): Promise<ShareResult> {
  const client_id = crypto.randomUUID();
  if (navigator.onLine) {
    try {
      const r = await api<Omit<ShareResult, "queued">>("capture/share", { body: { ...body, client_id } });
      bus.emit("jobs");
      changed();
      return { queued: false, ...r };
    } catch (e) {
      if (!(e instanceof OfflineError)) throw e;
    }
  }
  const head = [body.url, body.title].filter(Boolean).join(" ");
  const text = [[head, body.note].filter(Boolean).join(" — "), body.text].filter(Boolean).join("\n");
  await enqueueOp({ op: "create", text, client_id });
  return { queued: true, saved: 0, duplicates: 0, invalid: [], blocked: [], item: null, message: "" };
}

export async function patchOffline(id: string, fields: Record<string, unknown>, base_version?: number) {
  await enqueueOp({ op: "patch", id, fields, base_version });
  const cur = await idb.get<Record<string, unknown>>("items", id);
  if (cur) await idb.put("items", { ...cur, ...fields });
}

let started = false;
export function startSync() {
  if (started || typeof window === "undefined") return;
  started = true;
  window.addEventListener("online", () => flushOutbox({ auto: true }).then(syncDown));
  document.addEventListener("visibilitychange", () => !document.hidden && syncDown());
  setInterval(() => !document.hidden && flushOutbox({ auto: true }).then(syncDown), 120000);
  bus.on("changed", () => setTimeout(syncDown, 1500));
  flushOutbox({ auto: true }).then(syncDown);
}
