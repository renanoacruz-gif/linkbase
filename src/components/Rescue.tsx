"use client";
import { useState } from "react";
import Link from "next/link";
import { api, changed, toast } from "@/client/api";
import { Icon } from "@/components/icons";
import { callNo, fmtDate } from "@/components/ui";
import type { Item } from "@/components/ItemViews";

export type Rescue = { items: Item[]; handled: number; idle: number; per_week: number };
const DONE: Record<string, string> = { using: "Marcado como em utilização.", done: "Marcado como concluído.", keep: "Mantido. Volta a aparecer daqui a 2 meses.", archive: "Arquivado." };

// Resgate semanal: poucos itens parados por vez, com decisão em um toque. Nada é apagado.
export function RescueCard({ data, setData }: { data?: Rescue; setData: (d: Rescue) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!data || (data.items.length === 0 && data.handled === 0)) return null;
  const act = async (it: Item, action: "using" | "done" | "keep" | "archive") => {
    setBusy(it.id);
    try {
      await api(`rescue/${it.id}`, { body: { action } });
      setData({ ...data, items: data.items.filter((x) => x.id !== it.id), handled: data.handled + 1, idle: Math.max(0, data.idle - 1) });
      toast(DONE[action]);
      if (action !== "keep") changed();
    } catch (e) {
      toast((e as Error).message, { error: true });
    } finally {
      setBusy(null);
    }
  };
  const total = Math.min(data.per_week, data.handled + data.items.length);
  return (
    <section id="resgate" className="rescue" aria-label="Revisão da semana">
      <div className="section-head">
        <h2>Revisão da semana</h2>
        <span className="label num">{Math.min(data.handled, total)} de {total}</span>
        <span className="more">{data.idle > data.items.length ? `${data.idle.toLocaleString("pt-BR")} parados no total` : ""}</span>
      </div>
      {data.items.length === 0 ? (
        <p className="rescue-done"><Icon name="check" /> Revisão desta semana concluída. Semana que vem tem mais.</p>
      ) : (
        <>
          <p className="muted" style={{ margin: "0 0 10px", fontSize: "calc(13.5 * var(--u))" }}>Você guardou há mais de um mês e não voltou. O que fazer com cada um?</p>
          <div className="rescue-list">
            {data.items.map((it) => (
              <article key={it.id} className="rescue-i" aria-busy={busy === it.id}>
                <Link href={`/ficha?id=${it.id}`} className="rescue-t">
                  <b>{String(it.title || it.url || "Sem título")}</b>
                  <span><span className="callno" title="Código desta ficha na sua biblioteca">{callNo(it)}</span>{it.domain ? ` · ${String(it.domain)}` : ""} · guardado em {fmtDate(it.added_at, { day: "2-digit", month: "short", year: "numeric" })}</span>
                  {it.summary ? <span className="s">{String(it.summary)}</span> : null}
                </Link>
                <div className="rescue-a">
                  <button className="btn sm" disabled={busy === it.id} onClick={() => act(it, "using")}>Estou usando</button>
                  <button className="btn sm" disabled={busy === it.id} onClick={() => act(it, "done")}>Já usei</button>
                  <button className="btn sm ghost" disabled={busy === it.id} onClick={() => act(it, "keep")}>Ainda quero</button>
                  <button className="btn sm ghost" disabled={busy === it.id} onClick={() => act(it, "archive")}>Arquivar</button>
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
