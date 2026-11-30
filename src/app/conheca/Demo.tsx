"use client";

import { useRef, useState } from "react";
import { Icon, Logo } from "@/components/icons";

type Item = {
  id: string; callno: string; icon: string; title: string; tipo: string; seal: [string, string];
  oque: string; serve: string; usar: string; chips: string[]; colecao: string;
};

// Exemplos fixos da demonstração: três itens, sempre os mesmos, sem nenhuma chamada de rede.
const ITEMS: Item[] = [
  {
    id: "dv0042", callno: "DV·0042", icon: "github", title: "mozilla/readability", tipo: "Repositório", seal: ["good", "Disponível"],
    oque: "Biblioteca de código aberto que extrai o texto principal de uma página e descarta menu, anúncio e rodapé.",
    serve: "Tirar o texto limpo de páginas para modo de leitura, resumo e arquivo do artigo.",
    usar: "Instale pelo npm e passe o documento da página para a biblioteca.",
    chips: ["Desenvolvimento", "Repositório", "JavaScript"], colecao: "Leitor de artigos",
  },
  {
    id: "es0018", callno: "ES·0018", icon: "book", title: "Guia: Rotina de estudos que dura", tipo: "Artigo", seal: ["good", "Disponível"],
    oque: "Guia sobre revisão espaçada: por que repassar em intervalos crescentes fixa mais do que reler.",
    serve: "Montar uma rotina de estudos que caiba na semana e sobreviva à semana cheia.",
    usar: "Escolha os intervalos, marque no calendário e repasse só o que errou.",
    chips: ["Estudos", "Artigo", "Método"], colecao: "Rotina de estudos",
  },
  {
    id: "ia0009", callno: "IA·0009", icon: "prompt", title: "Prompt de revisão técnica de PR", tipo: "Prompt", seal: ["warn", "Privado"],
    oque: "Prompt que lê um pull request procurando regressão, caso de borda e teste que falta.",
    serve: "Revisão de código mais rápida antes de pedir a revisão de outra pessoa.",
    usar: "Cole o diff abaixo do prompt e peça os riscos em ordem de probabilidade.",
    chips: ["Desenvolvimento", "Prompt", "Revisão"], colecao: "Revisão de código",
  },
];

const TABS = ["1. Captura rápida", "2. Biblioteca em fichas", "3. Busca explicada"];
const QUERIES = ["extrair texto de página", "rotina de estudos", "revisão de código"];

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
// Radical de 5 letras: faz "revisão" encontrar "revisa" sem precisar de um indexador aqui.
const stemsOf = (q: string) => norm(q).split(/[^a-z0-9]+/).filter((w) => w.length >= 3).map((w) => w.slice(0, 5));

const CAMPOS: [string, (i: Item) => string][] = [["Título", (i) => i.title], ["O que é", (i) => i.oque], ["Para que serve", (i) => i.serve], ["Como usar", (i) => i.usar]];

function buscar(q: string) {
  const stems = stemsOf(q);
  if (!stems.length) return ITEMS.map((item) => ({ item, acertos: 0, motivo: "" }));
  const achados = [];
  for (const item of ITEMS) {
    const campos = CAMPOS.map(([label, get]) => [label, stems.filter((s) => norm(get(item)).includes(s)).length] as const);
    const melhor = campos.reduce((a, b) => (b[1] > a[1] ? b : a));
    const tag = item.chips.find((c) => stems.some((s) => norm(c).includes(s)));
    const noTipo = stems.some((s) => norm(item.tipo).includes(s));
    const acertos = stems.filter((s) => CAMPOS.some(([, get]) => norm(get(item)).includes(s)) || norm(item.tipo).includes(s) || item.chips.some((c) => norm(c).includes(s))).length;
    if (!acertos) continue;
    const onde = melhor[1] > 0 ? `Encontrado em “${melhor[0]}”` : noTipo ? "Encontrado no tipo" : "Encontrado na tag";
    achados.push({ item, acertos, motivo: `${onde} · Tipo: ${item.tipo} · Tag: ${tag || item.chips[item.chips.length - 1]}` });
  }
  return achados.sort((a, b) => b.acertos - a.acertos);
}

export function Demo() {
  const [tab, setTab] = useState(0);
  const [origem, setOrigem] = useState<"ext" | "zap">("ext");
  const [sel, setSel] = useState(ITEMS[0].id);
  const [q, setQ] = useState("");
  const abas = useRef<(HTMLButtonElement | null)[]>([]);

  const onKey = (e: React.KeyboardEvent) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const i = e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : d ? (tab + d + TABS.length) % TABS.length : -1;
    if (i < 0) return;
    e.preventDefault();
    setTab(i);
    abas.current[i]?.focus();
  };

  const item = ITEMS.find((x) => x.id === sel) || ITEMS[0];
  const res = buscar(q);

  return (
    <div className="dm">
      <div className="dm-tabs" role="tablist" aria-label="Etapas da demonstração" onKeyDown={onKey}>
        {TABS.map((t, i) => (
          <button key={t} ref={(el) => { abas.current[i] = el; }} type="button" role="tab" id={`dm-t${i}`} aria-controls={`dm-p${i}`}
            aria-selected={tab === i} tabIndex={tab === i ? 0 : -1} className={`chip${tab === i ? " on" : ""}`} onClick={() => setTab(i)}>
            {t}
          </button>
        ))}
      </div>

      {tab === 0 && (
        <div className="dm-panel" role="tabpanel" id="dm-p0" aria-labelledby="dm-t0" tabIndex={0}>
          <div className="chips">
            {([["ext", "Extensão do navegador"], ["zap", "Colar do WhatsApp"]] as const).map(([k, l]) => (
              <button key={k} type="button" className={`chip${origem === k ? " on" : ""}`} aria-pressed={origem === k} onClick={() => setOrigem(k)}>{l}</button>
            ))}
          </div>

          {origem === "ext" ? (
            <div className="dm-ext">
              <div className="dm-ext-h"><Logo size={18} /><b>LinkBase — Salvar no cofre</b><span className="seal good">Salvo em 2s</span></div>
              <div className="dm-ext-b">
                <span className="dm-lbl">Título limpo</span>
                <b>Rotina de estudos que dura: o método da revisão espaçada</b>
                <span className="dm-lbl">Trecho destacado</span>
                <blockquote>Repassar em intervalos crescentes fixa mais do que reler o mesmo material várias vezes seguidas.</blockquote>
                <div className="dm-ext-f"><span className="chip">Artigo</span><span className="chip">Estudos</span><span className="callno">ES·0018</span></div>
              </div>
              <p className="dm-foot"><Icon name="wifiOff" /><span>Sem conexão a captura entra na fila e sincroniza quando a rede voltar.</span></p>
            </div>
          ) : (
            <div className="dm-wa">
              <div className="lp-bubbles">
                <span>isso aqui é ouro pra revisar depois, olha esse guia https://exemplo.com/rotina-de-estudos</span>
                <span>e esse pra extrair texto de página github.com/mozilla/readability — ver dps</span>
              </div>
              <p className="lp-arrow" aria-hidden>↓</p>
              <ul className="dm-rows">
                {[ITEMS[1], ITEMS[0]].map((x) => (
                  <li key={x.id}><span className="callno">{x.callno}</span><Icon name={x.icon} /><b>{x.title}</b><span className="seal">{x.tipo}</span></li>
                ))}
              </ul>
              <p className="dm-foot"><Icon name="merge" /><span>Endereço que já está na biblioteca é reconhecido e não vira duplicata: a anotação nova entra na ficha que existe.</span></p>
            </div>
          )}
        </div>
      )}

      {tab === 1 && (
        <div className="dm-panel dm-lib" role="tabpanel" id="dm-p1" aria-labelledby="dm-t1" tabIndex={0}>
          <ul className="dm-list">
            {ITEMS.map((x) => (
              <li key={x.id}>
                <button type="button" className={x.id === sel ? "on" : ""} aria-current={x.id === sel} onClick={() => setSel(x.id)}>
                  <span className="callno">{x.callno}</span>
                  <b>{x.title}</b>
                  <span className="dm-meta">{x.tipo}</span>
                  <span className={`seal ${x.seal[0]}`}>{x.seal[1]}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="lp-ficha">
            <div className="lp-ficha-h"><span className="callno">{item.callno}</span><span className={`seal ${item.seal[0]}`}>{item.seal[1]}</span><span className="seal">{item.tipo}</span><span className="seal">Gratuito</span></div>
            <div className="lp-ficha-t"><Icon name={item.icon} /><b>{item.title}</b></div>
            <dl>
              <dt>O que é</dt><dd>{item.oque}</dd>
              <dt>Para que serve</dt><dd>{item.serve}</dd>
              <dt>Como usar</dt><dd>{item.usar}</dd>
            </dl>
            <div className="lp-ficha-f">{item.chips.map((c) => <span key={c} className="chip">{c}</span>)}</div>
            <p className="dm-col"><Icon name="project" /><span>Projeto: {item.colecao}</span></p>
          </div>
        </div>
      )}

      {tab === 2 && (
        <div className="dm-panel" role="tabpanel" id="dm-p2" aria-labelledby="dm-t2" tabIndex={0}>
          <div className="dm-search">
            <Icon name="search" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Procure pelo que você lembra" aria-label="Buscar nos exemplos da demonstração" />
            {q && <button type="button" className="btn icon sm" onClick={() => setQ("")} aria-label="Limpar a busca"><Icon name="x" /></button>}
          </div>
          <div className="chips dm-qs">
            {QUERIES.map((x) => <button key={x} type="button" className={`chip${q === x ? " on" : ""}`} onClick={() => setQ(x)}>{x}</button>)}
          </div>
          {res.length ? (
            <ul className="dm-res">
              {res.map(({ item: x, motivo }) => (
                <li key={x.id}>
                  <div className="dm-res-h"><span className="callno">{x.callno}</span><Icon name={x.icon} /><b>{x.title}</b><span className={`seal ${x.seal[0]}`}>{x.seal[1]}</span></div>
                  <p>{x.serve}</p>
                  {motivo && <p className="dm-why"><span className="dm-lbl">Por que apareceu</span>{motivo}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="dm-empty">Nada encontrado para <b>{q}</b> nos três exemplos desta demonstração.</p>
          )}
          <p className="dm-foot"><Icon name="info" /><span>{q ? "Na sua biblioteca a busca procura do mesmo jeito, em todos os campos da ficha." : "Escolha uma consulta ou digite a sua para ver o motivo de cada resultado."}</span></p>
        </div>
      )}
    </div>
  );
}
