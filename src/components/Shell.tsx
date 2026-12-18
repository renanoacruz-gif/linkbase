"use client";
import { Suspense, useCallback, useEffect, useRef, useState, type MouseEvent as RMouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Icon, Logo, TYPE_ICON } from "./icons";
import { Dialog, Grabber, Toasts } from "./ui";
import { api, bus, changed, toast, useApi, useJobs, useOnline, useConn, localSearch, OfflineError } from "@/client/api";
import { saveText, startSync, outboxCount, flushOutbox } from "@/client/sync";
import { extractUrls } from "@/lib/text";
import { rememberNav, voltarDaFicha, type NavMem } from "@/client/navmem";

const NAV = [
  { href: "/", label: "Início", icon: "home" },
  { href: "/entrada", label: "Caixa de entrada", icon: "inbox", count: "inbox" },
  { href: "/biblioteca", label: "Biblioteca", icon: "library", count: "total" },
  { href: "/colecoes", label: "Coleções", icon: "collection" },
  { href: "/projetos", label: "Projetos", icon: "project" },
  { href: "/prompts", label: "Prompts", icon: "prompt" },
  { href: "/assistente", label: "Assistente", icon: "assistant" },
  { href: "/mapa", label: "Mapa de conhecimento", icon: "map" },
];
// Barra do celular no padrão do iOS (HIG › Tab bars): pílula flutuante só com navegação
// e a busca separada no fim da barra (HIG › Search fields › Search as a tab).
const TABS = [
  { href: "/", label: "Início", icon: "home" },
  { href: "/entrada", label: "Entrada", icon: "inbox", count: "inbox" },
  { href: "/biblioteca", label: "Biblioteca", icon: "library" },
  { href: "/assistente", label: "Assistente", icon: "assistant" },
];
const TITLES: Record<string, string> = { "/": "Início", "/entrada": "Caixa de entrada", "/biblioteca": "Biblioteca", "/colecoes": "Coleções", "/projetos": "Projetos", "/prompts": "Prompts", "/assistente": "Assistente", "/mapa": "Mapa de conhecimento", "/configuracoes": "Configurações", "/importar": "Importar", "/lixeira": "Lixeira", "/buscar": "Buscar", "/ficha": "Ficha", "/compartilhar": "Salvar no LinkBase", "/extensao": "Extensão do navegador", "/atalho": "Atalho do iPhone", "/uso": "Meu uso", "/comece": "Como usar" };

// Registra a tela atual para a barra lembrar filtros da Biblioteca e a origem da Ficha.
// Fica em Suspense próprio: useSearchParams não pode suspender o Shell inteiro.
function NavMemory({ onChange }: { onChange: (m: NavMem) => void }) {
  const path = usePathname();
  const qs = useSearchParams()?.toString() || "";
  useEffect(() => onChange(rememberNav(path, qs)), [path, qs, onChange]);
  return null;
}

// ---------- Confirmação acessível ----------
type ConfirmReq = { msg: string; detail?: string; confirm?: string; danger?: boolean; resolve: (v: boolean) => void };
export function confirmDialog(msg: string, opts: { detail?: string; confirm?: string; danger?: boolean } = {}) {
  return new Promise<boolean>((resolve) => bus.emit("confirm", { msg, ...opts, resolve }));
}

export const openAdd = (preset?: string) => bus.emit("add", preset);
export const openPalette = (q?: string) => bus.emit("palette", q);

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const online = useOnline();
  const conn = useConn();
  const { data: plan } = useApi<{ expires_at: string | null; entitlements: { max_items: number | null; trial?: boolean }; usage: { items: number } }>("plan");
  const jobs = useJobs();
  const { data: counts } = useApi<{ inbox: number; total: number }>("counts", { scope: "items" });
  const [rail, setRail] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [palette, setPalette] = useState<string | null>(null);
  const [add, setAdd] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmReq | null>(null);
  const [drag, setDrag] = useState(false);
  const [outbox, setOutbox] = useState(0);
  const [update, setUpdate] = useState<ServiceWorker | null>(null);
  const [nav, setNav] = useState<NavMem>({});

  useEffect(() => {
    setRail(localStorage.getItem("lb.rail") === "1");
    startSync();
    const offs = [
      bus.on("confirm", (c) => setConfirm(c as ConfirmReq)),
      bus.on("add", (p) => setAdd(typeof p === "string" ? p : "")),
      bus.on("palette", (q) => setPalette(typeof q === "string" ? q : "")),
      bus.on("outbox", () => outboxCount().then(setOutbox)),
    ];
    outboxCount().then(setOutbox);
    return () => offs.forEach((o) => o());
  }, []);

  // Service worker com atualização controlada
  useEffect(() => {
    if (!("serviceWorker" in navigator) || process.env.NODE_ENV !== "production") return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).then((reg) => {
      const watch = (w: ServiceWorker | null) => w?.addEventListener("statechange", () => w.state === "installed" && navigator.serviceWorker.controller && setUpdate(w));
      if (reg.waiting && navigator.serviceWorker.controller) setUpdate(reg.waiting);
      reg.addEventListener("updatefound", () => watch(reg.installing));
      setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000);
    });
    // Recarrega apenas quando o usuário pediu a atualização (a primeira instalação não interrompe o uso).
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (sessionStorage.getItem("lb.updating") === "1") { sessionStorage.removeItem("lb.updating"); location.reload(); }
    });
  }, []);

  // Atalhos de teclado
  useEffect(() => {
    let g = 0;
    const onKey = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName) || (e.target as HTMLElement)?.isContentEditable;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => (p === null ? "" : null)); return; }
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") { e.preventDefault(); toggleRail(); return; }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "/") { e.preventDefault(); setPalette(""); }
      else if (e.key === "n" || e.key === "N") { e.preventDefault(); setAdd(""); }
      else if (e.key === "g") g = Date.now();
      else if (Date.now() - g < 900) {
        const map: Record<string, string> = { h: "/", b: "/biblioteca", e: "/entrada", p: "/projetos", c: "/colecoes", a: "/assistente", m: "/mapa", s: "/configuracoes" };
        if (map[e.key]) router.push(map[e.key]);
        g = 0;
      } else if (e.key === "?") toast("Atalhos: ⌘/Ctrl+K buscar · N adicionar · / buscar · G então H/B/E/P/C/A/M/S navega · ⌘/Ctrl+\\ recolhe o menu");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const toggleRail = useCallback(() => {
    if (window.innerWidth < 1024) return setExpanded((x) => !x);
    setRail((r) => {
      localStorage.setItem("lb.rail", r ? "0" : "1");
      return !r;
    });
  }, []);
  useEffect(() => setExpanded(false), [path]);

  // Arrastar e soltar arquivos ou links em qualquer lugar
  useEffect(() => {
    let depth = 0;
    const has = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].some((t) => t === "Files" || t === "text/uri-list" || t === "text/plain");
    const enter = (e: DragEvent) => { if (has(e)) { depth++; setDrag(true); } };
    const leave = () => { depth = Math.max(0, depth - 1); if (!depth) setDrag(false); };
    const over = (e: DragEvent) => has(e) && e.preventDefault();
    const drop = async (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      depth = 0;
      setDrag(false);
      const files = [...(e.dataTransfer?.files || [])];
      if (files.length) return handleFiles(files);
      const text = e.dataTransfer?.getData("text/uri-list") || e.dataTransfer?.getData("text/plain") || "";
      if (text.trim()) await quickSave(text);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);

  // Na Ficha, a seção de origem continua acesa (sem origem conhecida, a Biblioteca).
  const onFicha = path.startsWith("/ficha");
  const section = onFicha ? (nav.last?.split("?")[0] || "/biblioteca") : path;
  const active = (href: string) => (href === "/" ? section === "/" : section.startsWith(href));
  const current = (href: string) => (active(href) ? (onFicha ? "true" : "page") : undefined);
  const originName = TITLES[section] || "Biblioteca";
  const tabHref = (href: string) => (href === "/biblioteca" && nav.bib ? nav.bib : href);
  const onTab = (e: RMouseEvent, href: string) => {
    // Tocar na aba já ativa leva ao topo (na Ficha, a aba leva de volta à seção).
    if (onFicha || !active(href)) return;
    e.preventDefault();
    window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const busy = jobs ? jobs.queued + jobs.running : 0;

  return (
    <div className={`app${rail ? " rail" : ""}${expanded ? " expanded" : ""}`}>
      <Suspense fallback={null}><NavMemory onChange={setNav} /></Suspense>
      <a href="#conteudo" className="sr">Pular para o conteúdo</a>
      <aside className="side" aria-label="Navegação principal">
        <Link href="/" className="brand">
          <Logo />
          <span>LinkBase<small>Meu conhecimento, organizado.</small></span>
          <span className="sr"> Início</span>
        </Link>
        <nav className="nav" aria-label="Seções">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} aria-current={current(n.href)} title={n.label}>
              <Icon name={n.icon} />
              <span className="txt">{n.label}</span>
              {n.count && counts?.[n.count as "inbox"] ? <span className={`count${n.count === "inbox" ? " alert" : ""}`}>{counts[n.count as "inbox"]}</span> : null}
            </Link>
          ))}
        </nav>
        <div className="side-foot nav">
          <Link href="/uso" aria-current={current("/uso")} title="Meu uso"><Icon name="clock" /><span className="txt">Meu uso</span></Link>
          <Link href="/lixeira" aria-current={current("/lixeira")} title="Lixeira"><Icon name="trash" /><span className="txt">Lixeira</span></Link>
          <Link href="/configuracoes" aria-current={current("/configuracoes")} title="Configurações"><Icon name="settings" /><span className="txt">Configurações</span></Link>
        </div>
      </aside>

      <div className="main">
        {!online && <div className="offline-bar" role="status">Sem conexão — consultando o que já foi sincronizado. {outbox ? `${outbox} alteração(ões) aguardando envio.` : ""}</div>}
        {online && conn === "slow" && <div className="offline-bar" role="status"><span className="spinner" style={{ width: 12, height: 12 }} /> Acordando o servidor. Pode levar até 30 segundos…</div>}
        {online && conn === "unreachable" && (
          <div className="offline-bar" role="alert">
            Não consegui falar com o servidor. Mostrando o que está salvo neste dispositivo. Se você está em rede de empresa, escola ou VPN, ela pode estar bloqueando este site.{" "}
            <button className="btn sm ghost" onClick={() => changed()}>Tentar de novo</button>
          </div>
        )}
        {online && plan && plan.entitlements.max_items != null && plan.usage.items >= plan.entitlements.max_items * 0.8 && (
          <div className="offline-bar" role="status">
            {plan.usage.items >= plan.entitlements.max_items ? `Você chegou a ${plan.entitlements.max_items} itens do Grátis. Seus itens continuam seus; para salvar novos, o Pro remove o limite.` : `Você usou ${plan.usage.items} de ${plan.entitlements.max_items} itens do plano Grátis. O Pro remove esse limite.`} <Link href="/configuracoes#plano" className="btn sm ghost">Ver Grátis × Pro</Link>
          </div>
        )}
        {online && plan?.entitlements.trial && plan.expires_at && new Date(plan.expires_at).getTime() - Date.now() < 3 * 86400000 && (
          <div className="offline-bar" role="status">
            Seu teste do Pro termina em {Math.max(0, Math.ceil((new Date(plan.expires_at).getTime() - Date.now()) / 86400000))} dia(s). Depois, a conta volta ao Grátis e nada do que você salvou é apagado. <Link href="/configuracoes#plano" className="btn sm ghost">Ver Grátis × Pro</Link>
          </div>
        )}
        {online && outbox > 0 && <div className="offline-bar" role="status">{outbox} alteração(ões) aguardando envio… <button className="btn sm ghost" onClick={() => flushOutbox()}>Enviar agora</button></div>}
        <header className="toolbar">
          <button className="btn ghost icon d-only" onClick={toggleRail} aria-label="Mostrar ou ocultar menu lateral" title="Menu lateral (⌘/Ctrl+\)"><Icon name="sidebar" /></button>
          {onFicha
            ? <button className="btn ghost sm m-only back" onClick={() => voltarDaFicha(router)} aria-label={`Voltar para ${originName}`}><Icon name="chevronLeft" /><span className="ellipsis">{originName}</span></button>
            : <span className="m-only"><Logo size={24} /></span>}
          <span className="title">{TITLES["/" + (path.split("/")[1] || "")] || "LinkBase"}</span>
          <span className="spacer" />
          {busy > 0 && (
            <Link href="/entrada" className="queue" title="Processamento em segundo plano">
              <span className="spinner" style={{ width: 12, height: 12 }} /> <span className="num">{busy}</span> <span className="d-only">em análise</span>
            </Link>
          )}
          <Link href="/comece" className="btn ghost icon" aria-label="Como usar o LinkBase" title="Ajuda: como usar"><Icon name="help" /></Link>
          <button className="searchpill d-only" onClick={() => setPalette("")} aria-keyshortcuts="Control+K Meta+K">
            <Icon name="search" size={16} /> <span className="txt">Pesquisar na biblioteca</span> <kbd>⌘K</kbd>
          </button>
          <button className="btn ghost icon m-only" onClick={() => setAdd("")} aria-label="Adicionar link ou nota"><Icon name="plus" /></button>
          <button className="btn ghost icon m-only menubtn" onClick={() => setMenu(true)} aria-label="Menu" aria-haspopup="dialog">
            <Icon name="menu" />
          </button>
          <button className="btn primary d-only" onClick={() => setAdd("")}><Icon name="plus" /> Adicionar</button>
        </header>
        <main id="conteudo" tabIndex={-1}>{children}</main>
      </div>

      <nav className="tabbar dock" aria-label="Navegação">
        <div className="pill">
          {TABS.map((t) => (
            <Link key={t.href} href={tabHref(t.href)} aria-current={current(t.href)} onClick={(e) => onTab(e, t.href)}
              aria-label={t.count && counts?.inbox ? `${t.label}, ${counts.inbox} pendentes` : undefined}>
              <Icon name={t.icon} />
              <span>{t.label}</span>
              {t.count && counts?.inbox ? <span className="count alert" aria-hidden="true">{counts.inbox > 99 ? "99+" : counts.inbox}</span> : null}
            </Link>
          ))}
        </div>
        <Link href="/buscar" className="search-tab" aria-current={current("/buscar")} onClick={(e) => onTab(e, "/buscar")}>
          <Icon name="search" />
          <span className="sr">Buscar</span>
        </Link>
      </nav>

      {palette !== null && <Palette initial={palette} onClose={() => setPalette(null)} />}
      {add !== null && <AddSheet preset={add} onClose={() => setAdd(null)} />}
      {menu && <MenuSheet onClose={() => setMenu(false)} />}
      {confirm && (
        <Dialog title={confirm.msg} onClose={() => { confirm.resolve(false); setConfirm(null); }}
          footer={<>
            <button className="btn" onClick={() => { confirm.resolve(false); setConfirm(null); }}>Cancelar</button>
            <button className={`btn ${confirm.danger ? "danger" : "primary"}`} onClick={() => { confirm.resolve(true); setConfirm(null); }}>{confirm.confirm || "Confirmar"}</button>
          </>}>
          {confirm.detail && <p className="muted" style={{ margin: 0 }}>{confirm.detail}</p>}
        </Dialog>
      )}
      {drag && <div className="dropzone">Solte para adicionar à biblioteca</div>}
      <Toasts />
      {update && (
        <div className="update-bar" role="status">
          Nova versão do LinkBase disponível.
          <button className="btn primary sm" onClick={() => { sessionStorage.setItem("lb.updating", "1"); update.postMessage({ type: "SKIP_WAITING" }); }}>Atualizar</button>
        </div>
      )}
    </div>
  );
}

export async function quickSave(text: string, extra: Parameters<typeof saveText>[1] = {}) {
  try {
    const r = await saveText(text, extra);
    if (r.queued) toast("Sem conexão: salvo no dispositivo e será enviado quando a internet voltar.");
    else {
      const parts = [];
      if (r.created.length) parts.push(`${r.created.length} adicionada(s)`);
      if (r.duplicates.length) parts.push(`${r.duplicates.length} já existia(m) (#${r.duplicates.map((d) => d.existingSeq).join(", #")})`);
      if (r.invalid.length) parts.push(`${r.invalid.length} inválida(s)`);
      if (r.blocked?.length) parts.push(`${r.blocked.length} não salva(s): limite do plano Grátis (Configurações → Plano e uso)`);
      toast(parts.join(" · ") || "Nada para adicionar.");
    }
    return r;
  } catch (e) {
    toast((e as Error).message, { error: true });
    throw e;
  }
}

export async function handleFiles(files: File[]) {
  const docs = files.filter((f) => /\.(pdf|docx?|pptx?|xlsx?|odt|rtf|epub)$/i.test(f.name) || f.type === "application/pdf");
  const imports = files.filter((f) => !docs.includes(f) && /\.(html?|csv|tsv|json|md|markdown|txt)$/i.test(f.name));
  try {
    if (docs.length) {
      const fd = new FormData();
      docs.forEach((f) => fd.append("file", f));
      const r = await api<{ created: unknown[] }>("upload", { form: fd });
      toast(`${r.created.length} documento(s) adicionado(s) como privados.`);
    }
    for (const f of imports) {
      const fd = new FormData();
      fd.append("file", f);
      const r = await api<{ report: { created: number; duplicates: number; incomplete: number } }>("import", { form: fd });
      toast(`${f.name}: ${r.report.created} nova(s), ${r.report.duplicates} duplicada(s), ${r.report.incomplete} a identificar.`);
    }
    if (!docs.length && !imports.length) toast("Formato não suportado. Use PDF, HTML de favoritos, CSV, JSON, Markdown ou TXT.", { error: true });
    bus.emit("jobs");
    changed();
  } catch (e) {
    toast(e instanceof OfflineError ? "Importação de arquivos exige conexão." : (e as Error).message, { error: true });
  }
}

// ---------- Paleta de comandos / pesquisa global ----------
type Hit = { id: string; seq: number; title: string; url?: string; domain?: string; content_type?: string; reasons?: string[] };

function Palette({ initial, onClose }: { initial: string; onClose: () => void }) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const [q, setQ] = useState(initial);
  const [hits, setHits] = useState<Hit[]>([]);
  const [sel, setSel] = useState(0);
  const [loading, setLoading] = useState(false);
  const [offline, setOffline] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  useEffect(() => {
    if (!q.trim()) { setHits([]); return; }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await api<{ results: Hit[] }>(`search?q=${encodeURIComponent(q)}&limit=12`, { signal: ctrl.signal });
        setHits(r.results);
        setOffline(false);
      } catch (e) {
        if (e instanceof OfflineError) { setHits((await localSearch(q, 12)) as unknown as Hit[]); setOffline(true); }
      } finally {
        setLoading(false);
        setSel(0);
      }
    }, 180);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [q]);
  const isUrl = extractUrls(q).length > 0;
  const commands = [
    ...(isUrl ? [{ label: `Salvar ${extractUrls(q).length} link(s) na biblioteca`, icon: "plus", run: () => quickSave(q) }] : []),
    { label: "Adicionar link ou nota", icon: "plus", run: () => openAdd(), hint: "N" },
    ...(q.trim() ? [{ label: `Ver todos os resultados para “${q}”`, icon: "search", run: () => router.push(`/buscar?q=${encodeURIComponent(q)}`) }, { label: `Perguntar ao assistente: “${q}”`, icon: "assistant", run: () => router.push(`/assistente?q=${encodeURIComponent(q)}`) }] : []),
    ...NAV.map((n) => ({ label: `Ir para ${n.label}`, icon: n.icon, run: () => router.push(n.href) })),
    { label: "Importar arquivo", icon: "upload", run: () => router.push("/importar") },
    { label: "Como usar o LinkBase", icon: "info", run: () => router.push("/comece") },
    { label: "Meu uso no LinkBase", icon: "clock", run: () => router.push("/uso") },
    { label: "Configurações", icon: "settings", run: () => router.push("/configuracoes") },
  ].filter((c) => !q.trim() || isUrl || c.label.toLowerCase().includes(q.toLowerCase()) || c.label.startsWith("Ver todos") || c.label.startsWith("Perguntar"));
  const options = [...hits.map((h) => ({ kind: "item" as const, h })), ...commands.map((c) => ({ kind: "cmd" as const, c }))];
  const choose = (i: number) => {
    const o = options[i];
    if (!o) return;
    onClose();
    if (o.kind === "item") router.push(`/ficha?id=${o.h.id}`);
    else o.c.run();
  };
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" ref={sheetRef} role="dialog" aria-modal="true" aria-label="Pesquisar">
        <Grabber sheet={sheetRef} onClose={onClose} />
        <div className="pin">
          <Icon name="search" />
          <input ref={ref} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Pesquisar pelo nome, finalidade ou pergunta…" aria-label="Pesquisar" role="combobox" aria-expanded="true" aria-controls="palette-list"
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              else if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(options.length - 1, s + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
              else if (e.key === "Enter") { e.preventDefault(); choose(sel); }
            }} />
          {loading && <span className="spinner" />}
        </div>
        <div className="res" id="palette-list" role="listbox">
          {hits.length > 0 && <div className="grp">Na sua biblioteca{offline ? " (offline)" : ""}</div>}
          {options.map((o, i) =>
            o.kind === "item" ? (
              <button key={o.h.id} role="option" aria-selected={sel === i} className="opt" onMouseEnter={() => setSel(i)} onClick={() => choose(i)}>
                <Icon name={TYPE_ICON[o.h.content_type || ""] || "link"} />
                <span>
                  <span className="ellipsis" style={{ display: "block" }}>{o.h.title || o.h.url}</span>
                  <span className="why ellipsis" style={{ display: "block" }}>{o.h.reasons?.slice(0, 2).join(" · ") || o.h.domain}</span>
                </span>
                <span className="callno" title="Código desta ficha na sua biblioteca">#{o.h.seq}</span>
              </button>
            ) : (
              <div key={"c" + i}>
                {i === hits.length && <div className="grp">Ações</div>}
                <button role="option" aria-selected={sel === i} className="opt" onMouseEnter={() => setSel(i)} onClick={() => choose(i)}>
                  <Icon name={o.c.icon} />
                  <span>{o.c.label}</span>
                  {"hint" in o.c && o.c.hint ? <kbd>{o.c.hint as string}</kbd> : <span />}
                </button>
              </div>
            ),
          )}
          {q.trim() && !loading && !hits.length && <div className="grp" style={{ paddingBottom: 10 }}>Nada encontrado na biblioteca para “{q}”.</div>}
        </div>
        <footer><span><kbd>↑↓</kbd>navegar</span><span><kbd>↵</kbd>abrir</span><span><kbd>esc</kbd>fechar</span></footer>
      </div>
    </div>
  );
}

// ---------- Adicionar ----------
// Menu do celular: todas as seções que não cabem na barra inferior.
const MENU_MORE = [
  { href: "/projetos", label: "Projetos", icon: "project" },
  { href: "/colecoes", label: "Coleções", icon: "collection" },
  { href: "/prompts", label: "Prompts", icon: "prompt" },
  { href: "/mapa", label: "Mapa de conhecimento", icon: "map" },
  { href: "/importar", label: "Importar", icon: "upload" },
];
const MENU_ACCOUNT = [
  { href: "/uso", label: "Meu uso", icon: "clock" },
  { href: "/lixeira", label: "Lixeira", icon: "trash" },
  { href: "/configuracoes", label: "Configurações", icon: "settings" },
  { href: "/comece", label: "Como usar", icon: "help" },
];
function MenuSheet({ onClose }: { onClose: () => void }) {
  const path = usePathname();
  const group = (items: typeof MENU_MORE) => items.map((n) => (
    <Link key={n.href} href={n.href} className="menurow" onClick={onClose} aria-current={path === n.href || path.startsWith(n.href + "/") ? "page" : undefined}>
      <Icon name={n.icon} />
      <span>{n.label}</span>
      <Icon name="chevronRight" size={16} />
    </Link>
  ));
  return (
    <Dialog title="Menu" onClose={onClose}>
      <nav className="menulist" aria-label="Menu">{group(MENU_MORE)}</nav>
      <nav className="menulist" aria-label="Conta e ajuda">{group(MENU_ACCOUNT)}</nav>
    </Dialog>
  );
}

function AddSheet({ preset, onClose }: { preset: string; onClose: () => void }) {
  const [mode, setMode] = useState<"links" | "nota" | "arquivo">("links");
  const [text, setText] = useState(preset);
  const [intent, setIntent] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const urls = extractUrls(text);
  const submit = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      await quickSave(text, { ...(mode === "nota" ? { kind: "note" as const } : {}), ...(intent ? { intent } : {}) });
      onClose();
    } catch {
      /* toast já exibido */
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title="Adicionar à biblioteca" onClose={onClose}
      footer={mode !== "arquivo" ? <>
        <span className="label" style={{ marginRight: "auto" }}>{mode === "links" ? (urls.length ? `${urls.length} link(s) detectado(s)` : "Cole links, mensagens ou listas") : "Nota sem endereço externo"}</span>
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn primary" disabled={busy || !text.trim() || (mode === "links" && !urls.length)} onClick={submit}>{busy ? <span className="spinner" /> : <Icon name="check" />} Salvar</button>
      </> : undefined}>
      <div className="stack">
        <div role="tablist" className="seg" aria-label="Tipo de conteúdo">
          {(["links", "nota", "arquivo"] as const).map((m) => (
            <button key={m} role="tab" aria-selected={mode === m} aria-pressed={mode === m} onClick={() => setMode(m)}>{m === "links" ? "Links e mensagens" : m === "nota" ? "Nota" : "Arquivo"}</button>
          ))}
        </div>
        {mode !== "arquivo" ? (<>
          <textarea className="textarea" autoFocus value={text} onChange={(e) => setText(e.target.value)} rows={7} aria-label={mode === "links" ? "Links ou mensagens" : "Nota"}
            {...(mode === "links" ? { autoCapitalize: "off", autoCorrect: "off", spellCheck: false } : {})}
            placeholder={mode === "links" ? "Cole um link, dezenas de links ou mensagens inteiras do WhatsApp…" : "Escreva uma nota, ideia ou referência sem link…"}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(); }} />
          <div className="row-gap" role="group" aria-label="Para quê você está guardando (opcional)">
            <span className="label">Para quê? <span className="muted">(opcional)</span></span>
            {([["quero_estudar", "Estudar"], ["quero_testar", "Testar"], ["em_avaliacao", "Avaliar"]] as const).map(([k, l]) => (
              <button key={k} type="button" className={`chip${intent === k ? " on" : ""}`} aria-pressed={intent === k} onClick={() => setIntent(intent === k ? "" : k)}>{l}</button>
            ))}
          </div>
        </>) : (
          <div className="stack">
            <p className="muted" style={{ margin: 0 }}>PDFs e documentos ficam privados por padrão e não são enviados a serviços externos sem sua autorização. Arquivos HTML (favoritos), CSV, JSON, Markdown e TXT são importados como listas de links.</p>
            <input ref={fileRef} type="file" multiple hidden accept=".pdf,.doc,.docx,.txt,.md,.csv,.json,.html,.htm" onChange={async (e) => { const f = [...(e.target.files || [])]; if (f.length) { onClose(); await handleFiles(f); } }} />
            <div className="row-gap">
              <button className="btn primary" onClick={() => fileRef.current?.click()}><Icon name="upload" /> Escolher arquivos</button>
              <button className="btn" onClick={() => { onClose(); router.push("/importar"); }}>Importação avançada</button>
            </div>
          </div>
        )}
        {mode === "links" && !text && typeof navigator !== "undefined" && navigator.clipboard?.readText && (
          <button type="button" className="btn sm ghost" onClick={() => navigator.clipboard.readText().then(setText).catch(() => toast("Não foi possível ler a área de transferência. Cole com Ctrl+V.", { error: true }))}><Icon name="copy" /> Colar da área de transferência</button>
        )}
        {mode === "links" && urls.length > 0 && (
          <div className="chips" style={{ maxHeight: 96, overflow: "auto" }}>
            {urls.slice(0, 30).map((u) => <span key={u} className="chip" title={u}><Icon name="link" size={13} /> {u.replace(/^https?:\/\/(www\.)?/, "").slice(0, 42)}</span>)}
            {urls.length > 30 && <span className="chip">+{urls.length - 30}</span>}
          </div>
        )}
      </div>
    </Dialog>
  );
}
