"use client";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/client/api";
import { shareCapture, type ShareResult } from "@/client/sync";
import { Icon, Logo } from "@/components/icons";
import { extractUrls, hostLabel } from "@/lib/text";

// Nome humano da plataforma de onde veio o conteúdo. O Android não informa o app que
// compartilhou, então a origem é lida do próprio endereço.
const PLATAFORMAS: [RegExp, string][] = [
  [/(^|\.)instagram\.com$/, "Instagram"],
  [/(^|\.)(youtube\.com|youtu\.be)$/, "YouTube"],
  [/(^|\.)linkedin\.com$/, "LinkedIn"],
  [/(^|\.)(threads\.net|threads\.com)$/, "Threads"],
  [/(^|\.)(x\.com|twitter\.com)$/, "X"],
  [/(^|\.)tiktok\.com$/, "TikTok"],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, "WhatsApp"],
  [/(^|\.)github\.com$/, "GitHub"],
  [/(^|\.)(reddit\.com|redd\.it)$/, "Reddit"],
  [/(^|\.)medium\.com$/, "Medium"],
];
const VIAS: Record<string, string> = {
  atalho: "pelo atalho do iPhone",
  extensao: "pela extensão do navegador",
  pwa: "pelo app instalado",
  compartilhar: "pelo menu de compartilhamento",
};

function origemDe(url: string | null, via: string) {
  const host = url ? hostLabel(new URL(url).hostname) : null;
  const nome = host ? PLATAFORMAS.find(([re]) => re.test(host))?.[1] || host : null;
  const canal = VIAS[via] || VIAS.compartilhar;
  return nome ? `${nome} · compartilhado ${canal}` : `Compartilhado ${canal}`;
}

type Col = { id: string; name: string };

type Payload = { url: string; text: string; title: string; via: string; receivedAt: string };
const VAZIO: Payload = { url: "", text: "", title: "", via: "compartilhar", receivedAt: "" };

// O conteúdo compartilhado chega por três caminhos, nesta ordem de preferência:
//
// 1. cache do service worker, quando o Android entregou por POST (`?sw=1`). É o caminho
//    bom: nada do que foi compartilhado passa pela barra de endereços.
// 2. fragmento da URL (`#url=...`), usado pelo atalho do iPhone. O fragmento não é
//    enviado ao servidor nem viaja no cabeçalho Referer; fica só no histórico local.
// 3. parâmetros de consulta, que a extensão e os links manuais ainda usam.
async function lerCompartilhado(sp: URLSearchParams): Promise<Payload> {
  if (sp.get("sw") === "1" && typeof caches !== "undefined") {
    try {
      const c = await caches.open("lb-share-v1");
      const r = await c.match("/__compartilhado");
      if (r) {
        const d = await r.json();
        await c.delete("/__compartilhado");
        return { url: d.url || "", text: d.text || "", title: d.title || "", via: "compartilhar", receivedAt: d.received_at || "" };
      }
    } catch {
      /* cache indisponível: cai nos outros caminhos */
    }
  }
  const frag = new URLSearchParams(location.hash.replace(/^#/, ""));
  if (frag.get("url") || frag.get("text")) {
    const p = { url: frag.get("url") || "", text: frag.get("text") || "", title: frag.get("title") || "", via: frag.get("via") || "atalho", receivedAt: new Date().toISOString() };
    // Tira o fragmento da entrada atual do histórico: o endereço não precisa ficar na barra.
    history.replaceState(null, "", location.pathname + location.search);
    return p;
  }
  return { url: sp.get("url") || "", text: sp.get("text") || "", title: sp.get("title") || "", via: sp.get("via") || sp.get("source") || "compartilhar", receivedAt: new Date().toISOString() };
}

function Inner() {
  const sp = useSearchParams();
  const router = useRouter();
  const [carga, setCarga] = useState<Payload | null>(null);
  const falhaSw = sp.get("sw") === "erro";

  // Lê uma vez só. O cache do service worker é consumido na leitura e o fragmento é
  // apagado da barra de endereços, então uma segunda execução acharia tudo vazio e
  // limparia a tela por baixo do usuário.
  const lido = useRef(false);
  useEffect(() => {
    if (lido.current) return;
    lido.current = true;
    let vivo = true;
    lerCompartilhado(new URLSearchParams(Array.from(sp.entries()))).then((p) => vivo && setCarga(p));
    return () => {
      vivo = false;
    };
  }, [sp]);

  const { url: paramUrl, text: paramText, title: paramTitle, via, receivedAt } = carga || VAZIO;

  // Instagram, WhatsApp e Threads mandam o endereço dentro de "text"; alguns apps mandam só o título.
  const bruto = [paramUrl, paramText, paramTitle].filter(Boolean).join("\n");
  const urls = useMemo(() => {
    const achados = extractUrls(bruto);
    return paramUrl && !achados.includes(paramUrl) ? [paramUrl, ...achados] : achados;
  }, [bruto, paramUrl]);
  const principal = urls[0] || null;
  const vazio = !bruto.trim();

  const [nota, setNota] = useState("");
  const [colecao, setColecao] = useState("");
  const [cols, setCols] = useState<Col[]>([]);
  const [colsErro, setColsErro] = useState(false);
  const [dup, setDup] = useState<{ seq: number; title: string | null } | null>(null);
  const [fase, setFase] = useState<"form" | "salvando" | "pronto">("form");
  const [res, setRes] = useState<ShareResult | null>(null);
  const [erro, setErro] = useState("");
  const salvo = useRef(false);

  useEffect(() => {
    api<{ collections: Col[] }>("collections").then((d) => { setCols(d.collections || []); setColsErro(false); }).catch(() => setColsErro(true));
  }, []);

  // Aviso de duplicata antes de salvar: o usuário decide se quer salvar mesmo assim.
  useEffect(() => {
    if (!principal) return;
    let vivo = true;
    api<{ saved: boolean; item?: { seq: number; title: string | null } }>(`capture/lookup?url=${encodeURIComponent(principal)}`)
      .then((d) => vivo && setDup(d.saved && d.item ? { seq: d.item.seq, title: d.item.title } : null))
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [principal]);

  const salvar = useCallback(async () => {
    if (salvo.current || vazio) return;
    salvo.current = true;
    setFase("salvando");
    setErro("");
    try {
      const r = await shareCapture({
        url: principal || undefined,
        text: principal ? (urls.length > 1 ? bruto : undefined) : bruto,
        title: paramTitle || undefined,
        note: nota.trim() || undefined,
        collection_id: colecao || undefined,
        channel: via === "atalho" ? "atalho" : "compartilhar",
        received_at: receivedAt || undefined,
      });
      setRes(r);
      setFase("pronto");
    } catch (e) {
      salvo.current = false;
      setErro((e as Error).message);
      setFase("form");
    }
  }, [bruto, colecao, nota, paramTitle, principal, receivedAt, urls.length, via, vazio]);

  if (!carga && !falhaSw) {
    return (
      <div className="content sh">
        <div className="panel stack" aria-busy>
          <h2 className="sh-h"><Logo size={20} /> Salvar no LinkBase</h2>
          <p className="muted" style={{ margin: 0 }}><span className="spinner" /> Lendo o que foi compartilhado…</p>
        </div>
      </div>
    );
  }

  if (vazio) {
    return (
      <div className="content sh">
        <div className="panel stack">
          <h2 className="sh-h"><Logo size={20} /> Salvar no LinkBase</h2>
          <p className="muted">Nada foi compartilhado. Use o botão + na biblioteca para colar um link, ou compartilhe uma página de outro aplicativo.</p>
          <div className="row-gap"><Link className="btn primary" href="/">Início</Link><Link className="btn" href="/extensao">Como capturar páginas</Link></div>
        </div>
      </div>
    );
  }

  if (fase === "pronto" && res) {
    const ok = res.saved > 0;
    return (
      <div className="content sh">
        <div className="panel stack">
          <h2 className="sh-h">
            {res.queued ? <Icon name="clock" /> : ok ? <Icon name="check" className="good" /> : <Icon name="merge" className="warn" />}
            {res.queued ? "Guardado no dispositivo" : ok ? `Salvo como #${res.item?.seq}` : res.duplicates ? `Já estava salvo como #${res.item?.seq}` : "Nada salvo"}
          </h2>
          <p className="muted" style={{ margin: 0 }}>
            {res.queued
              ? "Sem conexão agora. A referência será enviada sozinha quando a internet voltar."
              : ok
                ? "A análise roda em segundo plano: resumo, categoria e relações aparecem em instantes em todos os seus aparelhos."
                : res.message}
          </p>
          {res.blocked.length > 0 && <div className="notice warn"><Icon name="warning" /><span>Limite de itens do plano atingido.</span></div>}
          <div className="row-gap">
            {res.item && <Link className="btn primary" href={`/ficha?id=${res.item.id}`}>Abrir a ficha</Link>}
            <Link className="btn" href="/entrada">Caixa de entrada</Link>
            <button className="btn" type="button" onClick={() => router.replace("/compartilhar")}>Salvar outro</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="content sh">
      <form
        className="panel stack"
        onSubmit={(e) => {
          e.preventDefault();
          void salvar();
        }}
      >
        <h2 className="sh-h"><Logo size={20} /> Salvar no LinkBase</h2>

        <div className="sh-alvo">
          {principal ? (
            <>
              <span className="sh-url">{principal}</span>
              <span className="muted sh-origem">{origemDe(principal, via)}</span>
              {urls.length > 1 && <span className="muted sh-origem">{urls.length} endereços no conteúdo: todos serão salvos.</span>}
            </>
          ) : (
            <>
              <span className="sh-url">{bruto.slice(0, 300)}</span>
              <span className="muted sh-origem">Sem endereço no conteúdo: será salvo como nota.</span>
            </>
          )}
        </div>

        {dup && (
          <div className="notice warn">
            <Icon name="merge" />
            <span>Já está na sua biblioteca como <strong>#{dup.seq}</strong>{dup.title ? ` — ${dup.title}` : ""}. Salvar de novo só acrescenta a anotação.</span>
          </div>
        )}

        <label className="field">
          <span>Coleção (opcional)</span>
          <select className="select" value={colecao} onChange={(e) => setColecao(e.target.value)}>
            <option value="">Sem coleção</option>
            {cols.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {colsErro && <span className="hint" role="alert">Não consegui carregar suas coleções. Você ainda pode salvar sem coleção.</span>}
        </label>

        <label className="field">
          <span>Anotação (opcional)</span>
          <textarea className="textarea" rows={3} value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Por que isso importa, o que você quer fazer com isso" style={{ minHeight: 76 }} />
        </label>

        {erro && <div className="notice bad"><Icon name="warning" /><span>{erro}</span></div>}

        <div className="row-gap">
          <button className="btn primary" type="submit" disabled={fase === "salvando"} autoFocus>
            {fase === "salvando" ? <><span className="spinner" /> Salvando…</> : "Salvar referência"}
          </button>
          <Link className="btn" href="/">Cancelar</Link>
        </div>
      </form>
    </div>
  );
}

export default function Page() {
  return <Suspense><Inner /></Suspense>;
}
