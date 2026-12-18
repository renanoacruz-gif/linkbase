"use client";
import { useRouter } from "next/navigation";
import { Icon, TYPE_ICON } from "./icons";
import { Favicon, StatusSeal, callNo, fmtDate } from "./ui";
import { CATEGORY_BY_SLUG, CONTENT_TYPES, PERSONAL_STATUS, PRICING } from "@/lib/taxonomy";
import { hostLabel, titleOf } from "@/lib/text";

export type Item = Record<string, unknown> & { id: string; seq: number; title: string | null; url: string | null; reasons?: string[]; snippet?: string | null };

// Cabeçalho em CAIXA ALTA que a análise grava no início de "o que faz" ("O QUE O REEL DIZ (…)", "TRANSCRIÇÃO DOS 12 SLIDES (…)", "CARDÁPIO transcrito…"): repete em todo cartão.
const HEADER = /^(?:(?:[A-ZÀ-ÝÇ0-9ºª]+[,.]?\s+){2,}[A-ZÀ-ÝÇ0-9ºª]+|[A-ZÀ-ÝÇ]{7,})/;
// "Reel (@autor) sobre…", "Carrossel de 12 slides (03/12/2026, @autor) com…", "Reel de 1min29s (02/12/2026, 164 curtidas) de @autor demonstrando…":
// origem, autor, duração/formato e data viram uma linha de metadados.
const LEAD = /^(PARCIAL\. )?(Reel|Carrossel|Post|Vídeo|Video|Thread)(\s+(?:de\s+)?[^\s(@]+(?:\s[^\s(@]+)?)?\s*\((?=[^)]*(?:@|\d{2}\/\d{2}\/\d{4}))([^)]{0,120})\)(\s+de\s+@[\w.]+)?[\s,:-]*/;

export function cardText(i: Item): { meta: string | null; text: string } {
  const what = ((i.what_it_does as string) || "").trim();
  const sum = ((i.summary as string) || "").trim();
  let text = what;
  if (what && HEADER.test(what) && /[(:]/.test(what.slice(0, 140))) text = sum || what.split("\n").slice(1).join(" ").replace(/^\s*[-•]\s*/, "").trim();
  if (!text) text = sum || ((i.notes as string) || "");
  let meta: string | null = null;
  const m = LEAD.exec(text);
  if (m) {
    const author = /@[\w.]+/.exec(m[0])?.[0];
    const date = /\d{2}\/\d{2}\/\d{4}/.exec(m[4])?.[0];
    meta = [m[2], author, m[3]?.replace(/^\s*de\s+/, "").trim(), date].filter(Boolean).join(" · ");
    const rest = text.slice(m[0].length).trim();
    if (rest) text = (m[1] || "") + rest;
  }
  if (!text) text = hostLabel(i.domain as string) || (i.completeness === "incompleto" ? "Endereço pendente de identificação" : "");
  return { meta, text };
}

function RowText({ item }: { item: Item }) {
  const { meta, text } = cardText(item);
  return <>{meta ? <span className="k">{meta}</span> : null}{text}</>;
}

export function ItemRow({ item, selected, onSelect, current, onOpen, checked, onCheck, showReasons }: {
  item: Item; selected?: boolean; current?: boolean; onSelect?: () => void; onOpen?: () => void; checked?: boolean; onCheck?: (v: boolean) => void; showReasons?: boolean;
}) {
  const router = useRouter();
  const open = onOpen || (() => router.push(`/ficha?id=${item.id}`));
  return (
    <div className="irow" role="link" tabIndex={0} aria-current={current || selected ? true : undefined} onClick={(e) => ((e.metaKey || e.ctrlKey) && onCheck ? onCheck(!checked) : onSelect ? onSelect() : open())}
      onKeyDown={(e) => { if (e.key === "Enter") (onSelect || open)(); if (e.key === " " && onCheck) { e.preventDefault(); onCheck(!checked); } }} data-id={item.id}>
      {onCheck && <input type="checkbox" className="check sel" checked={!!checked} onClick={(e) => e.stopPropagation()} onChange={(e) => onCheck(e.target.checked)} aria-label={`Selecionar ${item.title || item.url}`} />}
      <span className="fav"><Favicon item={item} /></span>
      <span style={{ minWidth: 0 }}>
        <span className="t" style={{ display: "block" }}>{item.favorite ? <Icon name="star" size={13} className="warn" label="Favorito" /> : null} {titleOf(item)}</span>
        <span className="s" style={{ display: "block" }}>
          {showReasons && item.reasons?.length ? <span className="soft">{item.reasons.slice(0, 2).join(" · ")}</span> : <RowText item={item} />}
        </span>
      </span>
      <span className="meta">
        <StatusSeal item={item} />
        <span className="seal" title={CONTENT_TYPES[item.content_type as string]}>{(CONTENT_TYPES[item.content_type as string] || "Link").split(" ")[0]}</span>
        <span className="callno d-only">{callNo(item)}</span>
      </span>
    </div>
  );
}

export function ItemTile({ item }: { item: Item }) {
  const router = useRouter();
  const img = (item.meta as { image?: string })?.image;
  const { meta, text } = cardText(item);
  return (
    <article className="tile" onClick={() => router.push(`/ficha?id=${item.id}`)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && router.push(`/ficha?id=${item.id}`)} aria-label={item.title || item.url || "Referência"}>
      {img ? <div className="img" style={{ backgroundImage: `url("${String(img).replace(/"/g, "")}")` }} /> : null}
      <div className="row-gap" style={{ gap: 8 }}>
        <span className="fav" style={{ width: 22, height: 22, display: "grid", placeItems: "center" }}><Favicon item={item} size={16} /></span>
        <span className="callno" title="Código desta ficha na sua biblioteca">{callNo(item)}</span>
        <span className="spacer" />
        {item.favorite ? <Icon name="star" size={14} className="warn" label="Favorito" /> : null}
      </div>
      <div className="t clamp2">{titleOf(item)}</div>
      {meta ? <div className="k">{meta}</div> : null}
      <div className="s clamp2">{text}</div>
      <footer>
        <StatusSeal item={item} />
        <span className="seal"><Icon name={TYPE_ICON[item.content_type as string] || "link"} size={11} /> {(CONTENT_TYPES[item.content_type as string] || "Link").split(" ")[0]}</span>
        {item.pricing && item.pricing !== "desconhecido" ? <span className="seal">{PRICING[item.pricing as string]?.split(" ")[0]}</span> : null}
      </footer>
    </article>
  );
}

export function ItemTable({ items, sort, onSort, checked, onCheck }: { items: Item[]; sort?: string; onSort?: (s: string) => void; checked?: Set<string>; onCheck?: (id: string, v: boolean) => void }) {
  const router = useRouter();
  const th = (key: string, label: string) => (
    <th onClick={() => onSort?.(key)} aria-sort={sort === key ? "descending" : undefined} scope="col">{label}{sort === key ? " ↓" : ""}</th>
  );
  return (
    <div className="table-wrap">
      <table className="t">
        <thead>
          <tr>
            {onCheck && <th style={{ width: 34 }}><span className="sr">Selecionar</span></th>}
            <th style={{ width: 90 }}>Nº</th>
            {th("title", "Título")}
            <th>Tipo</th>
            <th>Categorias</th>
            <th>Preço</th>
            <th>Plataformas</th>
            <th>Meu status</th>
            {th("recent", "Inclusão")}
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.id} onClick={() => router.push(`/ficha?id=${i.id}`)}>
              {onCheck && <td onClick={(e) => e.stopPropagation()}><input type="checkbox" className="check" checked={checked?.has(i.id)} onChange={(e) => onCheck(i.id, e.target.checked)} aria-label={`Selecionar ${i.title}`} /></td>}
              <td><span className="callno" title="Código desta ficha na sua biblioteca">{callNo(i)}</span></td>
              <td><b style={{ fontWeight: 500 }}>{titleOf(i)}</b><div className="muted ellipsis" style={{ fontSize: "calc(12.5 * var(--u))", maxWidth: 360 }}>{hostLabel(i.domain as string)}</div></td>
              <td>{CONTENT_TYPES[i.content_type as string] || "—"}</td>
              <td>{((i.categories as string[]) || []).map((c) => CATEGORY_BY_SLUG[c]?.label || c).join(", ") || "—"}</td>
              <td>{PRICING[i.pricing as string] || "—"}</td>
              <td>{((i.platforms as string[]) || []).join(", ") || "—"}</td>
              <td>{PERSONAL_STATUS[i.personal_status as string]}</td>
              <td className="num">{fmtDate(i.added_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SkeletonList({ n = 6 }: { n?: number }) {
  return (
    <div className="list" aria-busy="true">
      {Array.from({ length: n }).map((_, i) => (
        <div key={i} className="irow" style={{ cursor: "default" }}>
          <span className="fav" />
          <span><div className="skeleton" style={{ width: `${50 + ((i * 13) % 40)}%` }} /><div className="skeleton" style={{ width: "70%", marginTop: 8, height: 10 }} /></span>
        </div>
      ))}
    </div>
  );
}
