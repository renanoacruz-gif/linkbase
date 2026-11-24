import Link from "next/link";
import { Icon } from "@/components/icons";
import { accessOf, Cta, Ficha, Foot, meta, Top, type SP } from "./shared";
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
  ["Respeito aos sites", "O LinkBase não contorna login, bloqueios ou páginas privadas."],
  ["Seus dados saem quando quiser", "Exportação completa em JSON, CSV, HTML e Markdown, em qualquer plano."],
  ["Sem venda de dados", "Nada é vendido nem usado para publicidade. Senhas e campos de formulário nunca são capturados."],
];

const FREE = ["Até 300 itens", "Importação, busca, coleções e projetos", "Extensão, painel lateral e fila offline", "10 capturas completas por mês", "Exportação e backup", "IA com a sua chave"];
const PRO = ["Itens ilimitados", "Capturas completas ilimitadas, com print", "5 GB para arquivos e prints", "Salvar várias abas de uma vez", "Verificação automática de links", "Acesso por API para assistentes"];

const FAQ: [string, string][] = [
  ["Onde o LinkBase funciona?", "No navegador do computador e do celular. A extensão de salvar com um clique é para Chrome e Edge no computador; no celular você instala como aplicativo e salva pelo menu Compartilhar. Também dá para colar mensagens do WhatsApp e importar favoritos, CSV, Markdown e PDFs."],
  ["Como funciona a lista de espera?", "Você deixa o e-mail e recebe um convite quando seu acesso for liberado. O convite chega como um link pronto, que já abre o cadastro. O acesso é por indicação e liberado aos poucos, para a ferramenta crescer no ritmo em que dá para cuidar dela."],
  ["Preciso de IA? E a minha chave?", "Não precisa: fichas, busca, coleções e projetos funcionam sem IA nenhuma. Se quiser resumos mais ricos, busca por significado e o assistente, você configura a chave do provedor que preferir, e ela fica só na sua conta. Itens marcados como privados não são enviados a serviços externos."],
  ["E se eu quiser sair ou mudar de plano?", "Você exporta tudo em JSON, CSV, HTML ou Markdown quando quiser, em qualquer plano. Mudar de plano ou deixar o Pro expirar nunca apaga o que você guardou: o que passa do limite continua lá, só não entram itens novos até você liberar espaço."],
];

export default async function LandingPage({ searchParams }: { searchParams: SP }) {
  const a = await accessOf(searchParams);
  return (
    <div className="lp">
      <a className="lp-skip" href="#conteudo">Pular para o conteúdo</a>
      <Top a={a} nav={[["#como-funciona", "Como funciona"], ["#recursos", "Recursos"], ["#privacidade", "Privacidade"], ["#planos", "Planos"], ["#perguntas", "Perguntas"]]} />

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

        <section className="lp-wrap lp-sec" id="perguntas">
          <h2>Perguntas frequentes</h2>
          <div className="lp-faq">
            {FAQ.map(([q, r]) => (
              <details key={q} name="faq">
                <summary>{q}<Icon name="chevronDown" /></summary>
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
