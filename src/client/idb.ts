// IndexedDB mínimo: espelho local para consulta offline e fila de envio.
"use client";

const DB = "linkbase";
const VERSION = 2;
export const STORES = ["items", "collections", "projects", "prompts", "outbox", "meta"] as const;
type Store = (typeof STORES)[number];

let dbp: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("IndexedDB indisponível"));
  return (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: s === "meta" ? "key" : s === "outbox" ? "qid" : "id", autoIncrement: s === "outbox" });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}

function tx<T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((res, rej) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        t.oncomplete = () => res(req ? (req as IDBRequest<T>).result : (undefined as T));
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error);
      }),
  );
}

export const idb = {
  all: <T = Record<string, unknown>>(s: Store) => tx<T[]>(s, "readonly", (st) => st.getAll() as IDBRequest<T[]>).catch(() => [] as T[]),
  get: <T = Record<string, unknown>>(s: Store, key: IDBValidKey) => tx<T>(s, "readonly", (st) => st.get(key) as IDBRequest<T>).catch(() => undefined),
  put: (s: Store, v: unknown) => tx(s, "readwrite", (st) => st.put(v)),
  bulkPut: (s: Store, list: unknown[]) =>
    list.length
      ? tx(s, "readwrite", (st) => {
          for (const v of list) st.put(v);
        })
      : Promise.resolve(),
  del: (s: Store, key: IDBValidKey) => tx(s, "readwrite", (st) => st.delete(key)),
  clear: (s: Store) => tx(s, "readwrite", (st) => st.clear()),
  meta: {
    get: async <T = unknown>(key: string) => ((await idb.get<{ key: string; value: T }>("meta", key)) || undefined)?.value,
    set: (key: string, value: unknown) => idb.put("meta", { key, value }),
  },
};

/** Sessão recusada pelo servidor (401 fora de /auth): apaga só o que quem pegar o aparelho conseguiria ler — itens, coleções,
 *  projetos, prompts e marcadores de sincronização. A fila de envio e a conta dona (`account`) ficam: são trabalho do usuário
 *  que ainda não chegou ao servidor e só serão enviados quando a MESMA conta voltar a entrar (ver regras em sync.ts).
 *  Sem rede nunca há 401, então o uso offline legítimo não é afetado. */
export async function esvaziarEspelho() {
  for (const st of ["items", "collections", "projects", "prompts"] as const) await idb.clear(st);
  for (const k of ["since", "cursor", "lastSync"]) await idb.meta.set(k, null);
  await idb.meta.set("collectionItems", []);
}
