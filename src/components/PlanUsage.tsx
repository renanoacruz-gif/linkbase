"use client";
import { useApi } from "@/client/api";
import { Icon } from "@/components/icons";

export type PlanInfo = {
  plan: "gratis" | "pro" | "fundador";
  expires_at: string | null;
  entitlements: { unlimited: boolean; max_items: number | null; storage_bytes: number | null; rich_capture: boolean; rich_capture_quota: number; multi_tab: boolean; auto_checks: boolean; api_token: boolean };
  usage: { items: number; bytes: number; rich_used: number };
};

export const PLAN_NAME = { gratis: "Grátis", pro: "Pro", fundador: "Fundador" } as const;
const mb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.max(0.1, b / 1024 ** 2).toFixed(b < 10 * 1024 ** 2 ? 1 : 0)} MB`);

function Meter({ label, used, max, fmt }: { label: string; used: number; max: number | null; fmt: (n: number) => string }) {
  const pct = max ? Math.min(100, Math.round((used / max) * 100)) : 0;
  return (
    <div className="setting" style={{ display: "block" }}>
      <div className="row-gap" style={{ justifyContent: "space-between" }}><b>{label}</b><span className="muted num">{fmt(used)} {max ? `de ${fmt(max)}` : "· sem limite"}</span></div>
      {max != null && <div className="progress" style={{ marginTop: 8 }} role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%`, background: pct >= 100 ? "var(--bad)" : undefined }} /></div>}
    </div>
  );
}

const FEATURES: [keyof PlanInfo["entitlements"], string, string][] = [
  ["rich_capture", "Captura completa pela extensão", "Lê a página no navegador (inclusive áreas logadas), com print e destaques."],
  ["multi_tab", "Salvar várias abas de uma vez", "No Grátis, uma aba por vez."],
  ["auto_checks", "Verificação automática de links", "Detecta links quebrados e mudanças de conteúdo."],
  ["api_token", "Assistente de IA via API", "Token com permissão “analise”."],
];

export function PlanUsage() {
  const { data } = useApi<PlanInfo>("plan");
  if (!data) return <p className="muted">Carregando…</p>;
  const { entitlements: e, usage } = data;
  return (
    <>
      <div className="setting"><div className="txt"><b>Plano {PLAN_NAME[data.plan]}{e.unlimited ? " · administrador" : ""}</b><span>{data.plan === "gratis" ? "Seus itens continuam seus: se o limite for atingido, você só deixa de adicionar novos." : data.plan === "fundador" ? "Acesso Pro vitalício." : data.expires_at ? `Pro ativo até ${new Date(data.expires_at).toLocaleDateString("pt-BR")}.` : "Pro ativo."}</span></div></div>
      <div className="setting"><div className="txt"><b>Meu uso no LinkBase</b><span>O que você já aproveita, o que está parado e o que ainda não experimentou.</span></div><a className="btn sm" href="/uso">Ver meu uso</a></div>
      <Meter label="Itens" used={usage.items} max={e.max_items} fmt={(n) => n.toLocaleString("pt-BR")} />
      <Meter label="Armazenamento de arquivos" used={usage.bytes} max={e.storage_bytes} fmt={mb} />
      {!e.rich_capture && e.rich_capture_quota > 0 && <Meter label="Capturas completas neste mês" used={usage.rich_used} max={e.rich_capture_quota} fmt={(n) => String(n)} />}
      {FEATURES.map(([k, t, d]) => (
        <div key={k} className="setting"><div className="txt"><b>{t}</b><span>{k === "rich_capture" && !e.rich_capture && e.rich_capture_quota > 0 ? `${d} No Grátis: ${e.rich_capture_quota} por mês para você conhecer.` : d}</span></div><span className="muted" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><Icon name={e[k] ? "check" : "lock"} size={15} />{e[k] ? "Incluído" : k === "rich_capture" && e.rich_capture_quota > 0 ? `${e.rich_capture_quota}/mês` : "Pro"}</span></div>
      ))}
      {data.plan === "gratis" && <div className="notice" style={{ marginTop: 8 }}><Icon name="info" /><div>A assinatura Pro ainda não está aberta para pagamento. Até lá, o administrador pode liberar o plano manualmente.</div></div>}
    </>
  );
}
