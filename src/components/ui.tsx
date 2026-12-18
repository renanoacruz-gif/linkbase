"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Icon, TYPE_ICON } from "./icons";
import { bus } from "@/client/api";
import { CATEGORY_BY_SLUG, LINK_STATUS, ANALYSIS_STATUS } from "@/lib/taxonomy";

/** Alça da folha no celular: arrastar para baixo fecha (HIG › Sheets › grabber). Decorativa para leitores de tela,
 *  que fecham pelo botão Fechar ou Esc. Sem movimento quando a pessoa pediu menos movimento. */
export function Grabber({ sheet, onClose }: { sheet: React.RefObject<HTMLElement | null>; onClose: () => void }) {
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = sheet.current;
    if (!el) return;
    const y0 = e.clientY;
    let dy = 0;
    e.currentTarget.setPointerCapture(e.pointerId);
    el.style.transition = "none";
    const move = (ev: PointerEvent) => { dy = Math.max(0, ev.clientY - y0); el.style.transform = `translateY(${dy}px)`; };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (dy > Math.min(120, el.offsetHeight * 0.25)) { onClose(); return; }
      el.style.transition = matchMedia("(prefers-reduced-motion: reduce)").matches ? "none" : "transform .2s var(--ease)";
      el.style.transform = "";
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  return <div className="grabber-hit" aria-hidden="true" onPointerDown={down}><div className="grabber" /></div>;
}

export function Dialog({ title, onClose, children, footer, wide, label }: { title?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  // onClose costuma chegar como função inline (muda a cada render do pai): fica em ref para o efeito rodar só na montagem.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    // Respeita um campo que já se focou sozinho (autoFocus do React); senão foca o primeiro campo.
    if (el && !el.contains(document.activeElement)) el.querySelector<HTMLElement>("input, textarea, select, button:not([data-close])")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
      if (e.key === "Tab" && el) {
        const f = [...el.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), input, textarea, select, [tabindex]:not([tabindex='-1'])")];
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      prev?.focus?.();
    };
  }, []);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={`dialog${wide ? " wide" : ""}`} role="dialog" aria-modal="true" aria-label={label || (typeof title === "string" ? title : undefined)}>
        <Grabber sheet={ref} onClose={() => closeRef.current()} />
        {title && (
          <header>
            <h2>{title}</h2>
            <span className="spacer" />
            <button className="btn ghost icon sm" data-close onClick={onClose} aria-label="Fechar"><Icon name="x" /></button>
          </header>
        )}
        <div className="body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

export type MenuItem = { label: string; icon?: string; onClick: () => void; danger?: boolean; title?: string; mobileOnly?: boolean };
// Menu "mais ações": botão com aria-haspopup, itens role=menuitem, fecha com Esc ou clique fora.
export function ActionMenu({ label = "Mais ações", items }: { label?: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open]);
  if (!items.length) return null;
  return (
    <div className="amenu" ref={ref}>
      <button type="button" className="btn sm" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="more" /> {label}</button>
      {open && <div className="amenu-list" role="menu" aria-label={label}>
        {items.map((it) => <button key={it.label} type="button" role="menuitem" className={[it.danger ? "danger" : "", it.mobileOnly ? "m-only" : ""].filter(Boolean).join(" ") || undefined} title={it.title} onClick={() => { setOpen(false); it.onClick(); }}>{it.icon && <Icon name={it.icon} />} {it.label}</button>)}
      </div>}
    </div>
  );
}
export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="toggle" onClick={() => onChange(!checked)} />;
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode; icon?: string; title?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} title={o.title} onClick={() => onChange(o.value)}>
          {o.icon && <Icon name={o.icon} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Empty({ title, children, action, center }: { title: string; children?: ReactNode; action?: ReactNode; center?: boolean }) {
  return (
    <div className={`empty${center ? " center" : ""}`}>
      <b>{title}</b>
      {children && <div>{children}</div>}
      {action}
    </div>
  );
}

// Ícones genéricos por origem (sem logotipos de terceiros): o reconhecimento vem da forma, não de uma letra solta.
const SOURCE_ICON: Record<string, string> = {
  "instagram.com": "video", "tiktok.com": "video", "youtube.com": "video", "youtu.be": "video", "vimeo.com": "video",
  "github.com": "github", "x.com": "at", "twitter.com": "at", "threads.net": "at", "linkedin.com": "at",
};
export function sourceIcon(item: Record<string, unknown>): string | null {
  const d = String(item.domain || "").replace(/^(www|m)\./, "").toLowerCase();
  if (!d) return null;
  if (SOURCE_ICON[d]) return SOURCE_ICON[d];
  const t = TYPE_ICON[item.content_type as string];
  return t || "globe";
}

export function Favicon({ item, size = 18 }: { item: Record<string, unknown>; size?: number }) {
  const [err, setErr] = useState(false);
  const meta = (item.meta || {}) as { favicon?: string };
  const src = meta.favicon;
  const letter = String(item.title || item.domain || "•").trim().charAt(0).toUpperCase();
  const ico = sourceIcon(item);
  if ((!src || err) && ico) return <Icon name={ico} size={Math.round(size * 0.85)} className="srcico" />;
  if (!src || err) return <span aria-hidden>{letter}</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" onError={() => setErr(true)} />;
}

export function callNo(item: Record<string, unknown>) {
  const cat = CATEGORY_BY_SLUG[((item.categories as string[]) || [])[0]];
  return `${cat?.code || "LB"}·${String(item.seq ?? "").padStart(4, "0")}`;
}

export function StatusSeal({ item }: { item: Record<string, unknown> }) {
  const a = item.analysis_status as string;
  const l = item.link_status as string;
  if (item.completeness === "incompleto") return <span className="seal warn" title="Sem endereço completo">Identificar</span>;
  if (a === "pendente" || a === "processando") return <span className="seal lime"><span className="statusdot run" />{ANALYSIS_STATUS[a]}</span>;
  if (a === "erro") return <span className="seal bad">Falhou</span>;
  if (item.captured && ["privado", "bloqueado", "indisponivel_temporario"].includes(l)) return <span className="seal good" title="O servidor não acessa esta página; o conteúdo foi lido no seu navegador pela extensão.">Lido no navegador</span>;
  if (["removido", "privado", "bloqueado", "indisponivel_temporario", "invalido"].includes(l)) return <span className={`seal ${l === "indisponivel_temporario" ? "warn" : "bad"}`}>{LINK_STATUS[l]}</span>;
  if (l === "arquivado") return <span className="seal warn">Arquivado</span>;
  return null;
}

// Markdown mínimo e seguro (sem HTML bruto): títulos, listas, negrito, itálico, links http(s) e citações [#n].
export function Markdown({ text, onCite }: { text: string; onCite?: (seq: number) => void }) {
  const inline = (s: string, key: string): ReactNode[] => {
    const out: ReactNode[] = [];
    const re = /\*\*([^*]+)\*\*|_([^_]+)_|`([^`]+)`|\[#(\d+)\]|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|<(https?:\/\/[^>\s]+)>/g;
    let last = 0, m: RegExpExecArray | null, i = 0;
    while ((m = re.exec(s))) {
      if (m.index > last) out.push(s.slice(last, m.index));
      const k = `${key}-${i++}`;
      if (m[1]) out.push(<b key={k}>{m[1]}</b>);
      else if (m[2]) out.push(<em key={k}>{m[2]}</em>);
      else if (m[3]) out.push(<code key={k}>{m[3]}</code>);
      else if (m[4]) out.push(<button key={k} className="cite" onClick={() => onCite?.(Number(m![4]))}>#{m[4]}</button>);
      else if (m[5]) out.push(<a key={k} className="link" href={m[6]} target="_blank" rel="noopener noreferrer">{m[5]}</a>);
      else if (m[7]) out.push(<a key={k} className="link" href={m[7]} target="_blank" rel="noopener noreferrer">{m[7]}</a>);
      last = re.lastIndex;
    }
    if (last < s.length) out.push(s.slice(last));
    return out;
  };
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const L = list;
    blocks.push(L.ordered ? <ol key={blocks.length}>{L.items.map((t, i) => <li key={i}>{inline(t, `o${blocks.length}${i}`)}</li>)}</ol> : <ul key={blocks.length}>{L.items.map((t, i) => <li key={i}>{inline(t, `u${blocks.length}${i}`)}</li>)}</ul>);
    list = null;
  };
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const li = line.match(/^\s*[-*•]\s+(.*)/), ol = line.match(/^\s*\d+[.)]\s+(.*)/);
    if (li || ol) {
      const ordered = !!ol;
      if (!list || list.ordered !== ordered) { flush(); list = { ordered, items: [] }; }
      list.items.push((li || ol)![1]);
      continue;
    }
    flush();
    if (!line.trim()) continue;
    const h = line.match(/^#{1,4}\s+(.*)/);
    if (h) blocks.push(<h3 key={blocks.length}>{inline(h[1], `h${blocks.length}`)}</h3>);
    else if (line.startsWith("> ")) blocks.push(<blockquote key={blocks.length}>{inline(line.slice(2), `q${blocks.length}`)}</blockquote>);
    else blocks.push(<p key={blocks.length}>{inline(line, `p${blocks.length}`)}</p>);
  }
  flush();
  return <div className="prose">{blocks}</div>;
}

export function TagEditor({ value, onChange, placeholder }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const [text, setText] = useState("");
  const add = () => {
    const t = text.trim().toLowerCase();
    if (t && !value.includes(t)) onChange([...value, t]);
    setText("");
  };
  return (
    <div className="chips" style={{ alignItems: "center" }}>
      {value.map((t) => (
        <button type="button" key={t} className="chip on" onClick={() => onChange(value.filter((x) => x !== t))} aria-label={`Remover ${t}`}>
          {t} <span className="x">×</span>
        </button>
      ))}
      <input className="input" style={{ width: 160, minHeight: 30, padding: "4px 10px" }} value={text} placeholder={placeholder || "Adicionar tag"} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); } }} onBlur={add} />
    </div>
  );
}

export function fmtDate(d: unknown, opts: Intl.DateTimeFormatOptions = { day: "2-digit", month: "short", year: "numeric" }) {
  if (!d) return "—";
  const x = new Date(String(d));
  return isNaN(+x) ? "—" : x.toLocaleDateString("pt-BR", opts);
}

export function ItemLink({ id, children, className }: { id: string; children: ReactNode; className?: string }) {
  return <Link href={`/ficha?id=${id}`} className={className}>{children}</Link>;
}


// Avisos temporários (Shell e Office). Erros e avisos com ação ficam mais tempo; pausam com mouse ou foco; têm botão fechar.
type ToastData = { id: number; msg: string; error?: boolean; action?: { label: string; run: () => void } };
function ToastItem({ t, onDone }: { t: ToastData; onDone: () => void }) {
  const [paused, setPaused] = useState(false);
  const ms = t.error || t.action ? 9000 : 5200;
  useEffect(() => {
    if (paused) return;
    const id = setTimeout(onDone, ms);
    return () => clearTimeout(id);
  }, [paused, ms, onDone]);
  return (
    <div className={`toast${t.error ? " err" : ""}`} role={t.error ? "alert" : undefined} onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      <Icon name={t.error ? "warning" : "check"} size={18} />
      <span>{t.msg}</span>
      {t.action && <button onClick={() => { t.action!.run(); onDone(); }}>{t.action.label}</button>}
      <button className="toast-x" aria-label="Fechar aviso" onClick={onDone}><Icon name="x" size={14} /></button>
    </div>
  );
}
export function Toasts() {
  const [list, setList] = useState<ToastData[]>([]);
  useEffect(() => bus.on("toast", (t) => setList((l) => [...l.slice(-2), t as ToastData])), []);
  return (
    <div className="toasts" aria-live="polite">
      {list.map((t) => <ToastItem key={t.id} t={t} onDone={() => setList((l) => l.filter((x) => x.id !== t.id))} />)}
    </div>
  );
}
