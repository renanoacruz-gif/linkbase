import Link from "next/link";
import { Icon } from "@/components/icons";
import { accessOf, Cta, Ficha, Foot, meta, Top, type SP } from "./shared";
import { Demo } from "./Demo";
import { BeforeAfter } from "./BeforeAfter";
import "./landing.css";

export const metadata = meta("LinkBase — Meu conhecimento, organizado.", "Guarde links, guias, repositórios e prompts em fichas claras e reencontre quando precisar. No computador, no celular e direto do navegador.", "/conheca");
export const dynamic = "force-dynamic"; // botões dependem de ALLOW_SIGNUP e da sessão em tempo de execução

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
  ["Respeito aos sites", "O servidor não contorna login. Já a extensão lê, no seu navegador, a página que você abre e manda salvar, inclusive as que exigem login, e envia o texto (e o print, se marcado) ao seu servidor LinkBase."],
  ["Seus dados saem quando quiser", "Exportação completa em JSON, CSV, HTML e Markdown, em qualquer plano."],
  ["Sem venda de dados", "Nada é vendido nem usado para publicidade. Senhas e campos de formulário nunca são capturados."],
];

const FREE = ["Até 300 itens", "Importação, busca, coleções e projetos", "Extensão, painel lateral e fila offline", "10 capturas completas por mês", "100 MB para arquivos e prints", "Exportação e backup", "IA com a sua chave"];
const PRO = ["Itens ilimitados", "Capturas completas ilimitadas, com print", "2 GB para arquivos e prints", "Salvar várias abas de uma vez", "Verificação automática de links", "Acesso por API para assistentes"];

const FAQ: [string, string][] = [
  ["Como funciona a lista de espera e o acesso por convite?", "O acesso está sendo liberado aos poucos para garantir estabilidade e ouvir quem usa no dia a dia. Quando chegar a sua vez, enviamos o convite direto para o e-mail cadastrado — sem spam e sem uso para outros fins."],
  ["Em quais navegadores e dispositivos o LinkBase funciona?", "Você pode usar no computador pela web, salvar páginas com a extensão para Chrome e Edge, instalar no celular como app (PWA) para salvar pelo menu Compartilhar e até colar mensagens do WhatsApp ou importar favoritos, CSV e PDF."],
  ["A inteligência artificial tem acesso a tudo o que eu salvo?", "Não. A IA vem desligada por padrão. Se quiser usar resumos ou assistente, você conecta a chave do provedor que preferir (BYOK). Itens marcados como privados nunca saem do LinkBase."],
  ["O que acontece se eu atingir os 300 itens do plano Grátis ou mudar de plano?", "Nada do que você salvou é apagado. Mudar de plano nunca remove seus itens, anotações ou coleções — o limite vale apenas para adicionar novos registros acima da cota do plano Grátis."],
  ["Consigo exportar minha biblioteca se quiser sair?", "Sim, a qualquer momento e em qualquer plano (inclusive no Grátis). Você pode exportar tudo em JSON, CSV, HTML e Markdown, sem ficar preso à plataforma."],
  ["Salvar páginas com comandos, scripts ou acesso restrito é seguro?", "Sim. Comandos, scripts e instaladores são guardados apenas como texto — nada é executado. O LinkBase também não captura senhas ou campos de formulário, e o servidor não tenta contornar login ou bloqueios de sites. A extensão, porém, lê no seu navegador o que você abre, inclusive páginas em que você está logado, e envia o texto ao servidor quando você manda salvar."],
];

export default async function LandingPage({ searchParams }: { searchParams: SP }) {
  const a = await accessOf(searchParams);
  return (
    <div className="lp">
      <a className="lp-skip" href="#conteudo">Pular para o conteúdo</a>
      <Top a={a} nav={[["#como-funciona", "Como funciona"], ["#recursos", "Recursos"], ["#privacidade", "Privacidade"], ["#planos", "Planos"], ["#duvidas", "Dúvidas"]]} />

      <main id="conteudo">
        <section className="lp-wrap lp-hero">
          <div>
            <span className="seal lime">Biblioteca pessoal de links</span>
            <h1>Tudo o que você salva, <em>encontrado quando precisa.</em></h1>
            <p className="lp-lead">O LinkBase guarda links, guias, repositórios, prompts e documentos e transforma cada um em uma ficha clara: o que é, para que serve e como usar. No computador, no celular e direto do navegador.</p>
            <Cta a={a} big source="conheca" />
          </div>
          <Ficha />
        </section>

        <section className="lp-wrap lp-sec" id="como-funciona">
          <h2>Como funciona</h2>
          <ol className="lp-steps">
            {STEPS.map(([t, d, ic], i) => (
              <li key={t}><span className="lp-n">{i + 1}</span><Icon name={ic} /><h3>{t}</h3><p>{d}</p></li>
            ))}
          </ol>
          <BeforeAfter />
        </section>

        <section className="lp-wrap lp-sec" id="demonstracao">
          <div className="lp-head">
            <p className="lp-eyebrow">Por dentro do cofre</p>
            <h2>Veja como um link vira <em>ficha buscável.</em></h2>
            <p className="lp-sub">Clique nas etapas abaixo para testar o fluxo sem criar conta.</p>
          </div>
          <Demo />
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
              <div className="lp-plan-h"><h3>Grátis</h3><span className="seal good">Disponível</span></div>
              <p>Para montar e usar a sua biblioteca.</p>
              <ul>{FREE.map((x) => <li key={x}><Icon name="check" />{x}</li>)}</ul>
            </article>
            <article className="lp-plan pro">
              <div className="lp-plan-h"><h3>Pro</h3><span className="seal lime">Em breve</span></div>
              <p>Para quem faz do LinkBase o cofre de tudo.</p>
              <ul>{PRO.map((x) => <li key={x}><Icon name="check" />{x}</li>)}</ul>
            </article>
          </div>
          <p className="lp-small">Mudar de plano nunca apaga o que você já guardou.</p>
        </section>

        <section className="lp-wrap lp-sec" id="duvidas">
          <div className="lp-head">
            <p className="lp-eyebrow">Dúvidas frequentes</p>
            <h2>Perguntas comuns</h2>
          </div>
          <div className="lp-faq">
            {FAQ.map(([q, r]) => (
              <details key={q} name="faq">
                <summary>{q}<span className="dm-pm" aria-hidden /></summary>
                <p>{r}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="lp-wrap lp-final">
          <h2><em>Meu conhecimento, organizado.</em></h2>
          <Cta a={a} big source="conheca" id="email-fim" />
        </section>
      </main>

      <Foot />
    </div>
  );
}
