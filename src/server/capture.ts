// Captura pela extensão do navegador: a página é lida na aba do usuário e enviada já interpretada.
import { sql } from "./db";
import { ApiError, v } from "./http";
import { createEntries, snapshot, writeSearchDoc } from "./items";
import { analyzeItem } from "./pipeline";
import { assertStorage, consumeRich, entitlementsOf, richLeft } from "./plans";
import { normalizeUrl, domainOf, truncate } from "@/lib/text";

type Rec = Record<string, unknown>;
const UNREADABLE = ["privado", "bloqueado", "indisponivel_temporario"];
const str = (x: unknown, n: number) => (typeof x === "string" && x.trim() ? x.trim().slice(0, n) : null);
const httpUrl = (x: unknown) => {
  const s = str(x, 2000);
  return s && /^https?:\/\//i.test(s) ? s : null;
};
const list = <T>(x: unknown, n: number, map: (y: unknown) => T | null): T[] => (Array.isArray(x) ? x.slice(0, n * 2).map(map).filter((y): y is T => y !== null).slice(0, n) : []);

// Fatos legíveis dos dados estruturados (schema.org) para a ficha.
function structured(raw: unknown): Rec[] {
  const out: Rec[] = [];
  const walk = (n: unknown, depth = 0) => {
    if (!n || typeof n !== "object" || depth > 3 || out.length >= 6) return;
    if (Array.isArray(n)) return n.forEach((x) => walk(x, depth));
    const o = n as Rec;
    if (Array.isArray(o["@graph"])) return walk(o["@graph"], depth + 1);
    const type = Array.isArray(o["@type"]) ? (o["@type"] as unknown[]).join(", ") : str(o["@type"], 60);
    if (!type || /^(WebSite|WebPage|BreadcrumbList|SearchAction|ImageObject|SiteNavigationElement|ReadAction|EntryPoint|ListItem)$/i.test(type)) return;
    const offer = (Array.isArray(o.offers) ? o.offers[0] : o.offers) as Rec | undefined;
    const rating = o.aggregateRating as Rec | undefined;
    const person = (p: unknown) => (typeof p === "string" ? p : Array.isArray(p) ? (p as Rec[]).map((x) => x?.name).filter(Boolean).join(", ") : (p as Rec)?.name);
    const f: Rec = {
      tipo: type,
      nome: str(o.name ?? o.headline, 200),
      autor: str(person(o.author), 160),
      publicado: str(o.datePublished, 40),
      atualizado: str(o.dateModified, 40),
      preco: offer ? str([offer.priceCurrency, offer.price ?? offer.lowPrice].filter(Boolean).join(" "), 60) : null,
      disponibilidade: offer ? str(String(offer.availability || "").replace(/^https?:\/\/schema\.org\//, ""), 40) : null,
      nota: rating ? str(`${rating.ratingValue}${rating.ratingCount || rating.reviewCount ? ` (${rating.ratingCount || rating.reviewCount} avaliações)` : ""}`, 60) : null,
      sistema: str(o.operatingSystem, 80),
      categoria: str(o.applicationCategory ?? o.genre, 80),
      local: str((o.location as Rec)?.name, 120),
      inicio: str(o.startDate, 40),
    };
    out.push(Object.fromEntries(Object.entries(f).filter(([, val]) => val)));
  };
  walk(raw);
  return out;
}

export async function lookup(userId: string, rawUrl: string) {
  const norm = normalizeUrl(rawUrl);
  if (!norm) return { saved: false, domain_unreadable: false };
  const domain = domainOf(rawUrl);
  const [it] = await sql`select id, seq, title, added_at, link_status, categories, analysis_source, (details ? 'capture') as captured
                         from items where user_id = ${userId} and deleted_at is null and url_normalized = ${norm} limit 1`;
  // Domínio ilegível pelo servidor: há itens bloqueados/privados e nenhum lido com sucesso.
  const [d] = await sql`select count(*) filter (where link_status = any(${UNREADABLE})) > 0 and count(*) filter (where link_status = 'disponivel' and (details ? 'capture') = false) = 0 as x
                        from items where user_id = ${userId} and deleted_at is null and domain = ${domain}`;
  return {
    saved: !!it,
    item: it ? { id: it.id, seq: it.seq, title: it.title, added_at: it.added_at, link_status: it.link_status, categories: it.categories, captured: it.captured } : null,
    needs_capture: !!it && !it.captured && UNREADABLE.includes(it.link_status),
    domain_unreadable: !!d?.x,
  };
}

export async function capture(userId: string, b: Rec) {
  const url = httpUrl(b.url);
  if (!url || !normalizeUrl(url)) throw new ApiError(400, "Endereço da página inválido.");
  // Plano Grátis salva o link normalmente; leitura da página, prints e destaques são do Pro (o servidor lê a URL sozinho).
  const ent = await entitlementsOf(userId);
  // Grátis tem uma cota mensal de capturas completas: mostra o valor do Pro antes do muro. Consumida só depois de o item existir.
  const left = await richLeft(userId, ent);
  const wantsRich = left === null || left > 0;
  if (!wantsRich) for (const k of ["html", "readable", "selection", "screenshot", "jsonld", "images", "videos", "code", "frames"]) delete b[k];
  const html = typeof b.html === "string" ? b.html.slice(0, 2_500_000) : null;
  const rd = (b.readable && typeof b.readable === "object" ? b.readable : {}) as Rec;
  const readable = { title: str(rd.title, 300), text: str(rd.text, 200_000), excerpt: str(rd.excerpt, 600) };
  const selection = str(b.selection, 4000);
  const note = str(b.note, 20000);
  const tags = v.arr(b.tags, 20).map((t) => t.trim().toLowerCase().slice(0, 40)).filter(Boolean);
  const title = str(b.title, 300);

  // Print opcional: JPEG/WebP/PNG em data URL, até 700 KB.
  let shot: { file_id: string; at: string } | null = null;
  const m = typeof b.screenshot === "string" ? b.screenshot.match(/^data:(image\/(?:jpeg|webp|png));base64,([A-Za-z0-9+/=]+)$/) : null;
  let shotBuf: Buffer | null = null;
  if (m) {
    shotBuf = Buffer.from(m[2], "base64");
    if (shotBuf.length > 700_000) throw new ApiError(413, "Print grande demais.");
    await assertStorage(userId, ent, shotBuf.length);
  }

  const norm = normalizeUrl(url)!;
  let [it] = await sql`select id, seq, title, link_status, details, tags, notes from items where user_id = ${userId} and deleted_at is null and url_normalized = ${norm} limit 1`;
  let created = false;
  if (!it) {
    const res = await createEntries(userId, [{ url, title, tags, client_id: str(b.client_id, 80) }], { source: "extensao" });
    const id = res.created[0]?.id || res.duplicates[0]?.existingId;
    if (!id) throw new ApiError(400, "Não foi possível salvar esta página.");
    created = !!res.created[0];
    [it] = await sql`select id, seq, title, link_status, details, tags, notes from items where id = ${id}`;
  } else {
    await snapshot(it.id, userId, "captura");
  }

  let rich = wantsRich;
  if (rich && left !== null) rich = !!(html || readable.text || shotBuf) && (await consumeRich(userId, ent.rich_capture_quota));

  if (rich && shotBuf && m) {
    const [f] = await sql`insert into files (user_id, name, mime, size, data) values (${userId}, ${`print-${it.seq}-${Date.now()}.${m[1].split("/")[1]}`}, ${m[1]}, ${shotBuf.length}, ${shotBuf}) returning id`;
    shot = { file_id: f.id, at: new Date().toISOString() };
  }

  const prev = ((it.details || {}) as Rec).capture as Rec | undefined;
  const prevShots = (Array.isArray(prev?.screenshots) ? prev!.screenshots : []) as { file_id: string }[];
  const shots = shot ? [shot, ...prevShots].slice(0, 3) : prevShots;
  const dropped = prevShots.filter((s) => !shots.includes(s)).map((s) => s.file_id);
  // Mesma regra da purga da Lixeira: print que algum snapshot do histórico ainda cita (ex.: o da mesclagem) não é apagado.
  if (dropped.length)
    await sql`delete from files f where f.user_id = ${userId} and f.id = any(${dropped})
              and not exists (select 1 from item_history h where h.user_id = f.user_id and h.snapshot::text like '%' || f.id::text || '%')`;
  const prevSel = (Array.isArray(prev?.highlights) ? prev!.highlights : []) as { text: string; at: string }[];
  const highlights = selection && !prevSel.some((h) => h.text === selection) ? [{ text: selection, at: new Date().toISOString() }, ...prevSel].slice(0, 20) : prevSel;

  const cap: Rec = {
    at: new Date().toISOString(),
    via: "extensao",
    browser: str(b.browser, 40),
    lang: str(b.lang, 20),
    highlights,
    structured: structured(b.jsonld),
    images: list(b.images, 24, (x) => {
      const o = (x || {}) as Rec;
      const src = httpUrl(o.src);
      return src ? { src, alt: str(o.alt, 160), w: Number(o.w) || null, h: Number(o.h) || null } : null;
    }),
    videos: list(b.videos, 12, (x) => {
      const o = (x || {}) as Rec;
      const src = httpUrl(o.src);
      return src ? { src, provider: str(o.provider, 30), id: str(o.id, 60) } : null;
    }),
    code: list(b.code, 15, (x) => {
      const c = str(x, 4000);
      return c && c.length > 8 ? c : null;
    }),
    frames: list(b.frames, 5, (x) => httpUrl((x as Rec)?.src)),
    screenshots: shots,
    text_chars: readable.text?.length || 0,
  };

  // Título: o digitado no popup vale sempre; o da página substitui um título vazio ou vindo de tela de login.
  const edited = new Set<string>(((it.details || {}) as Rec).user_edited as string[] || []);
  const titleEdited = b.title_edited === true && !!title;
  const newTitle = titleEdited || (title && !edited.has("title") && (!it.title || UNREADABLE.includes(it.link_status))) ? title : it.title;
  if (titleEdited) edited.add("title");
  const notes = note ? [it.notes, note].filter(Boolean).join("\n\n") : it.notes;
  await sql`update items set details = details || ${sql.json((rich ? { capture: cap, user_edited: [...edited] } : { user_edited: [...edited] }) as never)},
            title = ${newTitle ?? null}, notes = ${notes ?? null}, is_private = is_private or ${b.private === true},
            updated_at = now() where id = ${it.id}`;

  await analyzeItem(userId, it.id, rich ? { html, readable, title } : undefined);

  // Tags informadas na captura entram depois da análise e ficam marcadas como do usuário.
  if (tags.length) {
    await sql`update items set tags = array(select t from unnest(${tags}::text[] || tags) with ordinality u(t, o) group by t order by min(o)),
              details = jsonb_set(details, '{user_edited}', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements_text(coalesce(details->'user_edited', '[]'::jsonb) || '["tags"]'::jsonb) x))
              where id = ${it.id}`;
    await writeSearchDoc(it.id);
  }

  if (b.collection_id) {
    const cid = v.uuid(b.collection_id);
    await sql`insert into collection_items (collection_id, item_id) select ${cid}, ${it.id} where exists (select 1 from collections where id = ${cid} and user_id = ${userId} and deleted_at is null) on conflict do nothing`;
  }
  if (b.project_id) {
    const pid = v.uuid(b.project_id);
    await sql`insert into project_items (project_id, item_id, user_id, status, reason) select ${pid}, ${it.id}, ${userId}, 'aceita', 'Adicionado pela extensão'
              where exists (select 1 from projects where id = ${pid} and user_id = ${userId} and deleted_at is null)
              on conflict (project_id, item_id) do update set status = 'aceita', updated_at = now()`;
  }
  const [r] = await sql`select id, seq, title, summary, categories, tags, content_type, link_status, analysis_status from items where id = ${it.id}`;
  return { created, rich, item: { ...r, summary: r.summary ? truncate(r.summary, 220) : null } };
}

// Desfazer: só para a página criada agora pela extensão (vai para a Lixeira).
export async function undoCapture(userId: string, id: string) {
  const [r] = await sql`update items set deleted_at = now(), updated_at = now() where id = ${id} and user_id = ${userId} and source = 'extensao'
                        and deleted_at is null and created_at > now() - interval '30 minutes' returning id`;
  if (!r) throw new ApiError(409, "Só dá para desfazer logo após salvar uma página nova.");
  return { ok: true };
}
