// Inteligência de relacionamento: duplicidades, guias ↔ ferramentas, repositórios ↔ sites,
// alternativas gratuitas e sugestões de projetos. Tudo explicável e baseado em dados reais.
import { sql } from "./db";
import { fold, jaccard, normalizeUrl, tokens } from "@/lib/text";
import { CATEGORY_BY_SLUG } from "@/lib/taxonomy";

type Row = {
  id: string; seq: number; title: string | null; url: string | null; url_normalized: string | null; domain: string | null; final_url?: string | null;
  content_type: string | null; categories: string[]; subcategory: string | null; tags: string[]; pricing: string;
  what_it_does: string | null; summary: string | null; details: Record<string, unknown>; content_text?: string | null;
};

async function upsertRelation(userId: string, a: string, b: string, type: string, score: number, reason: string, source = "regras") {
  if (a === b) return;
  const [x, y] = type === "duplicata" || type === "semelhante" ? [a, b].sort() : [a, b];
  await sql`insert into relations (user_id, a, b, type, score, reason, source) values (${userId}, ${x}, ${y}, ${type}, ${score}, ${reason}, ${source})
            on conflict (user_id, a, b, type) do update set score = greatest(relations.score, excluded.score), reason = excluded.reason
            where relations.status = 'sugerida'`;
}

const FREE = new Set(["gratuito", "open_source", "freemium"]);
const GENERIC_TITLES = new Set(["home", "inicio", "github", "docs", "documentation", "blog", "app", "login", "readme", "index"]);

export async function computeRelations(userId: string, itemId: string) {
  const [me] = (await sql`select id, seq, title, url, url_normalized, domain, final_url, content_type, categories, subcategory, tags, pricing, what_it_does, summary, details,
                          left(coalesce(content_text,''), 40000) as content_text from items where id = ${itemId} and user_id = ${userId}`) as unknown as Row[];
  if (!me) return;
  const others = (await sql`select id, seq, title, url, url_normalized, domain, final_url, content_type, categories, subcategory, tags, pricing, what_it_does, summary,
                            jsonb_build_object('links', details->'links', 'github', details->'github') as details
                            from items where user_id = ${userId} and deleted_at is null and id <> ${itemId}`) as unknown as Row[];
  const myLinks = new Set(((me.details?.links as string[]) || []).map((l) => normalizeUrl(l)).filter(Boolean) as string[]);
  const myContent = fold(me.content_text);
  const myTitle = fold(me.title).trim();
  const myTok = [...new Set([...me.tags.map(fold), ...tokens(me.what_it_does || me.summary)])];
  const gh = me.details?.github as { homepage?: string } | undefined;

  for (const o of others) {
    // 1. Duplicidade por endereço ou por título quase idêntico no mesmo domínio
    const myFinal = me.final_url ? normalizeUrl(me.final_url) : null;
    const oFinal = o.final_url ? normalizeUrl(o.final_url) : null;
    if ((myFinal && (myFinal === o.url_normalized || myFinal === oFinal)) || (oFinal && oFinal === me.url_normalized)) {
      await upsertRelation(userId, me.id, o.id, "duplicata", 0.95, "Os endereços levam à mesma página (redirecionamento).");
      continue;
    }
    if (me.url_normalized && o.url_normalized === me.url_normalized) {
      await upsertRelation(userId, me.id, o.id, "duplicata", 1, "Mesmo endereço (após normalização).");
      continue;
    }
    const oTitle = fold(o.title).trim();
    if (myTitle && oTitle && myTitle.length > 6 && myTitle === oTitle && (me.domain === o.domain || !me.url || !o.url)) {
      await upsertRelation(userId, me.id, o.id, "duplicata", 0.85, "Mesmo título" + (me.domain === o.domain ? " e mesmo domínio." : "; um dos registros não tem endereço."));
      continue;
    }
    // 2. Guia/artigo/vídeo que aponta para a ferramenta, repositório ou documentação
    const oLinks = ((o.details?.links as string[]) || []).map((l) => normalizeUrl(l));
    let linked = false;
    if (o.url_normalized && myLinks.has(o.url_normalized)) {
      linked = true;
      const t = me.content_type && ["guia", "artigo", "video", "curso"].includes(me.content_type) ? "guia_de" : o.content_type === "documentacao" ? "documentacao_de" : "complementa";
      await upsertRelation(userId, me.id, o.id, t, 0.9, `“${me.title || me.url}” contém link direto para esta referência.`);
    } else if (me.url_normalized && oLinks.includes(me.url_normalized)) {
      linked = true;
      const t = o.content_type && ["guia", "artigo", "video", "curso"].includes(o.content_type) ? "guia_de" : "complementa";
      await upsertRelation(userId, o.id, me.id, t, 0.9, `“${o.title || o.url}” contém link direto para esta referência.`);
    }
    // 3. Menção do nome em conteúdo (ex.: guia que cita "Claude Cookbooks")
    if (!linked && oTitle.length >= 8 && !GENERIC_TITLES.has(oTitle) && myContent.includes(oTitle)) {
      await upsertRelation(userId, me.id, o.id, ["guia", "artigo", "video", "curso"].includes(me.content_type || "") ? "guia_de" : "complementa", 0.6, `“${me.title || me.url}” menciona “${o.title}”.`);
    }
    // 4. Repositório ↔ site oficial ↔ documentação
    const oGh = o.details?.github as { homepage?: string } | undefined;
    const sameSite = (hp: string | undefined, u: string | null) => {
      const h = hp ? normalizeUrl(hp) : null;
      return !!h && !!u && (u === h || u.startsWith(h + "/") || u.startsWith(h + "?"));
    };
    if (sameSite(gh?.homepage, o.url_normalized)) await upsertRelation(userId, me.id, o.id, "repositorio_de", 0.9, `Site indicado pelo repositório: ${o.domain}.`);
    if (sameSite(oGh?.homepage, me.url_normalized)) await upsertRelation(userId, o.id, me.id, "repositorio_de", 0.9, `Site indicado pelo repositório: ${me.domain}.`);
    if (me.domain && o.domain && me.domain !== o.domain) {
      const root = (d: string) => d.split(".").slice(-2).join(".");
      if (root(me.domain) === root(o.domain) && (/^docs\./.test(me.domain) || /^docs\./.test(o.domain))) {
        const [doc, prod] = /^docs\./.test(me.domain) ? [me, o] : [o, me];
        await upsertRelation(userId, doc.id, prod.id, "documentacao_de", 0.8, `Documentação no mesmo domínio (${root(me.domain)}).`);
      }
    }
    // 5. Finalidade semelhante / alternativa gratuita
    const sameCat = me.categories[0] && me.categories[0] === o.categories[0] && me.categories[0] !== "outros";
    if (sameCat && me.content_type === o.content_type && ["ferramenta", "aplicativo", "github", "skill", "extensao", "site"].includes(me.content_type || "")) {
      const oTok = [...new Set([...o.tags.map(fold), ...tokens(o.what_it_does || o.summary)])];
      const j = jaccard(myTok, oTok);
      if (j >= 0.22) {
        const common = myTok.filter((t) => oTok.includes(t)).slice(0, 5).join(", ");
        const reason = `Mesma categoria (${CATEGORY_BY_SLUG[me.categories[0]]?.label}) e termos em comum: ${common}.`;
        if (me.pricing === "pago" && FREE.has(o.pricing)) await upsertRelation(userId, me.id, o.id, "alternativa_gratuita", j, reason);
        else if (o.pricing === "pago" && FREE.has(me.pricing)) await upsertRelation(userId, o.id, me.id, "alternativa_gratuita", j, reason);
        else await upsertRelation(userId, me.id, o.id, j >= 0.4 ? "alternativa" : "semelhante", j, reason);
      }
    }
  }
}

const PURPOSE_BY_CATEGORY: Record<string, string> = {
  design: "design", componentes: "frontend", apis: "integracoes", infra: "deploy", seguranca: "seguranca", ia: "ia",
  "skills-agentes": "ia", "claude-code": "ia", marketing: "marketing", saas: "monetizacao", cursos: "documentacao",
};

function guessPurpose(cats: string[], text: string, type?: string) {
  if (type && ["curso", "video", "guia", "documentacao", "artigo"].includes(type)) return "documentacao";
  if (/\b(postgres|sqlite|mysql|database|banco de dados|supabase|prisma|drizzle|redis)\b/.test(text)) return "banco";
  if (/\b(performance|lighthouse|cache|otimiza|speed|bundle)\b/.test(text)) return "performance";
  for (const c of cats) if (PURPOSE_BY_CATEGORY[c]) return PURPOSE_BY_CATEGORY[c];
  if (/\b(react|css|tailwind|frontend|ui|componente|animation)\b/.test(text)) return "frontend";
  if (/\b(api|server|backend|node|express|edge function)\b/.test(text)) return "backend";
  return null;
}

export async function suggestProjects(userId: string, itemId: string) {
  const [it] = await sql`select id, seq, title, tags, categories, subcategory, summary, what_it_does, content_type, details from items where id = ${itemId}`;
  if (!it) return;
  const projects = await sql`select id, name, description, stack, keywords from projects where user_id = ${userId} and deleted_at is null and status <> 'concluido'`;
  const itemText = fold([it.title, ...(it.tags || []), it.subcategory, it.summary, it.what_it_does, ...((it.details?.github?.topics as string[]) || [])].join(" "));
  const itemTok = new Set(tokens(itemText));
  for (const p of projects) {
    const pName = fold(p.name);
    const pTerms = [...new Set([...(p.stack || []), ...(p.keywords || [])].map(fold).concat(tokens(p.description).filter((t) => t.length > 3)))];
    const hits = pTerms.filter((t) => (t.includes(" ") ? itemText.includes(t) : itemTok.has(t)));
    const named = pName.length > 3 && itemText.includes(pName);
    const score = (named ? 1 : 0) + hits.length * 0.25;
    if (score < 0.5) continue;
    const reason = named ? `Menciona o projeto ${p.name}.` : `Compartilha termos com ${p.name}: ${hits.slice(0, 5).join(", ")}.`;
    await sql`insert into project_items (project_id, item_id, user_id, purpose, status, reason, score)
              values (${p.id}, ${itemId}, ${userId}, ${guessPurpose(it.categories || [], itemText, it.content_type)}, 'sugerida', ${reason}, ${Math.min(1, score)})
              on conflict (project_id, item_id) do update set reason = excluded.reason, score = excluded.score
              where project_items.status = 'sugerida'`;
  }
}
