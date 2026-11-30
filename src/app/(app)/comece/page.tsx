"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useApi } from "@/client/api";
import { Icon } from "@/components/icons";
import { openAdd } from "@/components/Shell";

const STEPS = [
  { icon: "plus", t: "Salve", d: "Cole um link, uma lista ou mensagens inteiras do WhatsApp. Também dá para salvar pelo navegador, pelo celular ou importando seus favoritos." },
  { icon: "refresh", t: "O LinkBase lê e organiza", d: "Ele abre cada página, resume, identifica o tipo (ferramenta, guia, curso, repositório, artigo), classifica por categoria e detecta duplicados. Funciona sem IA." },
  { icon: "search", t: "Encontre", d: "Pesquise pelo nome, pela finalidade ou fazendo uma pergunta. Cada resultado explica por que apareceu." },
  { icon: "project", t: "Aplique", d: "Ligue referências aos seus projetos, monte coleções e gere prompts de implementação já combinando o que você guardou." },
];

const WAYS = [
  { icon: "plus", t: "Botão Adicionar", d: "Cole links, notas ou arquivos. Atalho: tecla N." },
  { icon: "copy", t: "Mensagens coladas", d: "Cole uma conversa do WhatsApp: todos os links são extraídos, com a data e a mensagem original." },
  { icon: "puzzle", t: "Extensão do navegador", d: "Salva a aba aberta lendo a página com a sua sessão (Chrome e Edge no computador).", href: "/extensao", cta: "Instalar a extensão" },
  { icon: "app", t: "Compartilhar do celular", d: "Android com o app instalado: Compartilhar → LinkBase. iPhone: atalho do app Atalhos.", href: "/compartilhar", cta: "Ver como configurar" },
  { icon: "upload", t: "Importar", d: "Favoritos do navegador (HTML), WhatsApp exportado, CSV, JSON, Markdown, TXT e PDFs.", href: "/importar", cta: "Ir para Importar" },
  { icon: "download", t: "Arrastar e soltar", d: "Solte links ou arquivos em qualquer tela do computador." },
];

const USES = [
  { t: "Estudar um assunto", d: "Reúna cursos, artigos, vídeos e documentação numa coleção e peça ao Assistente um plano de estudo com base no que já salvou." },
  { t: "Construir um projeto", d: "Cadastre o projeto e veja quais ferramentas, bibliotecas e guias guardados servem a ele, com o motivo de cada sugestão." },
  { t: "Escolher ferramentas", d: "Compare alternativas gratuitas, open source ou instaláveis entre tudo o que você já guardou antes de procurar de novo." },
  { t: "Reencontrar o que você viu", d: "Em vez de rolar conversas e favoritos, descreva o que lembra: “aquela ferramenta que transforma PDF em texto”." },
  { t: "Trabalho e entregas", d: "Guarde referências, normas, modelos e materiais de apoio ligados a cada cliente ou assunto, com suas anotações." },
  { t: "Reutilizar prompts", d: "Salve prompts que funcionam bem, com versões, e use-os de novo nos projetos." },
];

const SCREENS = [
  { icon: "home", t: "Início", d: "Busca, salvamento rápido e o que mudou recentemente." },
  { icon: "inbox", t: "Caixa de entrada", d: "O que precisa da sua decisão: itens a identificar, duplicados, links que mudaram." },
  { icon: "library", t: "Biblioteca", d: "Tudo o que você guardou, em lista, grade ou tabela, com filtros combinados." },
  { icon: "collection", t: "Coleções", d: "Grupos temáticos que você monta ou aceita como sugestão." },
  { icon: "project", t: "Projetos", d: "O que você está construindo ou estudando, com referências ligadas e explicadas.", id: "projetos" },
  { icon: "prompt", t: "Prompts", d: "Prompts salvos e versionados." },
  { icon: "assistant", t: "Assistente", d: "Responde perguntas citando as suas fichas e separa o que veio da biblioteca do que é externo." },
  { icon: "map", t: "Mapa de conhecimento", d: "Visualização das conexões reais entre referências, categorias e projetos. Aparece quando houver conteúdo." },
];

export default function GuidePage() {
  const { data } = useApi<{ counts: { total: number } }>("home");
  const total = data?.counts.total ?? 0;
  const [more, setMore] = useState(false);
  useEffect(() => { // âncoras para seções recolhidas (ex.: /comece#projetos) abrem o bloco e rolam até ele
    const id = location.hash.slice(1);
    const el = id ? document.getElementById(id) : null;
    if (el?.closest("details")) { setMore(true); setTimeout(() => el.scrollIntoView(), 0); }
  }, []);
  return (
    <div className="content guide">
      <div className="page-head">
        <div>
          <h1>Como usar o LinkBase</h1>
          <p className="sub">Um lugar único para guardar links, guias, ferramentas, cursos, prompts e repositórios — e voltar a eles quando precisar. Sua biblioteca começa vazia e cresce com o que você salvar.</p>
        </div>
        <div className="actions"><button className="btn primary" onClick={() => openAdd()}><Icon name="plus" /> Salvar meu primeiro link</button></div>
      </div>

      <h2 className="g-h">Primeiros passos</h2>
      <ol className="steps" aria-label="Primeiros passos">
        <li className={`step${total > 0 ? " done" : ""}`}>
          <b>1. Salve seu primeiro link</b>
          <p>{total > 0 ? "Pronto: sua biblioteca já tem conteúdo." : "Cole um link. O LinkBase lê a página, resume e classifica."}</p>
          {total === 0 && <button className="btn primary sm" onClick={() => openAdd()}><Icon name="plus" /> Salvar um link</button>}
        </li>
        <li className="step">
          <b>2. Abra a ficha</b>
          <p>Veja o resumo, a categoria e por que o item foi classificado assim.</p>
          {total > 0 && <Link className="btn sm" href="/biblioteca">Abrir a biblioteca</Link>}
        </li>
        <li className="step">
          <b>3. Pesquise com suas palavras</b>
          <p>Descreva o que lembra, como “aquela ferramenta que transforma PDF em texto”.</p>
          {total > 0 && <Link className="btn sm" href="/buscar">Pesquisar</Link>}
        </li>
      </ol>

      <section className="panel privacy" id="privacidade">
        <Icon name="check" size={20} />
        <div>
          <b>Tudo o que você salva é só seu.</b>
          <p>Cada conta tem a sua própria biblioteca, projetos, coleções, anotações e configurações. Nada é público nem compartilhado entre contas. Arquivos enviados ficam privados por padrão e só vão a um serviço de IA se você ativar e autorizar.</p>
        </div>
      </section>

      <h2 className="g-h">Como funciona</h2>
      <ol className="steps">
        {STEPS.map((s, i) => (
          <li key={s.t} className="step">
            <span className="n num">{i + 1}</span>
            <Icon name={s.icon} size={20} />
            <b>{s.t}</b>
            <p>{s.d}</p>
          </li>
        ))}
      </ol>

      <h2 className="g-h">Formas de salvar</h2>
      <div className="g-grid">
        {WAYS.map((w) => (
          <div key={w.t} className="g-card">
            <Icon name={w.icon} size={20} />
            <b>{w.t}</b>
            <p>{w.d}</p>
            {w.href && <Link className="btn sm" href={w.href}>{w.cta}</Link>}
          </div>
        ))}
      </div>

      <details className="g-more" open={more} onToggle={(e) => setMore(e.currentTarget.open)}>
        <summary>Saber mais: onde aplicar, cada tela, IA e atalhos</summary>
      <h2 className="g-h">Onde aplicar</h2>
      <div className="g-grid">
        {USES.map((u) => (
          <div key={u.t} className="g-card plain">
            <b>{u.t}</b>
            <p>{u.d}</p>
          </div>
        ))}
      </div>

      <h2 className="g-h">Cada tela, para quê</h2>
      <div className="g-list">
        {SCREENS.map((s) => (
          <div key={s.t} id={s.id} className="g-row">
            <Icon name={s.icon} size={18} />
            <span><b>{s.t}</b><span className="muted"> — {s.d}</span></span>
          </div>
        ))}
      </div>

      <h2 className="g-h">Inteligência artificial é opcional</h2>
      <section className="panel">
        <p style={{ margin: 0 }}>O LinkBase lê, classifica, relaciona e pesquisa sem IA. Se quiser resumos mais ricos, respostas redigidas e busca por significado, ative em <Link href="/configuracoes#ia">Configurações → Inteligência artificial</Link> com a sua própria chave. Nada é enviado a um provedor sem a sua autorização, e há limites diários e mensais de uso que você define.</p>
      </section>

      <h2 className="g-h">Atalhos</h2>
      <section className="panel">
        <div className="row-gap" style={{ gap: 16 }}>
          <span><kbd>⌘/Ctrl</kbd> <kbd>K</kbd> pesquisar</span>
          <span><kbd>N</kbd> adicionar</span>
          <span><kbd>/</kbd> pesquisar</span>
          <span><kbd>G</kbd> depois <kbd>H</kbd> <kbd>B</kbd> <kbd>E</kbd> <kbd>P</kbd> <kbd>C</kbd> <kbd>A</kbd> <kbd>M</kbd> <kbd>S</kbd> navegar</span>
        </div>
      </section>

      </details>

      <div className="row-gap" style={{ marginTop: 28 }}>
        <button className="btn primary" onClick={() => openAdd()}><Icon name="plus" /> Salvar meu primeiro link</button>
        <Link className="btn" href="/importar"><Icon name="upload" /> Importar o que já tenho</Link>
        <Link className="btn ghost" href="/">Ir para o início</Link>
      </div>
    </div>
  );
}
