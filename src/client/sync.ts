// Sincronização entre dispositivos: espelho local (IndexedDB) + fila de alterações feitas sem conexão.
"use client";
import { api, bus, changed, toast, OfflineError } from "./api";
import { idb } from "./idb";

type Op = { qid?: number; op: "create" | "patch" | "delete"; text?: string; kind?: string; client_id?: string; id?: string; fields?: Record<string, unknown>; base_version?: number; at: number };

let syncing = false;

export async function syncDown() {
  if (syncing || !navigator.onLine) return;
  syncing = true;
  try {
    const since = (await idb.meta.get<string>("since")) || "1970-01-01T00:00:00Z";
    const d = await api<{ now: string; items: Record<string, unknown>[]; collections: Record<string, unknown>[]; projects: Record<string, unknown>[]; prompts: Record<string, unknown>[]; collectionItems: { collection_id: string; item_id: string }[] }>(`sync?since=${encodeURIComponent(since)}`);
    const alive = (l: Record<string, unknown>[]) => l.filter((x) => !x.deleted_at);
    await idb.bulkPut("items", alive(d.items));
    for (const x of d.items.filter((x) => x.deleted_at)) await idb.del("items", x.id as string);
    await idb.bulkPut("collections", alive(d.collections));
    for (const x of d.collections.filter((x) => x.deleted_at)) await idb.del("collections", x.id as string);
    await idb.bulkPut("projects", alive(d.projects));
    await idb.bulkPut("prompts", alive(d.prompts));
    await idb.meta.set("collectionItems", d.collectionItems);
    await idb.meta.set("since", d.now);
    await idb.meta.set("lastSync", new Date().toISOString());
    bus.emit("synced");
  } catch {
    /* sem conexão: tenta depois */
  } finally {
    syncing = false;
  }
}

export async function outboxCount() {
  return (await idb.all("outbox")).length;
}

export async function enqueueOp(op: Omit<Op, "at">) {
  await idb.put("outbox", { ...op, at: Date.now() });
  bus.emit("outbox");
}

let flushing = false;
export async function flushOutbox() {
  if (flushing || !navigator.onLine) return;
  const ops = (await idb.all<Op>("outbox")).sort((a, b) => a.at - b.at);
  if (!ops.length) return;
  flushing = true;
  try {
    const { results } = await api<{ results: { ok: boolean; conflict?: boolean; error?: string }[] }>("sync/push", { body: { ops } });
    let ok = 0, conflicts = 0, failed = 0;
    for (let i = 0; i < ops.length; i++) {
      const r = results[i];
      if (r?.ok) ok++;
      else if (r?.conflict) conflicts++;
      else failed++;
      await idb.del("outbox", ops[i].qid!);
    }
    if (ok) toast(`${ok} alteração(ões) feitas sem conexão foram sincronizadas.`);
    if (conflicts) toast(`${conflicts} conflito(s) de sincronização — veja a Caixa de entrada.`, { error: true });
    if (failed) toast(`${failed} alteração(ões) não puderam ser aplicadas.`, { error: true });
    bus.emit("outbox");
    bus.emit("jobs");
    changed();
    await syncDown();
  } catch (e) {
    if (!(e instanceof OfflineError)) toast((e as Error).message, { error: true });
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
  window.addEventListener("online", () => flushOutbox().then(syncDown));
  document.addEventListener("visibilitychange", () => !document.hidden && syncDown());
  setInterval(() => !document.hidden && syncDown(), 120000);
  bus.on("changed", () => setTimeout(syncDown, 1500));
  flushOutbox().then(syncDown);
}
