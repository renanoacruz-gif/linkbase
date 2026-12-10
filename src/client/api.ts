"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { idb, esvaziarEspelho } from "./idb";

// ---------- Barramento de eventos ----------
type Listener = (payload?: unknown) => void;
const listeners = new Map<string, Set<Listener>>();
export const bus = {
  on(ev: string, fn: Listener) {
    (listeners.get(ev) ?? listeners.set(ev, new Set()).get(ev)!).add(fn);
    return () => {
      listeners.get(ev)?.delete(fn);
    };
  },
  emit(ev: string, payload?: unknown) {
    listeners.get(ev)?.forEach((fn) => fn(payload));
  },
};
export const toast = (msg: string, opts: { error?: boolean; action?: { label: string; run: () => void } } = {}) => bus.emit("toast", { msg, ...opts, id: Math.random() });
export const changed = (scope = "all") => bus.emit("changed", scope);

// ---------- HTTP ----------
export class HttpError extends Error {
  constructor(public status: number, message: string, public data?: unknown) {
    super(message);
  }
}
export class OfflineError extends Error {}

// Estado da conexão com o servidor: "slow" = pedido demorando (servidor acordando); "unreachable" = há internet, mas o servidor não responde (ex.: rede bloqueando o site).
export type Conn = "ok" | "slow" | "unreachable";
let conn: Conn = "ok";
let pending = 0;
const connSubs = new Set<() => void>();
const setConn = (c: Conn) => {
  if (c === conn) return;
  conn = c;
  connSubs.forEach((f) => f());
};
export const useConn = () =>
  useSyncExternalStore(
    (cb) => {
      connSubs.add(cb);
      return () => {
        connSubs.delete(cb);
      };
    },
    () => conn,
    () => "ok" as Conn,
  );
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function api<T = Record<string, unknown>>(path: string, opts: { method?: string; body?: unknown; form?: FormData; signal?: AbortSignal } = {}): Promise<T> {
  const method = opts.method || (opts.body || opts.form ? "POST" : "GET");
  const retry = method === "GET"; // só leitura repete sozinha; escrita nunca (evita duplicar)
  const send = () =>
    fetch(`/api/${path}`, {
      method,
      headers: opts.form ? undefined : opts.body !== undefined ? { "content-type": "application/json" } : undefined,
      body: opts.form || (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
      signal: opts.signal,
      credentials: "same-origin",
    });
  let res: Response;
  pending++;
  const slow = setTimeout(() => {
    if (conn === "ok") setConn("slow");
  }, 4000);
  try {
    try {
      res = await send();
    } catch (e) {
      if ((e as Error).name === "AbortError" || !retry || (typeof navigator !== "undefined" && !navigator.onLine)) throw e;
      await wait(1500);
      res = await send();
    }
    if (retry && [502, 503, 504].includes(res.status)) {
      await wait(2000);
      res = await send();
    }
    setConn("ok");
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    setConn(typeof navigator !== "undefined" && !navigator.onLine ? "ok" : "unreachable");
    throw new OfflineError("Sem conexão com o servidor.");
  } finally {
    clearTimeout(slow);
    pending--;
    if (conn === "slow" && pending === 0) setConn("ok");
  }
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  if (res.status === 401 && !path.startsWith("auth/")) {
    await esvaziarEspelho().catch(() => {});
    if (typeof location !== "undefined" && !location.pathname.startsWith("/login")) location.href = location.pathname === "/" ? "/" : `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
  }
  if (!res.ok) throw new HttpError(res.status, data?.error || `Erro ${res.status}`, data?.data);
  return data as T;
}

// ---------- Conectividade ----------
function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}
export const useOnline = () => useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);

// ---------- Dados com revalidação ----------
const cache = new Map<string, unknown>();

export function useApi<T = Record<string, unknown>>(path: string | null, opts: { offline?: () => Promise<T | undefined>; scope?: string } = {}) {
  const [data, setData] = useState<T | undefined>(() => (path ? (cache.get(path) as T) : undefined));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path && !cache.has(path));
  const [fromCache, setFromCache] = useState(false);
  const offlineRef = useRef(opts.offline);
  offlineRef.current = opts.offline;
  const load = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      const d = await api<T>(path);
      cache.set(path, d);
      setData(d);
      setError(null);
      setFromCache(false);
    } catch (e) {
      if (e instanceof OfflineError && offlineRef.current) {
        const local = await offlineRef.current();
        if (local !== undefined) {
          setData(local);
          setFromCache(true);
          setError(null);
        } else setError(e.message);
      } else if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    if (path && cache.has(path)) setData(cache.get(path) as T);
    load();
  }, [load, path]);
  useEffect(() => bus.on("changed", (scope) => (!opts.scope || scope === "all" || scope === opts.scope) && load()), [load, opts.scope]);
  return { data, error, loading, reload: load, fromCache, setData };
}

// ---------- Fila de processamento ----------
export type JobStatus = { queued: number; running: number; errors: number; done_recent: number };

export function useJobs() {
  const [s, setS] = useState<JobStatus | null>(null);
  useEffect(() => {
    let stop = false;
    let lastActive = 0;
    let kick = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const st = await api<JobStatus>("jobs/status");
        if (stop) return;
        setS(st);
        const active = st.queued + st.running;
        if (lastActive && active < lastActive) changed("items");
        if (!active && lastActive) changed("all");
        lastActive = active;
        // Em serverless o próprio app aciona o processamento (o servidor ignora se já estiver ocupado).
        if (st.queued > 0 && Date.now() - kick > 6000) {
          kick = Date.now();
          api("jobs/run", { method: "POST" }).catch(() => {});
        }
        timer = setTimeout(tick, active ? 2500 : document.hidden ? 60000 : 15000);
      } catch {
        timer = setTimeout(tick, 20000);
      }
    };
    tick();
    const off = bus.on("jobs", () => {
      clearTimeout(timer);
      setTimeout(tick, 600);
    });
    return () => {
      stop = true;
      clearTimeout(timer);
      off();
    };
  }, []);
  return s;
}

// ---------- Busca local (offline) ----------
const fold = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export async function localSearch(q: string, limit = 40) {
  const items = (await idb.all("items")).filter((i) => !i.deleted_at);
  const terms = fold(q).split(/[^a-z0-9]+/).filter((t) => t.length > 1);
  if (!terms.length) return items.sort((a, b) => String(b.added_at).localeCompare(String(a.added_at))).slice(0, limit);
  return items
    .map((i) => {
      const title = fold(i.title), tags = fold(((i.tags as string[]) || []).join(" ")), body = fold([i.summary, i.what_it_does, i.url, i.notes].join(" "));
      let score = 0;
      const reasons: string[] = [];
      for (const t of terms) {
        if (title.includes(t)) { score += 3; reasons.push(`título: ${t}`); }
        else if (tags.includes(t)) { score += 2; reasons.push(`tag: ${t}`); }
        else if (body.includes(t)) score += 1;
      }
      return { ...i, score, reasons: reasons.length ? reasons : ["encontrado no resumo (offline)"] };
    })
    .filter((i) => i.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
