"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "@/client/api";
import { Icon } from "@/components/icons";

// Apple Shortcuts é a única forma de pôr o LinkBase na folha de compartilhamento do
// iPhone: o Safari não implementa a Web Share Target API, e o pedido está aberto no
// WebKit desde 2019 sem responsável.
//
// O atalho não guarda chave nenhuma. Ele abre a tela de captura usando a sessão que já
// está no iPhone, e passa a referência num fragmento de URL (depois do "#"), que o
// navegador não envia ao servidor: fora do log de acesso e fora do cabeçalho Referer.
export default function Page() {
  const [base, setBase] = useState("");
  useEffect(() => setBase(location.origin), []);
  const acao = `${base}/compartilhar#via=atalho&url=`;

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(acao);
      toast("Endereço copiado. Cole na ação Texto e acrescente a Entrada do Atalho no final.");
    } catch {
      toast("Não foi possível copiar. Selecione o texto e copie à mão.", { error: true });
    }
  };

  return (
    <div className="content" style={{ maxWidth: 820 }}>
      <div className="page-head">
        <div>
          <h1>Atalho do iPhone</h1>
          <p className="sub">Põe <b>Salvar no LinkBase</b> na folha de compartilhamento do iOS, ao lado de Mensagens e Notas. Funciona no Instagram, Safari, YouTube, LinkedIn, WhatsApp, Threads e em qualquer app com o botão compartilhar.</p>
        </div>
      </div>

      <div className="notice" style={{ marginBottom: 22 }}>
        <Icon name="info" />
        <div>No Android não é preciso atalho: instale o LinkBase pela tela inicial e ele já aparece sozinho no menu compartilhar. <Link className="link" href="/extensao">No computador, use a extensão.</Link></div>
      </div>

      <p className="muted" style={{ marginTop: 0 }}>Duas ações, dois minutos. O atalho abre a tela de captura já preenchida: você vê o endereço, escolhe coleção e anotação e toca em salvar. Usa a sessão que já está no seu iPhone — <b>nenhuma senha, chave ou token fica guardado no atalho</b>.</p>

      <ol className="steps">
        <li>
          <div className="steps-h"><span className="steps-n">1</span><b>Crie o atalho</b></div>
          <ol className="substeps">
            <li>Abra o app <b>Atalhos</b> e toque em <b>+</b>, no canto superior direito.</li>
            <li>Toque no nome no topo, escolha <b>Renomear</b> e digite <b>Salvar no LinkBase</b>.</li>
          </ol>
        </li>
        <li>
          <div className="steps-h"><span className="steps-n">2</span><b>Faça o atalho aparecer no compartilhar</b></div>
          <ol className="substeps">
            <li>Toque no nome do atalho e escolha <b>Detalhes</b>.</li>
            <li>Ligue <b>Mostrar na Folha de Compartilhamento</b>.</li>
            <li>Em <b>Tipos de entrada aceitos</b>, deixe marcados <b>URLs</b> e <b>Texto</b> e desmarque o resto.</li>
          </ol>
        </li>
        <li>
          <div className="steps-h"><span className="steps-n">3</span><b>Adicione as duas ações</b></div>
          <ol className="substeps">
            <li>Busque <b>Texto</b> e adicione. No campo, cole o endereço abaixo e, <b>colado no final, sem espaço</b>, toque em <b>Entrada do Atalho</b> na barra de variáveis.</li>
            <li>Busque <b>Abrir URLs</b> e adicione abaixo. Ele usa o resultado da ação anterior.</li>
          </ol>
          <div className="code-box">
            <code>{acao}</code>
            <button className="btn sm" onClick={copiar}><Icon name="copy" /> Copiar</button>
          </div>
        </li>
        <li>
          <div className="steps-h"><span className="steps-n">4</span><b>Teste</b></div>
          <p className="muted">Abra um post no Instagram, toque em compartilhar e role até <b>Salvar no LinkBase</b>. A tela de captura abre com o endereço já preenchido.</p>
        </li>
      </ol>

      <section className="panel" style={{ marginTop: 26 }}>
        <header><h2>Por que depois do “#”</h2></header>
        <p className="muted" style={{ margin: 0 }}>O que vem depois do <code>#</code> num endereço é um fragmento: o navegador guarda para si e <b>não envia ao servidor</b>. O link que você compartilhou fica fora do log de acesso do LinkBase e fora do cabeçalho <code>Referer</code> que o navegador manda para outros sites. Ele continua aparecendo no histórico do Safari no seu aparelho, como qualquer página que você abre — se isso incomodar num caso específico, use o modo privado ou apague a entrada.</p>
      </section>

      <section className="panel" style={{ marginTop: 18 }}>
        <header><h2>Se a sessão tiver expirado</h2></header>
        <p className="muted" style={{ margin: 0 }}>O atalho leva você ao login e, depois de entrar, volta sozinho para a tela de captura com o endereço preservado. Nada do que você compartilhou se perde.</p>
      </section>

      <section className="panel" style={{ marginTop: 18 }}>
        <header><h2>Por que não salvar sem abrir o app</h2></header>
        <p className="muted" style={{ margin: 0 }}>Daria: bastaria o atalho chamar a API com uma chave de captura no cabeçalho. Mas essa chave ficaria guardada dentro do atalho, em texto, no aparelho — e uma chave permanente num lugar que você não controla é um risco que a economia de um toque não paga. Se um dia isso fizer sentido para um volume alto de capturas, o caminho certo é uma chave com validade curta, renovada pelo próprio app.</p>
      </section>

      <section className="panel" style={{ marginTop: 18 }}>
        <header><h2>O que o atalho envia</h2></header>
        <p className="muted" style={{ margin: 0 }}>Só o endereço e o texto que você mandou compartilhar, mais a anotação que você digitar na tela. O atalho não lê a página, não acessa sua biblioteca e não envia nada em segundo plano. A leitura da página, quando acontece, é feita pelo servidor do LinkBase, com as mesmas proteções de sempre.</p>
      </section>
    </div>
  );
}
