"use client";
import { useCallback, useEffect, useState } from "react";
import { api, toast } from "@/client/api";
import { Icon } from "@/components/icons";
import { ExtensionTokens } from "@/components/ExtensionTokens";
import { EXT_IDS, EXT_STORE_URL, EXT_VERSION, EXT_ZIP } from "@/lib/extension";

type Ping = { ok: boolean; version: string; connected: boolean; email: string | null };
type ChromeRuntime = { sendMessage: (id: string, msg: unknown, cb: (r: unknown) => void) => void; lastError?: { message: string } };

const runtime = () => (globalThis as unknown as { chrome?: { runtime?: ChromeRuntime } }).chrome?.runtime;
const askOne = <T,>(id: string, msg: unknown): Promise<T | null> =>
  new Promise((ok) => {
    const rt = runtime();
    if (!rt?.sendMessage) return ok(null);
    try {
      rt.sendMessage(id, msg, (r) => ok(rt.lastError ? null : (r as T)));
    } catch {
      ok(null);
    }
  });
// Instalada pela loja ou em modo desenvolvedor, o ID é diferente: tenta cada um.
async function ask<T>(msg: unknown): Promise<T | null> {
  for (const id of EXT_IDS) {
    const r = await askOne<T>(id, msg);
    if (r) return r;
  }
  return null;
}
const browserLabel = () => {
  const ua = navigator.userAgent;
  return /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome" : "Navegador";
};

export default function ExtensionPage() {
  const [ping, setPing] = useState<Ping | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [k, setK] = useState(0);
  const [browser, setBrowser] = useState("Chrome");

  const check = useCallback(async () => setPing(await ask<Ping>({ type: "linkbase:ping" })), []);
  useEffect(() => {
    setBrowser(browserLabel());
    check();
    const t = setInterval(check, 4000);
    return () => clearInterval(t);
  }, [check]);

  const newToken = async () => {
    const date = new Date().toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" });
    return api<{ token: string }>("ext/tokens", { body: { name: `${browserLabel()} · ${date}` } });
  };

  const connect = async () => {
    setBusy(true);
    try {
      const { token } = await newToken();
      const r = await ask<{ ok: boolean; email?: string; error?: string }>({ type: "linkbase:connect", token });
      if (r?.ok) {
        toast("Extensão conectada. Já pode salvar páginas.");
        setCode(null);
      } else {
        setCode(token);
        toast(r?.error || "A extensão não respondeu. Use o código abaixo nas opções da extensão.", { error: !r });
      }
      setK((x) => x + 1);
      check();
    } catch (e) {
      toast((e as Error).message, { error: true });
    } finally {
      setBusy(false);
    }
  };

  const showCode = async () => {
    try {
      setCode((await newToken()).token);
      setK((x) => x + 1);
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  };

  const copy = async (text: string, msg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(msg);
    } catch {
      toast("Não foi possível copiar.", { error: true });
    }
  };

  const installed = !!ping?.ok;
  const outdated = installed && ping!.version !== EXT_VERSION;
  const extPage = browser === "Edge" ? "edge://extensions" : "chrome://extensions";

  return (
    <div className="content" style={{ maxWidth: 940 }}>
      <div className="page-head">
        <div>
          <h1>Extensão do navegador</h1>
          <p className="sub">Salve qualquer aba no LinkBase com um clique. A extensão lê a página no seu navegador — inclusive o que exige login — e envia texto, metadados, trechos, imagens, código e, se quiser, um print.</p>
        </div>
      </div>

      <div className={`notice ${installed && ping!.connected ? "" : "warn"}`} style={{ marginBottom: 22 }} role="status">
        <Icon name={installed && ping!.connected ? "check" : "info"} />
        <div>
          {ping === undefined ? "Procurando a extensão…"
            : !installed ? <><b>Extensão não encontrada neste navegador.</b> Siga os passos abaixo. Funciona no Chrome e no Edge, no computador.</>
            : ping!.connected ? <><b>Conectada{ping!.email ? ` como ${ping!.email}` : ""}.</b> Versão {ping!.version}. Use o ícone do LinkBase ou <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd>.</>
            : <><b>Extensão instalada (versão {ping!.version}), ainda não conectada.</b> Falta o passo 3.</>}
          {outdated && <div style={{ marginTop: 6 }}>Há uma versão nova ({EXT_VERSION}). Baixe de novo, substitua a pasta e clique em “Atualizar” na página de extensões.</div>}
        </div>
      </div>

      <ol className="steps">
        <li className={installed ? "done" : ""}>
          <div className="steps-h"><span className="steps-n">1</span><b>Baixe a extensão</b></div>
          {EXT_STORE_URL ? (
            <>
              <p className="muted">Instale pela Chrome Web Store: atualiza sozinha e dispensa o modo desenvolvedor. Depois, vá ao passo 3.</p>
              <a className="btn primary sm" href={EXT_STORE_URL} target="_blank" rel="noopener noreferrer"><Icon name="download" /> Instalar na Chrome Web Store</a>
              <p className="muted" style={{ fontSize: "calc(13 * var(--u))", marginTop: 10 }}>Prefere instalar manualmente? <a href={`${EXT_ZIP}?v=${EXT_VERSION}`} download>Baixar o arquivo {EXT_VERSION}</a> e siga o passo 2.</p>
            </>
          ) : (
            <>
              <p className="muted">Arquivo de 60 KB. Descompacte numa pasta que não vai apagar (ex.: Documentos/LinkBase).</p>
              <a className="btn primary sm" href={`${EXT_ZIP}?v=${EXT_VERSION}`} download><Icon name="download" /> Baixar extensão {EXT_VERSION}</a>
            </>
          )}
        </li>
        <li className={installed ? "done" : ""}>
          <div className="steps-h"><span className="steps-n">2</span><b>Instale no {browser}</b></div>
          <ol className="substeps">
            <li>Abra <code>{extPage}</code> numa aba nova <button className="btn sm ghost" onClick={() => copy(extPage, "Endereço copiado. Cole numa aba nova.")}><Icon name="copy" /> Copiar</button></li>
            <li>Ative <b>Modo do desenvolvedor</b> (canto {browser === "Edge" ? "esquerdo" : "superior direito"}).</li>
            <li>Clique em <b>Carregar sem compactação</b> e escolha a pasta <code>linkbase-extensao</code> que tem o arquivo <code>manifest.json</code> dentro.</li>
            <li>Fixe o ícone do LinkBase na barra (ícone de quebra-cabeça → alfinete).</li>
          </ol>
          <p className="muted" style={{ fontSize: "calc(13 * var(--u))" }}>Sem custo e sem loja: o navegador pode exibir um aviso sobre extensões em modo desenvolvedor. É esperado.</p>
        </li>
        <li className={installed && ping!.connected ? "done" : ""}>
          <div className="steps-h"><span className="steps-n">3</span><b>Conecte à sua conta</b></div>
          <p className="muted">Cria uma chave só para este navegador. Ela salva e consulta páginas; não altera configurações nem apaga nada.</p>
          <div className="row-gap">
            <button className="btn primary sm" disabled={!installed || busy} onClick={connect}>{installed && ping!.connected ? "Reconectar" : "Conectar extensão"}</button>
            <button className="btn sm ghost" onClick={showCode}>Gerar código manual</button>
          </div>
          {code && (
            <div className="code-box">
              <code>{code}</code>
              <button className="btn sm" onClick={() => copy(code, "Código copiado.")}><Icon name="copy" /> Copiar</button>
              <p className="muted" style={{ fontSize: "calc(12.5 * var(--u))", margin: "6px 0 0", width: "100%" }}>Cole nas opções da extensão (ícone → engrenagem). Ele aparece só agora; guarde-o fora daqui.</p>
            </div>
          )}
        </li>
      </ol>

      <section className="panel" style={{ marginTop: 28 }}>
        <header><h2>O que a extensão guarda</h2></header>
        <div className="ext-grid">
          {[
            ["file", "Texto legível", "O artigo ou conteúdo principal, sem menus e anúncios — também de páginas com login."],
            ["braces", "Dados estruturados", "Preço, autor, data, nota e tipo declarados pela página (schema.org)."],
            ["note", "Trechos", "Selecione um texto e salve: ele vira destaque na ficha."],
            ["video", "Imagens e vídeos", "Endereços das imagens principais e vídeos incorporados."],
            ["prompt", "Código", "Blocos de código como texto — nunca executados."],
            ["eye", "Print", "A área visível como imagem. Ligado por padrão em sites que o servidor não lê."],
          ].map(([ic, t, d]) => (
            <div key={t} className="ext-item"><Icon name={ic} /><div><b>{t}</b><span>{d}</span></div></div>
          ))}
        </div>
        <p className="label" style={{ marginTop: 14 }}>Não são enviados: valores de formulários, campos ocultos, senhas, tokens e scripts da página. Sites da sua lista de exclusão nunca são lidos.</p>
      </section>

      <section className="panel" style={{ marginTop: 18 }}>
        <header><h2>Atalhos</h2></header>
        <div className="ext-keys">
          <span><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd></span><span>Abrir o salvamento com opções</span>
          <span><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd></span><span>Salvar direto, sem janela</span>
          <span>Botão direito</span><span>Salvar página, trecho, link ou imagem</span>
        </div>
      </section>

      <section className="panel" style={{ marginTop: 18 }}>
        <header><h2>Navegadores conectados</h2></header>
        <ExtensionTokens reloadKey={k} />
      </section>
    </div>
  );
}
