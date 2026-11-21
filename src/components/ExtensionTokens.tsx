"use client";
import { api, toast, useApi } from "@/client/api";
import { Icon } from "./icons";
import { fmtDate } from "./ui";
import { confirmDialog } from "./Shell";

export type ApiToken = { id: string; name: string; created_at: string; last_used_at: string | null };

export function ExtensionTokens({ reloadKey = 0 }: { reloadKey?: number }) {
  const { data, reload } = useApi<{ tokens: ApiToken[] }>(`ext/tokens?k=${reloadKey}`);
  const revoke = async (t: ApiToken) => {
    if (!(await confirmDialog(`Desconectar “${t.name}”?`, { detail: "A extensão nesse navegador para de salvar até ser conectada de novo.", confirm: "Desconectar" }))) return;
    try {
      await api(`ext/tokens/${t.id}`, { method: "DELETE" });
      toast("Navegador desconectado.");
      reload();
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  };
  if (!data) return null;
  if (!data.tokens.length) return <p className="muted" style={{ fontSize: 13.5, margin: "8px 0 0" }}>Nenhum navegador conectado.</p>;
  return (
    <div>
      {data.tokens.map((t) => (
        <div key={t.id} className="mini">
          <Icon name="puzzle" size={15} />
          <span className="ellipsis" style={{ flex: 1 }}>{t.name}</span>
          <span className="muted num" style={{ fontSize: 12.5 }}>{t.last_used_at ? `usado ${fmtDate(t.last_used_at, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}` : `criado ${fmtDate(t.created_at, { day: "2-digit", month: "short" })}`}</span>
          <button className="btn sm ghost" onClick={() => revoke(t)}>Desconectar</button>
        </div>
      ))}
    </div>
  );
}
