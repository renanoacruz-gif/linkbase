"use client";
import Link from "next/link";
import { useApi } from "@/client/api";
import { Icon } from "@/components/icons";
import { fmtDate } from "@/components/ui";
import { PLAN_NAME, type PlanInfo } from "@/components/PlanUsage";

type Usage = {
  totals: { items: number; added_30: number; idle: number; acted: number; favorites: number; reopened_30: number; annotated: number; captured: number; pending: number; broken: number; loose: number; since: string | null };
  weeks: { week: string; n: number }[];
  sources: { source: string; n: number }[];
  features: { collections: number; projects: number; prompts: number; conversations: number; ai: number; imports: number; tokens: number; ext_last: string | null };
};

const SOURCE: Record<string, string> = { extensao: "Extensão do navegador", manual: "Adicionados à mão", share: "Compartilhar do celular", offline: "Salvos sem conexão", arquivo: "Arquivos enviados", assistente: "Assistente", backup: "Backup restaurado", base_inicial: "Base inicial", bookmarklet: "Botão de favoritos" };
const n = (x: number) => x.toLocaleString("pt-BR");
const pl = (x: number, one: string, many: string) => `${n(x)} ${x === 1 ? one : many}`;
const mb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${(b / 1024 ** 2).toFixed(b < 10 * 1024 ** 2 ? 1 : 0)} MB`);

function Meter({ label, used, max, fmt = n }: { label: string; used: number; max: number | null; fmt?: (x: number) => string }) {
  const pct = max ? Math.min(100, Math.round((used / max) * 100)) : 0;
  return (
    <div className="uso-meter">
      <div><b>{label}</b><span className="num">{fmt(used)}{max ? ` de ${fmt(max)}` : " · sem limite"}</span></div>
      {max != null && <div className="progress" role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%`, background: pct >= 100 ? "var(--bad)" : pct >= 80 ? "var(--warn)" : undefined }} /></div>}
      {max != null && <span className="muted">{used >= max ? "Limite atingido" : `Ainda ${max - used === 1 ? "resta" : "restam"} ${fmt(max - used)}`}</span>}
    </div>
  );
}

export default function UsagePage() {
  const { data } = useApi<Usage>("usage");
  const { data: plan } = useApi<PlanInfo>("plan");
  if (!data || !plan) return <div className="content"><div className="page-head"><div><h1>Meu uso no LinkBase</h1><p className="sub">Carregando…</p></div></div></div>;
  const { totals: t, features: f } = data;
  const e = plan.entitlements;
  const pct = (x: number) => (t.items ? Math.round((x / t.items) * 100) : 0);

  // Recursos: em uso × ainda não usados. Cada um diz o que a pessoa ganha e leva direto ao lugar.
  const feats: { on: boolean; icon: string; t: string; used: string; gain: string; href: string; cta: string }[] = [
    { on: f.tokens > 0, icon: "puzzle", t: "Extensão do navegador", used: f.ext_last ? `Último uso em ${fmtDate(f.ext_last, { day: "2-digit", month: "short" })} · ${pl(t.captured, "página lida no navegador", "páginas lidas no navegador")}` : "Conectada", gain: "Salve a aba com um clique, com texto, trechos e print, até em páginas com login.", href: "/extensao", cta: "Instalar" },
    { on: f.collections > 0, icon: "collection", t: "Coleções", used: pl(f.collections, "coleção", "coleções"), gain: "Agrupe referências por tema para achar tudo de um assunto de uma vez.", href: "/colecoes", cta: "Criar coleção" },
    { on: f.projects > 0, icon: "project", t: "Projetos", used: pl(f.projects, "projeto com itens", "projetos com itens"), gain: "Ligue o que você guardou ao que está construindo e receba sugestões explicadas.", href: "/projetos", cta: "Abrir projetos" },
    { on: f.prompts > 0, icon: "prompt", t: "Prompts", used: pl(f.prompts, "prompt guardado", "prompts guardados"), gain: "Guarde seus melhores prompts com versões, em vez de reescrevê-los.", href: "/prompts", cta: "Guardar um prompt" },
    { on: t.annotated > 0, icon: "note", t: "Anotações e decisões", used: `${pl(t.annotated, "item anotado", "itens anotados")} (${pct(t.annotated)}%)`, gain: "Registre por que guardou e o que decidiu. É o que mais ajuda a reencontrar depois.", href: "/biblioteca", cta: "Anotar um item" },
    { on: t.acted > 0, icon: "check", t: "Situação de cada item", used: `${pl(t.acted, "item com situação definida", "itens com situação definida")} (${pct(t.acted)}%)`, gain: "Marque “quero testar”, “em utilização” ou “concluído” e veja o que virou prática.", href: "/biblioteca", cta: "Marcar itens" },
    { on: t.favorites > 0, icon: "star", t: "Favoritos", used: pl(t.favorites, "favorito", "favoritos"), gain: "Deixe à mão o que você consulta sempre.", href: "/biblioteca", cta: "Escolher favoritos" },
    { on: f.imports > 0, icon: "upload", t: "Importação", used: pl(f.imports, "importação feita", "importações feitas"), gain: "Traga de uma vez favoritos do navegador, conversas do WhatsApp, planilhas e PDFs.", href: "/importar", cta: "Importar" },
    { on: f.ai > 0, icon: "sparkles", t: "IA com a sua chave", used: f.conversations ? pl(f.conversations, "conversa com o assistente", "conversas com o assistente") : "Provedor configurado", gain: "Resumos mais ricos, busca por significado e assistente que responde citando a sua biblioteca.", href: "/configuracoes#ia", cta: "Configurar" },
  ];
  const on = feats.filter((x) => x.on), off = feats.filter((x) => !x.on);

  const idle: { n: number; t: string; d: string; href: string; cta: string }[] = [
    { n: t.idle, t: "guardados há mais de 30 dias e sem uso", d: "Continuam como “Salvo” e você não reabriu no último mês.", href: "/#resgate", cta: "Fazer o resgate da semana" },
    { n: t.loose, t: "fora de coleções e projetos", d: "Soltos na biblioteca: só aparecem se você buscar.", href: "/biblioteca", cta: "Organizar" },
    { n: t.pending, t: "esperando você na Caixa de entrada", d: "Incompletos ou que não puderam ser lidos.", href: "/entrada", cta: "Abrir a Caixa de entrada" },
    { n: t.broken, t: "com link fora do ar", d: "Removidos, inválidos ou indisponíveis na última verificação.", href: "/entrada", cta: "Ver quais são" },
  ].filter((x) => x.n > 0);

  const max = Math.max(1, ...data.weeks.map((w) => w.n));
  const srcMax = Math.max(1, ...data.sources.map((s) => s.n));

  return (
    <div className="content" style={{ maxWidth: 980 }}>
      <div className="page-head">
        <div>
          <h1>Meu uso no LinkBase</h1>
          <p className="sub">O que você já aproveita, o que está parado e o que ainda não experimentou. Só você vê esta página{t.since ? `; sua biblioteca começou em ${fmtDate(t.since)}` : ""}.</p>
        </div>
      </div>

      <section className="uso-hero" aria-label="Resumo">
        <div className="uso-score">
          <b className="num">{on.length}<span> de {feats.length}</span></b>
          <span>recursos em uso</span>
          <div className="uso-dots" aria-hidden>{feats.map((x) => <i key={x.t} className={x.on ? "on" : ""} />)}</div>
        </div>
        <div className="kpis">
          <div><b>{n(t.items)}</b>{t.items === 1 ? "item guardado" : "itens guardados"}</div>
          <div><b>{n(t.added_30)}</b>nos últimos 30 dias</div>
          <div><b>{pct(t.items - t.loose)}%</b>organizados em coleção ou projeto</div>
          <div><b>{pct(t.acted)}%</b>com situação definida</div>
          <div><b>{n(t.reopened_30)}</b>{t.reopened_30 === 1 ? "reaberto" : "reabertos"} nos últimos 30 dias</div>
        </div>
      </section>

      {t.items === 0 ? (
        <section className="panel" style={{ marginTop: 18 }}>
          <header><h2>Sua biblioteca está vazia</h2></header>
          <p className="muted" style={{ margin: 0 }}>Salve o primeiro link para esta página começar a mostrar o seu uso.</p>
          <div className="row-gap" style={{ marginTop: 12 }}><Link className="btn primary sm" href="/importar">Importar o que já tenho</Link><Link className="btn sm" href="/extensao">Instalar a extensão</Link></div>
        </section>
      ) : (
        <>
          <section className="panel" style={{ marginTop: 18 }}>
            <header><h2>O que está parado</h2><span className="label">quanto você guardou e ainda não aproveitou</span></header>
            {idle.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nada parado: tudo o que você guardou está organizado e em dia.</p> : (
              <div className="uso-idle">
                {idle.map((x) => (
                  <Link key={x.t} href={x.href} className="uso-idle-i">
                    <b className="num">{n(x.n)}</b>
                    <div><span className="t">{x.n === 1 ? "item " : "itens "}{x.t}</span><span className="d">{x.d}</span></div>
                    <span className="go">{x.cta} <Icon name="arrowRight" /></span>
                  </Link>
                ))}
              </div>
            )}
          </section>

          <section className="uso-two">
            <div className="panel">
              <header><h2>Ritmo</h2><span className="label">itens salvos por semana, últimas 12</span></header>
              <div className="uso-bars" role="img" aria-label={`Itens salvos por semana: ${data.weeks.map((w) => w.n).join(", ")}`}>
                {data.weeks.map((w) => <i key={w.week} title={`Semana de ${fmtDate(w.week, { day: "2-digit", month: "short" })}: ${pl(w.n, "item", "itens")}`} style={{ height: `${Math.max(3, (w.n / max) * 100)}%` }} className={w.n ? "on" : ""} />)}
              </div>
              <div className="uso-axis"><span>{fmtDate(data.weeks[0]?.week, { day: "2-digit", month: "short" })}</span><span>esta semana</span></div>
            </div>
            <div className="panel">
              <header><h2>Por onde você salva</h2></header>
              <div className="uso-src">
                {data.sources.map((s) => (
                  <div key={s.source}><span>{SOURCE[s.source] || "Importação e outros"}</span><div className="progress"><i style={{ width: `${(s.n / srcMax) * 100}%` }} /></div><b className="num">{n(s.n)}</b></div>
                ))}
              </div>
            </div>
          </section>
        </>
      )}

      <section className="panel" style={{ marginTop: 18 }}>
        <header><h2>O que você ainda não usa</h2><span className="label">{off.length ? `${off.length} de ${feats.length} recursos` : "nada: você usa tudo"}</span></header>
        {off.length === 0 ? <p className="muted" style={{ margin: 0 }}>Você já experimentou todos os recursos do LinkBase.</p> : (
          <div className="uso-feats">
            {off.map((x) => (
              <div key={x.t} className="uso-feat off"><Icon name={x.icon} /><div><b>{x.t}</b><span>{x.gain}</span></div><Link className="btn sm" href={x.href}>{x.cta}</Link></div>
            ))}
          </div>
        )}
      </section>

      {on.length > 0 && (
        <section className="panel" style={{ marginTop: 18 }}>
          <header><h2>O que você já usa</h2></header>
          <div className="uso-feats">
            {on.map((x) => (
              <div key={x.t} className="uso-feat"><Icon name={x.icon} /><div><b>{x.t}</b><span>{x.used}</span></div><span className="seal good">Em uso</span></div>
            ))}
          </div>
        </section>
      )}

      <section className="panel" style={{ marginTop: 18 }}>
        <header><h2>Plano {PLAN_NAME[plan.plan]}</h2><span className="label">{e.unlimited ? "administrador, sem limites" : "quanto do plano você usa"}</span><Link className="link" style={{ marginLeft: "auto", fontSize: 13.5 }} href="/configuracoes#plano">Detalhes do plano</Link></header>
        <div className="uso-meters">
          <Meter label="Itens" used={plan.usage.items} max={e.max_items} />
          <Meter label="Arquivos e prints" used={plan.usage.bytes} max={e.storage_bytes} fmt={mb} />
          {!e.rich_capture && e.rich_capture_quota > 0 && <Meter label="Capturas completas neste mês" used={plan.usage.rich_used} max={e.rich_capture_quota} />}
        </div>
      </section>
    </div>
  );
}
