"use client";
import { api, toast, useApi } from "@/client/api";
import { Icon } from "@/components/icons";

export type PlanInfo = {
  plan: "gratis" | "pro" | "fundador";
  expires_at: string | null;
  entitlements: { unlimited: boolean; max_items: number | null; storage_bytes: number | null; rich_capture: boolean; rich_capture_quota: number; multi_tab: boolean; auto_checks: boolean; api_token: boolean; trial?: boolean };
  usage: { items: number; bytes: number; rich_used: number };
  pro_interest?: boolean;
  catalog?: { gratis: Catalog; pro: Catalog };
};
type Catalog = { max_items: number | null; storage_bytes: number | null; rich_capture: boolean; rich_capture_quota: number; multi_tab: boolean; auto_checks: boolean; api_token: boolean };
export const daysLeft = (iso: string | null) => (iso ? Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000)) : null);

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

const dash = <span className="muted">—</span>;
const lim = (n: number | null, unit: string) => (n == null ? "Ilimitados" : `${n.toLocaleString("pt-BR")} ${unit}`);

// Grátis × Pro lado a lado, com os números do servidor (única fonte). Sempre grátis: busca, edição, importação, exportação e IA com a sua chave.
function Compare({ c }: { c: NonNullable<PlanInfo["catalog"]> }) {
  const rows: [string, React.ReactNode, React.ReactNode][] = [
    ["Itens", lim(c.gratis.max_items, "itens"), lim(c.pro.max_items, "itens")],
    ["Armazenamento de arquivos", c.gratis.storage_bytes ? mb(c.gratis.storage_bytes) : "—", c.pro.storage_bytes ? mb(c.pro.storage_bytes) : "Sem limite"],
    ["Captura completa pela extensão", c.gratis.rich_capture ? "Ilimitada" : `${c.gratis.rich_capture_quota}/mês`, "Ilimitada"],
    ["Salvar várias abas de uma vez", c.gratis.multi_tab ? <Icon name="check" size={15} /> : dash, <Icon key="m" name="check" size={15} />],
    ["Verificação automática de links", c.gratis.auto_checks ? <Icon name="check" size={15} /> : dash, <Icon key="a" name="check" size={15} />],
    ["Assistente de IA via API", c.gratis.api_token ? <Icon name="check" size={15} /> : dash, <Icon key="i" name="check" size={15} />],
  ];
  return (
    <div style={{ marginTop: 16 }}>
      <b style={{ display: "block", marginBottom: 8 }}>Grátis × Pro</b>
      <table className="plan-cmp" style={{ width: "100%", borderCollapse: "collapse", fontSize: "calc(13.5 * var(--u))" }}>
        <thead><tr><th style={{ textAlign: "left" }} /><th>Grátis</th><th>Pro</th></tr></thead>
        <tbody>{rows.map(([k, a, b]) => <tr key={k}><td>{k}</td><td>{a}</td><td>{b}</td></tr>)}</tbody>
      </table>
      <p className="muted" style={{ fontSize: "calc(13 * var(--u))", margin: "10px 0 0" }}>Em qualquer plano: busca, edição, importação, exportação completa e IA com a sua própria chave. Mudar de plano nunca apaga o que você salvou.</p>
    </div>
  );
}

// “Avise-me”: enquanto o pagamento não existe, o pedido é o caminho. Guarda só a conta e o ponto em que a pessoa clicou.
export function ProInterest({ on, reload, from }: { on: boolean; reload: () => void; from: string }) {
  const toggle = async () => {
    try {
      await api("plan/interest", { method: on ? "DELETE" : "POST", ...(on ? {} : { body: { from } }) });
      toast(on ? "Pedido cancelado." : "Pronto. Avisamos no e-mail da sua conta quando o Pro abrir.");
      reload();
    } catch (e) { toast((e as Error).message, { error: true }); }
  };
  return (
    <div className="notice" style={{ marginTop: 12 }}>
      <Icon name="info" />
      <div style={{ flex: 1 }}>
        <b style={{ display: "block" }}>{on ? "Você será avisado quando o Pro abrir." : "O Pro está em lançamento."}</b>
        {on ? "Registramos seu pedido." : "Ainda não aceitamos pagamento. Peça aviso e avisamos no e-mail da sua conta."}
      </div>
      <button className="btn sm" onClick={toggle}>{on ? "Cancelar aviso" : "Avise-me quando abrir"}</button>
    </div>
  );
}

export function PlanUsage() {
  const { data, reload } = useApi<PlanInfo>("plan");
  if (!data) return <p className="muted">Carregando…</p>;
  const { entitlements: e, usage } = data;
  return (
    <>
      <div className="setting"><div className="txt"><b>Plano {PLAN_NAME[data.plan]}{e.unlimited ? " · administrador" : ""}</b><span>{e.trial ? `Teste do Pro: termina em ${daysLeft(data.expires_at)} dia(s). Depois, a conta volta ao Grátis e nada do que você salvou é apagado.` : data.plan === "gratis" ? "Seus itens continuam seus: se o limite for atingido, você só deixa de adicionar novos." : data.plan === "fundador" ? "Acesso Pro vitalício." : data.expires_at ? `Pro ativo até ${new Date(data.expires_at).toLocaleDateString("pt-BR")}.` : "Pro ativo."}</span></div></div>
      <div className="setting"><div className="txt"><b>Meu uso no LinkBase</b><span>O que você já aproveita, o que está parado e o que ainda não experimentou.</span></div><a className="btn sm" href="/uso">Ver meu uso</a></div>
      <Meter label="Itens" used={usage.items} max={e.max_items} fmt={(n) => n.toLocaleString("pt-BR")} />
      <Meter label="Armazenamento de arquivos" used={usage.bytes} max={e.storage_bytes} fmt={mb} />
      {!e.rich_capture && e.rich_capture_quota > 0 && <Meter label="Capturas completas neste mês" used={usage.rich_used} max={e.rich_capture_quota} fmt={(n) => String(n)} />}
      {FEATURES.map(([k, t, d]) => (
        <div key={k} className="setting"><div className="txt"><b>{t}</b><span>{k === "rich_capture" && !e.rich_capture && e.rich_capture_quota > 0 ? `${d} No Grátis: ${e.rich_capture_quota} por mês para você conhecer.` : d}</span></div><span className="muted" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><Icon name={e[k] ? "check" : "lock"} size={15} />{e[k] ? "Incluído" : k === "rich_capture" && e.rich_capture_quota > 0 ? `${e.rich_capture_quota}/mês` : "Pro"}</span></div>
      ))}
      {data.catalog && <Compare c={data.catalog} />}
      {(data.plan === "gratis" || e.trial) && !e.unlimited && <ProInterest on={!!data.pro_interest} reload={reload} from={e.trial ? "fim_teste" : "plano"} />}
    </>
  );
}
