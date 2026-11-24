import type { Metadata } from "next";
import Link from "next/link";
import { Fragment } from "react";
import { cookies } from "next/headers";
import { Icon, Logo } from "@/components/icons";
import { WaitForm } from "./WaitForm";

export type SP = Promise<Record<string, string | string[] | undefined>>;
export type Access = { open: boolean; logged: boolean; qs: string };

// Estado do acesso em tempo de execução + parâmetros de campanha (utm_*) repassados aos botões.
export async function accessOf(searchParams: SP): Promise<Access> {
  const sp = await searchParams;
  const utm = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (/^utm_[a-z]+$/.test(k) && typeof v === "string") utm.set(k, v.slice(0, 120));
  return { open: process.env.ALLOW_SIGNUP === "true", logged: !!(await cookies()).get("lb_session"), qs: utm.toString() };
}

export function meta(title: string, description: string, path: string): Metadata {
  return {
    title: { absolute: title }, // já contém a marca: evita o sufixo do template do layout
    description,
    metadataBase: new URL(process.env.APP_URL || "https://linkbaseapp.netlify.app"),
    alternates: { canonical: path },
    openGraph: { type: "website", locale: "pt_BR", siteName: "LinkBase", url: path, title, description, images: [{ url: "/icons/og.png", width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title, description, images: ["/icons/og.png"] },
  };
}

const withQs = (href: string, qs: string) => (qs ? `${href}${href.includes("?") ? "&" : "?"}${qs}` : href);

export function Cta({ a, big = false, source, id = "email" }: { a: Access; big?: boolean; source: string; id?: string }) {
  const cls = big ? "lp-big" : "";
  if (a.logged) return <div className="lp-cta"><Link className={`btn primary ${cls}`} href="/">Abrir meu LinkBase <Icon name="arrowRight" /></Link></div>;
  if (!a.open) return <WaitForm source={source} qs={a.qs} id={id} />;
  return (
    <div className="lp-cta">
      <Link className={`btn primary ${cls}`} href={withQs("/login?criar=1", a.qs)}>Criar conta grátis <Icon name="arrowRight" /></Link>
      <Link className={`btn ${cls}`} href={withQs("/login", a.qs)}>Já tenho conta</Link>
    </div>
  );
}

export function Top({ a, nav }: { a: Access; nav?: [string, string][] }) {
  return (
    <header className="lp-top">
      <div className="lp-wrap lp-top-in">
        <Link href="/conheca" className="lp-brand" aria-label="LinkBase"><Logo size={28} /><span>LinkBase</span></Link>
        {nav ? <nav className="lp-nav" aria-label="Seções">{nav.map(([h, l]) => <a key={h} href={h}>{l}</a>)}</nav> : <span className="lp-nav" />}
        <Link className="btn sm" href={a.logged ? "/" : withQs("/login", a.qs)}>{a.logged ? "Abrir o app" : "Entrar"}</Link>
      </div>
    </header>
  );
}

export function Foot() {
  return (
    <footer className="lp-foot">
      <div className="lp-wrap lp-foot-in">
        <span className="lp-brand"><Logo size={22} /><span>LinkBase</span></span>
        <nav aria-label="Rodapé"><Link href="/conheca">Conheça o LinkBase</Link><Link href="/privacidade">Termos e Privacidade</Link><Link href="/login">Entrar</Link></nav>
      </div>
    </footer>
  );
}

// Ilustração: a moldura da ficha com conteúdo variável. Sempre rotulada como exemplo.
export function ExampleCard({ icon, callno, seals, title, rows, chips }: {
  icon: string; callno: string; seals: [string, string][]; title: string; rows: [string, string][]; chips: string[];
}) {
  return (
    <figure className="lp-card-stack" aria-label={`Exemplo de ficha: ${title}`}>
      <div className="lp-ghost g2" aria-hidden />
      <div className="lp-ghost g1" aria-hidden />
      <div className="lp-ficha">
        <div className="lp-ficha-h"><span className="callno">{callno}</span>{seals.map(([k, l]) => <span key={l} className={`seal ${k}`}>{l}</span>)}</div>
        <div className="lp-ficha-t"><Icon name={icon} /><b>{title}</b></div>
        <dl>{rows.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}</dl>
        <div className="lp-ficha-f">{chips.map((c) => <span key={c} className="chip">{c}</span>)}</div>
      </div>
      <figcaption>Exemplo de ficha</figcaption>
    </figure>
  );
}

export function Ficha() {
  return (
    <figure className="lp-card-stack" aria-label="Exemplo de ficha do LinkBase">
      <div className="lp-ghost g2" aria-hidden />
      <div className="lp-ghost g1" aria-hidden />
      <div className="lp-ficha">
        <div className="lp-ficha-h"><span className="callno">DV·0042</span><span className="seal good">Disponível</span><span className="seal">Gratuito</span></div>
        <div className="lp-ficha-t"><Icon name="github" /><b>mozilla/readability</b></div>
        <dl>
          <dt>O que é</dt><dd>Biblioteca de código aberto que extrai o texto principal de uma página.</dd>
          <dt>Para que serve</dt><dd>Criar modo de leitura, resumos e arquivos limpos de artigos.</dd>
          <dt>Como usar</dt><dd>Instale pelo npm e passe o documento da página para a biblioteca.</dd>
        </dl>
        <div className="lp-ficha-f"><span className="chip">Desenvolvimento</span><span className="chip">Repositório</span><span className="chip">JavaScript</span></div>
      </div>
      <figcaption>Exemplo de ficha</figcaption>
    </figure>
  );
}

// Página de anúncio: uma promessa, três provas, um botão. Sem menu, para não dispersar.
export function AdPage({ a, source, light, seal, title, em, lead, visual, points, proofTitle, proof, closing }: {
  a: Access; source: string; light?: boolean; seal: string; title: string; em: string; lead: string; visual: React.ReactNode;
  points: [string, string, string][]; proofTitle: string; proof: [string, string][]; closing: string;
}) {
  return (
    <div className={`lp${light ? " lp-light" : ""}`}>
      <a className="lp-skip" href="#conteudo">Pular para o conteúdo</a>
      <Top a={a} />
      <main id="conteudo">
        <section className="lp-wrap lp-hero">
          <div>
            <span className="seal lime">{seal}</span>
            <h1>{title} <em>{em}</em></h1>
            <p className="lp-lead">{lead}</p>
            <Cta a={a} big source={source} />
          </div>
          {visual}
        </section>
        <section className="lp-wrap lp-sec">
          <ol className="lp-steps">
            {points.map(([ic, t, d], i) => <li key={t}><span className="lp-n">{i + 1}</span><Icon name={ic} /><h3>{t}</h3><p>{d}</p></li>)}
          </ol>
        </section>
        <section className="lp-wrap lp-sec">
          <h2>{proofTitle}</h2>
          <div className="lp-trust">
            {proof.map(([t, d]) => <div key={t}><Icon name="check" /><div><b>{t}</b><span>{d}</span></div></div>)}
          </div>
          <p className="lp-small"><Link className="link" href="/conheca">Ver tudo o que o LinkBase faz</Link></p>
        </section>
        <section className="lp-wrap lp-final">
          <h2><em>{closing}</em></h2>
          <Cta a={a} big source={source} id="email-fim" />
        </section>
      </main>
      <Foot />
    </div>
  );
}
