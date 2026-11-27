"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api, toast } from "@/client/api";
import { Icon } from "@/components/icons";

// Apple Shortcuts é a forma de pôr o LinkBase na folha de compartilhamento do iPhone:
// o Safari no iOS ainda não implementa a Web Share Target API.
export default function Page() {
  const [base, setBase] = useState("");
  const [modo, setModo] = useState<"simples" | "direto">("simples");
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setBase(location.origin), []);

  const copy = async (t: string, msg: string) => {
    try {
      await navigator.clipboard.writeText(t);
      toast(msg);
    } catch {
      toast("Não foi possível copiar. Selecione o texto e copie à mão.", { error: true });
    }
  };
  const gerar = async () => {
    setBusy(true);
    try {
      const r = await api<{ token: string }>("ext/tokens", { body: { name: "Atalho do iPhone", scopes: ["captura"] } });
      setToken(r.token);
    } catch (e) {
      toast((e as Error).message, { error: true });
    } finally {
      setBusy(false);
    }
  };

  const urlSimples = `${base}/compartilhar?via=atalho&url=`;
  const urlDireto = `${base}/api/capture/share`;

  return (
    <div className="content" style={{ maxWidth: 820 }}>
      <div className="page-head">
        <div>
          <h1>Atalho do iPhone</h1>
          <p className="sub">Põe <b>Salvar no LinkBase</b> na folha de compartilhamento do iOS, ao lado de Mensagens e Notas. Funciona no Instagram, Safari, YouTube, LinkedIn, WhatsApp, Threads e em qualquer app que tenha o botão compartilhar.</p>
        </div>
      </div>

      <div className="notice" style={{ marginBottom: 22 }}>
        <Icon name="info" />
        <div>No Android não é preciso atalho: instale o LinkBase pela tela inicial e ele já aparece sozinho no menu compartilhar. <Link className="link" href="/extensao">No computador, use a extensão.</Link></div>
      </div>

      <div className="chips" style={{ marginBottom: 18 }}>
        <button type="button" className={`chip${modo === "simples" ? " on" : ""}`} aria-pressed={modo === "simples"} onClick={() => setModo("simples")}>Abrindo o LinkBase (recomendado)</button>
        <button type="button" className={`chip${modo === "direto" ? " on" : ""}`} aria-pressed={modo === "direto"} onClick={() => setModo("direto")}>Sem abrir o app (avançado)</button>
      </div>

      {modo === "simples" ? (
        <>
          <p className="muted" style={{ marginTop: 0 }}>O atalho abre a tela de captura do LinkBase já preenchida: você vê o endereço, escolhe coleção e anotação e toca em salvar. Usa a sessão que já está no seu iPhone — <b>nenhuma senha ou chave fica guardada no atalho</b>.</p>
          <ol className="steps">
            <li>
              <div className="steps-h"><span className="steps-n">1</span><b>Abra o app Atalhos e crie um atalho</b></div>
              <ol className="substeps">
                <li>Toque em <b>+</b> no canto superior direito.</li>
                <li>Toque no nome do atalho no topo, escolha <b>Renomear</b> e digite <b>Salvar no LinkBase</b>.</li>
              </ol>
            </li>
            <li>
              <div className="steps-h"><span className="steps-n">2</span><b>Deixe o atalho aparecer no compartilhar</b></div>
              <ol className="substeps">
                <li>Toque no nome do atalho → <b>Detalhes</b> (ícone <Icon name="info" size={14} />).</li>
                <li>Ligue <b>Mostrar na Folha de Compartilhamento</b>.</li>
                <li>Em <b>Tipos de entrada aceitos</b>, deixe marcados <b>URLs</b> e <b>Texto</b> e desmarque o resto.</li>
              </ol>
            </li>
            <li>
              <div className="steps-h"><span className="steps-n">3</span><b>Adicione as duas ações</b></div>
              <ol className="substeps">
                <li>Busque <b>Texto</b> e adicione. No campo, cole o endereço abaixo e, logo depois dele, toque em <b>Entrada do Atalho</b> na barra de variáveis.</li>
                <li>Busque <b>Abrir URLs</b> e adicione abaixo. Ele usa o resultado da ação anterior.</li>
              </ol>
              <div className="code-box">
                <code>{urlSimples}</code>
                <button className="btn sm" onClick={() => copy(urlSimples, "Endereço copiado. Cole na ação Texto e acrescente a Entrada do Atalho no final.")}><Icon name="copy" /> Copiar</button>
                <p className="muted" style={{ fontSize: 12.5, margin: "6px 0 0", width: "100%" }}>A Entrada do Atalho entra <b>colada no final</b>, sem espaço.</p>
              </div>
            </li>
            <li>
              <div className="steps-h"><span className="steps-n">4</span><b>Teste</b></div>
              <p className="muted">Abra um post no Instagram, toque em compartilhar, role até <b>Salvar no LinkBase</b>. A tela de captura abre com o endereço já preenchido.</p>
            </li>
          </ol>
          <section className="panel" style={{ marginTop: 26 }}>
            <header><h2>Se a sessão tiver expirado</h2></header>
            <p className="muted" style={{ margin: 0 }}>O atalho leva você ao login e, depois de entrar, volta sozinho para a tela de captura com o endereço preservado. Nada do que você compartilhou se perde.</p>
          </section>
        </>
      ) : (
        <>
          <p className="muted" style={{ marginTop: 0 }}>Salva sem abrir o LinkBase: o atalho fala direto com a API e mostra uma notificação com o resultado. Em troca, <b>uma chave de captura fica guardada dentro do atalho</b>, no seu iPhone.</p>
          <div className="notice warn" style={{ marginBottom: 18 }}>
            <Icon name="warning" />
            <div>A chave salva e consulta referências na sua conta. Ela não apaga nada, não muda configurações e não lê outras contas — mas quem tiver acesso ao seu iPhone desbloqueado pode vê-la dentro do atalho. Dá para revogá-la a qualquer momento em <Link className="link" href="/configuracoes">Configurações → Integrações</Link>.</div>
          </div>
          <ol className="steps">
            <li>
              <div className="steps-h"><span className="steps-n">1</span><b>Gere a chave do atalho</b></div>
              <div className="row-gap"><button className="btn primary sm" onClick={gerar} disabled={busy}><Icon name="plus" /> Gerar chave do atalho</button></div>
              {token && (
                <div className="notice warn" style={{ marginTop: 10 }}>
                  <Icon name="warning" />
                  <div>
                    <b>Copie agora: este valor não aparece de novo.</b>
                    <code style={{ display: "block", margin: "8px 0", wordBreak: "break-all" }}>{token}</code>
                    <button className="btn sm" onClick={() => copy(token, "Chave copiada.")}><Icon name="copy" /> Copiar</button>{" "}
                    <button className="btn sm ghost" onClick={() => setToken(null)}>Já guardei</button>
                  </div>
                </div>
              )}
            </li>
            <li>
              <div className="steps-h"><span className="steps-n">2</span><b>Crie o atalho</b></div>
              <ol className="substeps">
                <li>Atalhos → <b>+</b> → renomeie para <b>Salvar no LinkBase</b>.</li>
                <li>Em <b>Detalhes</b>, ligue <b>Mostrar na Folha de Compartilhamento</b> e aceite <b>URLs</b> e <b>Texto</b>.</li>
              </ol>
            </li>
            <li>
              <div className="steps-h"><span className="steps-n">3</span><b>Ação “Obter conteúdo do URL”</b></div>
              <ol className="substeps">
                <li>URL: cole o endereço abaixo.</li>
                <li>Toque na seta para abrir as opções. <b>Método</b>: <code>POST</code>.</li>
                <li><b>Cabeçalhos</b>: chave <code>Authorization</code>, valor <code>Bearer</code> + espaço + a chave gerada no passo 1.</li>
                <li><b>Corpo da solicitação</b>: <code>JSON</code>. Campo <code>url</code> (Texto) = <b>Entrada do Atalho</b>. Campo <code>source</code> (Texto) = <code>atalho</code>.</li>
              </ol>
              <div className="code-box">
                <code>{urlDireto}</code>
                <button className="btn sm" onClick={() => copy(urlDireto, "Endereço da API copiado.")}><Icon name="copy" /> Copiar</button>
              </div>
            </li>
            <li>
              <div className="steps-h"><span className="steps-n">4</span><b>Mostre a confirmação</b></div>
              <ol className="substeps">
                <li>Busque <b>Obter valor do dicionário</b>, chave <code>message</code>, no resultado da ação anterior.</li>
                <li>Busque <b>Mostrar notificação</b> e use esse valor.</li>
              </ol>
              <p className="muted" style={{ fontSize: 13 }}>A notificação diz <i>Salvo no LinkBase como #42</i>, <i>Já estava salvo como #17</i> ou o motivo de não ter salvo.</p>
            </li>
          </ol>
          <section className="panel" style={{ marginTop: 26 }}>
            <header><h2>Se a chave for revogada</h2></header>
            <p className="muted" style={{ margin: 0 }}>A API responde <code>401</code> e o atalho mostra o erro. Gere outra chave aqui e troque o cabeçalho do atalho. O endereço e as demais ações continuam valendo.</p>
          </section>
        </>
      )}

      <section className="panel" style={{ marginTop: 26 }}>
        <header><h2>O que o atalho envia</h2></header>
        <p className="muted" style={{ margin: 0 }}>Só o endereço e o texto que você mandou compartilhar, mais a anotação que você digitar. O atalho não lê a página, não acessa sua biblioteca e não envia nada em segundo plano. A leitura da página, quando acontece, é feita pelo servidor do LinkBase, com as mesmas proteções de sempre.</p>
      </section>
    </div>
  );
}
