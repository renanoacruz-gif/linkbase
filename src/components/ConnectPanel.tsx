"use client";
import { useState } from "react";
import { api, toast, useApi } from "@/client/api";
import { Icon } from "./icons";
import { confirmDialog } from "./Shell";

type Integration = { id: string; name: string; status: string; state: string; summary: string; limitations: string[] };
type ScopeInfo = { id: string; risk: "baixo" | "medio" | "alto"; summary: string };
type Catalog = { api_enabled: boolean; integrations: Integration[]; scopes: ScopeInfo[]; openapi: string; export_per_hour: number };

const STATUS: Record<string, { label: string; cls: string }> = {
  disponivel: { label: "disponível", cls: "good" },
  experimental: { label: "experimental", cls: "warn" },
  em_desenvolvimento: { label: "em desenvolvimento", cls: "" },
  planejada: { label: "planejada", cls: "" },
};
const STATE: Record<string, string> = { ativa: "ativa neste servidor", desativada: "desativada neste servidor", nao_implementada: "ainda não existe" };
const RISK: Record<ScopeInfo["risk"], { label: string; cls: string }> = { baixo: { label: "risco baixo", cls: "good" }, medio: { label: "risco médio", cls: "warn" }, alto: { label: "risco alto", cls: "bad" } };
// Já têm bloco próprio nesta página (extensão, assistente, importação e exportação).
const SHOWN_ABOVE = new Set(["extensao-navegador", "assistente-analise", "importacao-arquivos", "exportacao-completa"]);

export function ConnectPanel({ onCreated }: { onCreated?: () => void }) {
  const { data } = useApi<Catalog>("connect/catalog");
  const [name, setName] = useState("Automação");
  const [picked, setPicked] = useState<string[]>(["links:write"]);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!data) return null;

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const make = async () => {
    if (picked.includes("library:export") && !(await confirmDialog("Permitir exportar toda a biblioteca?", { detail: `Quem tiver este token poderá baixar tudo o que você salvou, no máximo ${data.export_per_hour} vezes por hora. Conceda só a ferramentas em que você confia.`, confirm: "Gerar com exportação" }))) return;
    setBusy(true);
    try {
      const r = await api<{ token: string }>("ext/tokens", { body: { name: name.trim() || "Automação", scopes: picked } });
      setToken(r.token);
      onCreated?.();
    } catch (e) {
      toast((e as Error).message, { error: true });
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(token!); toast("Token copiado. Guarde-o nos segredos da ferramenta."); } catch { toast("Não foi possível copiar.", { error: true }); }
  };

  return (
    <div style={{ width: "100%" }}>
      {data.integrations.filter((i) => !SHOWN_ABOVE.has(i.id)).map((i) => {
        const st = STATUS[i.status] || { label: i.status, cls: "" };
        return (
          <div key={i.id} className="mini" style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
            <Icon name={i.status === "disponivel" ? "check" : i.state === "ativa" ? "info" : "clock"} size={15} />
            <div style={{ flex: 1, minWidth: 180 }}>
              <b style={{ fontWeight: 500 }}>{i.name}</b>
              <div className="muted" style={{ fontSize: "calc(13 * var(--u))" }}>{i.summary}</div>
              {i.limitations.length > 0 && (
                <details style={{ marginTop: 4 }}>
                  <summary className="muted" style={{ fontSize: "calc(12.5 * var(--u))", cursor: "pointer" }}>O que ainda não foi comprovado</summary>
                  <ul className="muted" style={{ fontSize: "calc(12.5 * var(--u))", margin: "4px 0 0", paddingLeft: 18 }}>{i.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
                </details>
              )}
            </div>
            <span className="chips">
              <span className={`seal ${st.cls}`}>{st.label}</span>
              <span className="seal">{STATE[i.state] || i.state}</span>
            </span>
          </div>
        );
      })}

      {!data.api_enabled ? (
        <p className="muted" style={{ fontSize: "calc(13.5 * var(--u))", margin: "10px 0 0" }}>A API v1 está desativada neste servidor, então ainda não é possível gerar tokens de API. A extensão e o assistente acima continuam funcionando.</p>
      ) : (
        <div style={{ marginTop: 12 }}>
          <b style={{ fontWeight: 500 }}>Token de API para automações</b>
          <p className="muted" style={{ fontSize: "calc(13 * var(--u))", margin: "2px 0 8px" }}>Escolha só o que a ferramenta precisa. O token nunca exclui nada. Recurso do plano Pro. <a href={data.openapi} target="_blank" rel="noreferrer">Documentação (OpenAPI)</a>.</p>
          <div style={{ display: "grid", gap: 6 }}>
            {data.scopes.map((s) => (
              <label key={s.id} style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: "calc(13.5 * var(--u))" }}>
                <input type="checkbox" checked={picked.includes(s.id)} onChange={() => toggle(s.id)} style={{ marginTop: 3 }} />
                <span style={{ flex: 1 }}><code>{s.id}</code> <span className={`seal ${RISK[s.risk].cls}`}>{RISK[s.risk].label}</span><br /><span className="muted">{s.summary}</span></span>
              </label>
            ))}
          </div>
          <div className="row-gap" style={{ gap: 8, flexWrap: "wrap", marginTop: 10 }}>
            <input className="input" style={{ maxWidth: 240 }} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} aria-label="Nome da automação" />
            <button className="btn sm" onClick={make} disabled={busy || !picked.length}><Icon name="plus" /> Gerar token de API</button>
          </div>
          {token && (
            <div className="notice warn" style={{ marginTop: 10 }}>
              <Icon name="warning" />
              <div>
                <b>Copie agora: este valor não será mostrado de novo.</b> Guarde-o nos segredos da ferramenta, nunca na conversa nem na URL.
                <code style={{ display: "block", margin: "8px 0", wordBreak: "break-all" }}>{token}</code>
                <button className="btn sm" onClick={copy}><Icon name="copy" /> Copiar</button>{" "}
                <button className="btn sm ghost" onClick={() => setToken(null)}>Já guardei</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
