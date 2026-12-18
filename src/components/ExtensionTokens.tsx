"use client";
import { useState } from "react";
import { api, toast, useApi } from "@/client/api";
import { Icon } from "./icons";
import { fmtDate } from "./ui";
import { confirmDialog } from "./Shell";

export type ApiToken = { id: string; name: string; scopes: string[]; created_at: string; last_used_at: string | null };

export function ExtensionTokens({ reloadKey = 0 }: { reloadKey?: number }) {
  const { data, reload } = useApi<{ tokens: ApiToken[] }>(`ext/tokens?k=${reloadKey}`);
  const revoke = async (t: ApiToken) => {
    if (!(await confirmDialog(`Desconectar “${t.name}”?`, { detail: "Quem usa esse token (extensão ou assistente) para de salvar até receber outro.", confirm: "Desconectar" }))) return;
    try {
      await api(`ext/tokens/${t.id}`, { method: "DELETE" });
      toast("Token desconectado.");
      reload();
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  };
  const toggleAnalysis = async (t: ApiToken) => {
    const has = t.scopes.includes("analise");
    if (!has && !(await confirmDialog(`Permitir que “${t.name}” grave análises e imagens?`, { detail: "O token continua sem poder excluir, mudar configurações ou ver outras contas. Ele só grava análise e imagens nos seus registros.", confirm: "Permitir" }))) return;
    try {
      await api(`ext/tokens/${t.id}`, { method: "PATCH", body: { scopes: has ? t.scopes.filter((s) => s !== "analise") : [...t.scopes, "analise"] } });
      toast(has ? "Permissão de análises retirada." : "Permissão de análises liberada.");
      reload();
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  };
  if (!data) return null;
  if (!data.tokens.length) return <p className="muted" style={{ fontSize: "calc(13.5 * var(--u))", margin: "8px 0 0" }}>Nenhum navegador conectado.</p>;
  return (
    <div>
      {data.tokens.map((t) => (
        <div key={t.id} className="mini" style={{ flexWrap: "wrap" }}>
          <Icon name="puzzle" size={15} />
          <span className="ellipsis" style={{ flex: 1, minWidth: 120 }}>{t.name}</span>
          <span className="chips">
            {t.scopes.includes("captura") && <span className="seal">salvar links</span>}
            {t.scopes.includes("analise") && <span className="seal good">gravar análises e imagens</span>}
            {t.scopes.filter((x) => x !== "captura" && x !== "analise").map((x) => <span key={x} className={`seal${x === "library:export" ? " bad" : ""}`}>{x}</span>)}
          </span>
          <span className="muted num" style={{ fontSize: "calc(12.5 * var(--u))" }}>{t.last_used_at ? `usado ${fmtDate(t.last_used_at, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}` : `criado ${fmtDate(t.created_at, { day: "2-digit", month: "short" })}`}</span>
          <button className="btn sm ghost" onClick={() => toggleAnalysis(t)}>{t.scopes.includes("analise") ? "Retirar análises" : "Permitir análises"}</button>
          <button className="btn sm ghost" onClick={() => revoke(t)}>Desconectar</button>
        </div>
      ))}
    </div>
  );
}

// Gera um token novo para um assistente externo, com a permissão de gravar análises e imagens. O valor aparece uma única vez.
export function AssistantTokenMaker({ onCreated }: { onCreated?: () => void }) {
  const [name, setName] = useState("Assistente");
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    try {
      const r = await api<{ token: string }>("ext/tokens", { body: { name: name.trim() || "Assistente", scopes: ["captura", "analise"] } });
      setToken(r.token);
      onCreated?.();
    } catch (e) {
      toast((e as Error).message, { error: true });
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(token!); toast("Token copiado. Guarde-o nos segredos do assistente."); } catch { toast("Não foi possível copiar.", { error: true }); }
  };
  return (
    <div style={{ width: "100%" }}>
      <div className="row-gap" style={{ gap: 8, flexWrap: "wrap" }}>
        <input className="input" style={{ maxWidth: 240 }} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} aria-label="Nome do assistente" />
        <button className="btn sm" onClick={make} disabled={busy}><Icon name="plus" /> Gerar token do assistente</button>
      </div>
      {token && (
        <div className="notice warn" style={{ marginTop: 10 }}>
          <Icon name="warning" />
          <div>
            <b>Copie agora: este valor não será mostrado de novo.</b> Guarde-o nos segredos do assistente, nunca na conversa nem na URL.
            <code style={{ display: "block", margin: "8px 0", wordBreak: "break-all" }}>{token}</code>
            <button className="btn sm" onClick={copy}><Icon name="copy" /> Copiar</button>{" "}
            <button className="btn sm ghost" onClick={() => setToken(null)}>Já guardei</button>
          </div>
        </div>
      )}
    </div>
  );
}
