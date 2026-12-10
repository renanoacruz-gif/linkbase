"use client";
// Lista paginada com "carregar mais": acrescenta páginas (sem refazer as anteriores), sem duplicar itens.
// A página seguinte vem por `next_cursor` (estável quando itens entram/saem) ou, na busca, por `next_offset`.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, bus, OfflineError } from "./api";

export type PageResp<T> = { items: T[]; total: number; has_more?: boolean; next_cursor?: string | null; next_offset?: number | null; capped?: boolean; intent?: { hints: string[] }; semantic?: boolean };
type Next = { cursor?: string; offset?: number } | null;
type State<T> = { items: T[]; total: number; next: Next; meta: Pick<PageResp<T>, "capped" | "intent" | "semantic">; fromCache: boolean };

const SERVER_MAX = 200; // teto do servidor por página (ver MAX_PAGE em routes.ts)
const REFRESH_CAP = 1000; // ao revalidar, no máximo isto é rebuscado; o restante volta a ser "carregar mais"
const cache = new Map<string, State<{ id: string }>>();
const nextOf = (r: PageResp<unknown>): Next => (r.next_cursor ? { cursor: r.next_cursor } : r.next_offset != null ? { offset: r.next_offset } : null);
const merge = <T extends { id: string }>(a: T[], b: T[]) => {
  const seen = new Set(a.map((x) => x.id));
  return [...a, ...b.filter((x) => !seen.has(x.id))];
};

export function usePagedList<T extends { id: string }>(base: string | null, opts: { pageSize?: number; scope?: string; offline?: () => Promise<T[] | undefined> } = {}) {
  const pageSize = opts.pageSize || 80;
  const [st, setSt] = useState<State<T> | undefined>(() => (base ? (cache.get(base) as State<T> | undefined) : undefined));
  const [loading, setLoading] = useState(!!base && !cache.has(base));
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const gen = useRef(0);
  const busy = useRef(false);
  const offlineAll = useRef<T[] | null>(null);
  const stRef = useRef(st);
  stRef.current = st;
  const offlineRef = useRef(opts.offline);
  offlineRef.current = opts.offline;
  const url = useCallback((limit: number, n: Next) => `${base}${base!.includes("?") ? "&" : "?"}limit=${limit}${n?.cursor ? `&cursor=${encodeURIComponent(n.cursor)}` : n?.offset ? `&offset=${n.offset}` : ""}`, [base]);

  const commit = useCallback((s: State<T>) => {
    if (base) cache.set(base, s as State<{ id: string }>);
    setSt(s);
  }, [base]);

  // Revalida o que já está na tela (ou a 1ª página, se `all` for falso), em páginas de até 200.
  const fetchFrom = useCallback(async (want: number) => {
    const g = ++gen.current;
    busy.current = true;
    try {
      let items: T[] = [], next: Next = null, last: PageResp<T> | null = null;
      for (;;) {
        const r: PageResp<T> = await api<PageResp<T>>(url(Math.min(SERVER_MAX, Math.max(pageSize, want - items.length)), next));
        if (g !== gen.current) return;
        items = merge(items, r.items);
        next = nextOf(r);
        last = r;
        if (!next || items.length >= Math.min(want, REFRESH_CAP) || !r.items.length) break;
      }
      offlineAll.current = null;
      setError(null);
      commit({ items, total: last!.total, next, meta: { capped: last!.capped, intent: last!.intent, semantic: last!.semantic }, fromCache: false });
    } catch (e) {
      if (g !== gen.current) return;
      if (e instanceof OfflineError && offlineRef.current) {
        const all = await offlineRef.current();
        if (all !== undefined) {
          offlineAll.current = all;
          const n = Math.max(pageSize, stRef.current?.fromCache ? stRef.current.items.length : 0);
          setError(null);
          commit({ items: all.slice(0, n), total: all.length, next: all.length > n ? { offset: n } : null, meta: {}, fromCache: true });
          return;
        }
      }
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      if (g === gen.current) { busy.current = false; setLoading(false); }
    }
  }, [url, pageSize, commit]);

  useEffect(() => {
    if (!base) return;
    const c = cache.get(base) as State<T> | undefined;
    setSt(c);
    setLoading(!c);
    offlineAll.current = null;
    fetchFrom(c?.items.length || pageSize);
    return () => { gen.current++; busy.current = false; };
  }, [base, fetchFrom, pageSize]);

  useEffect(() => bus.on("changed", (scope) => { if ((!opts.scope || scope === "all" || scope === opts.scope) && base && !busy.current) fetchFrom(stRef.current?.items.length || pageSize); }), [base, fetchFrom, opts.scope, pageSize]);

  const loadMore = useCallback(async () => {
    const cur = stRef.current;
    if (!base || !cur?.next || busy.current) return;
    if (offlineAll.current) {
      const all = offlineAll.current, n = cur.items.length + pageSize;
      commit({ ...cur, items: all.slice(0, n), next: all.length > n ? { offset: n } : null });
      return;
    }
    const g = gen.current;
    busy.current = true;
    setLoadingMore(true);
    try {
      const r = await api<PageResp<T>>(url(pageSize, cur.next));
      if (g !== gen.current) return;
      commit({ ...cur, items: merge(cur.items, r.items), total: r.total, next: nextOf(r), meta: { ...cur.meta, capped: r.capped ?? cur.meta.capped } });
    } catch (e) {
      if (g === gen.current && (e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      if (g === gen.current) busy.current = false;
      setLoadingMore(false);
    }
  }, [base, url, pageSize, commit]);

  return {
    items: st?.items || [], total: st?.total ?? 0, ready: !!st, meta: st?.meta || {}, fromCache: !!st?.fromCache,
    hasMore: !!st?.next, loading, loadingMore, error, loadMore, reload: () => fetchFrom(stRef.current?.items.length || pageSize),
  };
}
