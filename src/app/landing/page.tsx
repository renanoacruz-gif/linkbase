import type { Metadata } from "next";
import Link from "next/link";
import { Icon, Logo } from "@/components/icons";
import "./landing.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL || "https://linkbaseapp.netlify.app"),
  alternates: { canonical: "/" },
  openGraph: { type: "website", locale: "pt_BR", siteName: "LinkBase", url: "/", ...{ title: "LinkBase — Meu conhecimento, organizado.", description: "Guarde links, guias, repositórios e prompts em fichas claras e reencontre quando precisar.", images: [{ url: "/icons/og.png", width: 1200, height: 630 }] } },
  twitter: { card: "summary_large_image", title: "LinkBase — Meu conhecimento, organizado.", images: ["/icons/og.png"] },
  title: "LinkBase — Meu conhecimento, organizado.",
  description: "Biblioteca pessoal para guardar, entender e reencontrar links, guias, repositórios, prompts e documentos. No computador, no celular e direto do navegador.",
};
export const dynamic = "force-dynamic"; // o botão de cadastro depende de ALLOW_SIGNUP em tempo de execução

const STEPS: [string, string, string][] = [
  ["Salve de onde estiver", "Extensão do Chrome e do Edge, compartilhar do celular, mensagens coladas do WhatsApp ou importação de favoritos, CSV e PDF.", "plus"],
  ["O LinkBase lê e cataloga", "Cada link vira uma ficha: o que é, o que faz, para que serve e como usar. Com categoria, tipo, preço e plataforma.", "book"],
  ["Reencontre em segundos", "Busca que explica por que cada resultado apareceu, coleções, projetos e relações entre guia, repositório e documentação.", "search"],
];

const FEATURES: [string, string, string][] = [
  ["puzzle", "Extensão do navegador", "Salva a aba com texto legível, trechos destacados, imagens, código e print. Funciona até em páginas que exigem o seu login."],
  ["search", "Busca explicada", "Procure pelo que lembra: assunto, tipo, finalidade. Cada resultado mostra o motivo de ter aparecido."],
  ["project", "Projetos e coleções", "Agrupe referências por objetivo e receba sugestões explicadas do que já está na sua biblioteca."],
  ["merge", "Sem duplicados", "Endereços repetidos, redirecionados ou com outro título são reconhecidos e mesclados sem perder anotações."],
  ["refresh", "Links vigiados", "Disponível, redirecionado, privado, removido: o status de cada link fica visível e é reverificado."],
  ["sparkles", "IA opcional, com a sua chave", "Desligada por padrão. Se quiser resumos e assistente, use o provedor que preferir. Itens privados não saem do LinkBase."],
];

const TRUST: [string, string][] = [
  ["Nada é executado", "Comandos, scripts e instaladores encontrados nas páginas são guardados só como texto."],
  ["Respeito aos sites", "O LinkBase não contorna login, bloqueios ou páginas privadas."],
  ["Seus dados saem quando quiser", "Exportação completa em JSON, CSV, HTML e Markdown, em qualquer plano."],
  ["Sem venda de dados", "Nada é vendido nem usado para publicidade. Senhas e campos de formulário nunca são capturados."],
];

const FREE = ["Até 300 itens", "Importação, busca, coleções e projetos", "Extensão, painel lateral e fila offline", "10 capturas completas por mês", "Exportação e backup", "IA com a sua chave"];
const PRO = ["Itens ilimitados", "Capturas completas ilimitadas, com print", "5 GB para arquivos e prints", "Salvar várias abas de uma vez", "Verificação automática de links", "Acesso por API para assistentes"];

export default function LandingPage() {
  const open = process.env.ALLOW_SIGNUP === "true";
  const Cta = ({ big = false }: { big?: boolean }) => (
    <div className="lp-cta">
      {open ? <Link className={`btn primary ${big ? "lp-big" : ""}`} href="/login?criar=1">Criar conta grátis <Icon name="arrowRight" /></Link> : null}
      <Link className={`btn ${open ? "" : "primary"} ${big ? "lp-big" : ""}`} href="/login">{open ? "Já tenho conta" : <>Entrar <Icon name="arrowRight" /></>}</Link>
      {!open ? <span className="lp-note">Acesso por convite nesta fase. Recebeu um link de convite? Abra-o para criar sua conta.</span> : null}
    </div>
  );
  return (
    <div className="lp">
      <a className="lp-skip" href="#conteudo">Pular para o conteúdo</a>
      <header className="lp-top">
        <div className="lp-wrap lp-top-in">
          <Link href="/" className="lp-brand" aria-label="LinkBase"><Logo size={28} /><span>LinkBase</span></Link>
          <nav className="lp-nav" aria-label="Seções">
            <a href="#como-funciona">Como funciona</a>
            <a href="#recursos">Recursos</a>
            <a href="#privacidade">Privacidade</a>
            <a href="#planos">Planos</a>
          </nav>
          <Link className="btn sm" href="/login">Entrar</Link>
        </div>
      </header>

      <main id="conteudo">
        <section className="lp-wrap lp-hero">
          <div>
            <span className="seal lime">Biblioteca pessoal de links</span>
            <h1>Tudo o que você salva, <em>encontrado quando precisa.</em></h1>
            <p className="lp-lead">O LinkBase guarda links, guias, repositórios, prompts e documentos e transforma cada um em uma ficha clara: o que é, para que serve e como usar. No computador, no celular e direto do navegador.</p>
            <Cta big />
          </div>
          <figure className="lp-card-stack" aria-label="Exemplo de ficha do LinkBase">
            <div className="lp-ghost g2" aria-hidden />
            <div className="lp-ghost g1" aria-hidden />
            <div className="lp-ficha">
              <div className="lp-ficha-h">
                <span className="callno">DV·0042</span>
                <span className="seal good">Disponível</span>
                <span className="seal">Gratuito</span>
              </div>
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
        </section>

        <section className="lp-wrap lp-sec" id="como-funciona">
          <h2>Como funciona</h2>
          <ol className="lp-steps">
            {STEPS.map(([t, d, ic], i) => (
              <li key={t}><span className="lp-n">{i + 1}</span><Icon name={ic} /><h3>{t}</h3><p>{d}</p></li>
            ))}
          </ol>
        </section>

        <section className="lp-wrap lp-sec" id="recursos">
          <h2>Feito para quem salva muito e procura depois</h2>
          <div className="lp-grid">
            {FEATURES.map(([ic, t, d]) => (
              <article key={t} className="lp-feat"><Icon name={ic} /><h3>{t}</h3><p>{d}</p></article>
            ))}
          </div>
          <div className="lp-where">
            <div><Icon name="device" /><b>Celular</b><span>Instale como app e salve pelo menu Compartilhar.</span></div>
            <div><Icon name="app" /><b>Computador</b><span>Lista, grade ou tabela, com edição em lote.</span></div>
            <div><Icon name="wifiOff" /><b>Sem conexão</b><span>Consulte offline; o que salvar entra na fila e sincroniza depois.</span></div>
          </div>
        </section>

        <section className="lp-wrap lp-sec" id="privacidade">
          <h2>Um cofre, não uma vitrine</h2>
          <div className="lp-trust">
            {TRUST.map(([t, d]) => (
              <div key={t}><Icon name="lock" /><div><b>{t}</b><span>{d}</span></div></div>
            ))}
          </div>
          <p className="lp-small"><Link className="link" href="/privacidade">Ler os Termos de Uso e a Política de Privacidade</Link></p>
        </section>

        <section className="lp-wrap lp-sec" id="planos">
          <h2>Planos</h2>
          <div className="lp-plans">
            <article className="lp-plan">
              <header><h3>Grátis</h3><span className="seal good">Disponível</span></header>
              <p>Para montar e usar a sua biblioteca.</p>
              <ul>{FREE.map((x) => <li key={x}><Icon name="check" />{x}</li>)}</ul>
            </article>
            <article className="lp-plan pro">
              <header><h3>Pro</h3><span className="seal lime">Em breve</span></header>
              <p>Para quem faz do LinkBase o cofre de tudo.</p>
              <ul>{PRO.map((x) => <li key={x}><Icon name="check" />{x}</li>)}</ul>
            </article>
          </div>
          <p className="lp-small">Mudar de plano nunca apaga o que você já guardou.</p>
        </section>

        <section className="lp-wrap lp-final">
          <h2><em>Meu conhecimento, organizado.</em></h2>
          <Cta big />
        </section>
      </main>

      <footer className="lp-foot">
        <div className="lp-wrap lp-foot-in">
          <span className="lp-brand"><Logo size={22} /><span>LinkBase</span></span>
          <nav aria-label="Rodapé"><Link href="/privacidade">Termos e Privacidade</Link><Link href="/login">Entrar</Link></nav>
        </div>
      </footer>
    </div>
  );
}
