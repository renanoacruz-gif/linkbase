// Fila de processamento: Receber → Extrair → Validar → Interpretar → Resumir → Categorizar → Relacionar → Armazenar.
import { createHash } from "node:crypto";
import { sql } from "./db";
import { safeFetch, decodeBody, linkStatusFrom, type FetchResult } from "./fetcher";
import { extractHtml, extractPdf, looksLikeLoginWall } from "./extract";
import { readRepo, RateLimited, type RepoInfo } from "./github";
import { classify, ruleSummary } from "./classify";
import { chat, embed, parseJsonLoose, ANALYSIS_SYSTEM, analysisUserPrompt, BudgetExceeded, providers } from "./ai";
import { getSettings } from "./settings";
import { writeSearchDoc, snapshot } from "./items";
import { entitlementsOf } from "./plans";
import { computeRelations, suggestProjects } from "./relations";
import { notifyUser } from "./push";
import { parseGithubRepo, youtubeId, domainOf, truncate } from "@/lib/text";
import { CATEGORIES, CONTENT_TYPES, PRICING, PLATFORMS, INSTALL_METHODS } from "@/lib/taxonomy";

export async function enqueue(userId: string, itemIds: string[], type: "analyze" | "check" | "embed" = "analyze", opts: { force?: boolean } = {}) {
  if (!itemIds.length) return;
  await sql`insert into jobs (user_id, item_id, type, run_after)
            select ${userId}, x, ${type}, now() from unnest(${itemIds}::uuid[]) x
            where exists (select 1 from items i where i.id = x and i.user_id = ${userId} and (i.url is not null or i.kind <> 'link'))
              and not exists (select 1 from jobs j where j.item_id = x and j.type = ${type} and j.status in ('queued','running'))`;
  if (type === "analyze") await sql`update items set analysis_status = 'pendente', details = details || ${sql.json({ force_ai: !!opts.force } as never)} where id = any(${itemIds}) and user_id = ${userId} and url is not null`;
}

let running = false;

export async function processQueue({ maxJobs = 6, budgetMs = 25000, userId }: { maxJobs?: number; budgetMs?: number; userId?: string } = {}) {
  if (running) return { processed: 0, busy: true };
  running = true;
  const start = Date.now();
  let processed = 0;
  try {
    await sql`update jobs set status = 'queued' where status = 'running' and updated_at < now() - interval '5 minutes'`;
    while (processed < maxJobs && Date.now() - start < budgetMs) {
      const jobs = await sql`
        update jobs set status = 'running', attempts = attempts + 1, updated_at = now()
        where id in (select id from jobs where status = 'queued' and run_after <= now() ${userId ? sql`and user_id = ${userId}` : sql``}
                     order by (type = 'check'), id limit 3 for update skip locked)
        returning *`;
      if (!jobs.length) break;
      await Promise.all(
        jobs.map(async (job) => {
          try {
            if (job.type === "analyze") await analyzeItem(job.user_id, job.item_id);
            else if (job.type === "check") await checkItem(job.user_id, job.item_id);
            else if (job.type === "embed") await embedItem(job.user_id, job.item_id);
            await sql`update jobs set status = 'done', updated_at = now(), last_error = null where id = ${job.id}`;
          } catch (e) {
            const err = e as Error;
            if (e instanceof RateLimited) {
              await sql`update jobs set status = 'queued', run_after = ${e.resetAt}, last_error = ${err.message}, updated_at = now() where id = ${job.id}`;
              await sql`update items set analysis_error = 'Aguardando liberação da API do GitHub.' where id = ${job.item_id}`;
            } else if (job.attempts < 3) {
              await sql`update jobs set status = 'queued', run_after = now() + ${job.attempts * 30 + " seconds"}::interval, last_error = ${err.message}, updated_at = now() where id = ${job.id}`;
            } else {
              await sql`update jobs set status = 'error', last_error = ${err.message}, updated_at = now() where id = ${job.id}`;
              if (job.type === "analyze") await sql`update items set analysis_status = 'erro', analysis_error = ${truncate(err.message, 300)} where id = ${job.item_id}`;
            }
          }
          processed++;
        }),
      );
    }
    await notifyFinishedBatches();
  } finally {
    running = false;
  }
  return { processed, busy: false };
}

async function notifyFinishedBatches() {
  const done = await sql`
    select user_id, count(*)::int as n from jobs where type = 'analyze' and status in ('done','error') and updated_at > now() - interval '2 minutes'
    and not exists (select 1 from jobs j2 where j2.user_id = jobs.user_id and j2.status in ('queued','running') and j2.type = 'analyze')
    group by user_id`;
  for (const d of done) {
    const s = await getSettings(d.user_id);
    if (s.notifications.pushOnBatchDone) await notifyUser(d.user_id, { title: "LinkBase", body: `${d.n} referência(s) processada(s).`, url: "/entrada" }).catch(() => {});
  }
}

// ---------- Análise ----------

type Facts = Record<string, unknown>;

// Conteúdo lido no navegador pela extensão: substitui o acesso do servidor à página.
export type CapturedContent = { html?: string | null; readable?: { title?: string | null; text?: string | null; excerpt?: string | null } | null; title?: string | null };

export async function analyzeItem(userId: string, itemId: string, captured?: CapturedContent) {
  const [item] = await sql`select * from items where id = ${itemId} and user_id = ${userId} and deleted_at is null`;
  if (!item) return;
  const settings = await getSettings(userId);
  await sql`update items set analysis_status = 'processando', analysis_error = null where id = ${itemId}`;
  await snapshot(itemId, userId, "reanalise");

  const facts: Facts = {};
  const details: Record<string, unknown> = {};
  let title: string | null = item.title;
  let description: string | null = null;
  let text: string = item.kind === "note" ? item.notes || "" : item.content_text || "";
  let linkStatus = item.link_status;
  let httpStatus: number | null = null;
  let finalUrl: string | null = null;
  let meta: Record<string, unknown> = item.meta || {};
  let repo: RepoInfo | null = null;
  let isVideo = false, isPdf = item.kind === "file";
  let keywords: string[] = [];
  let jsonLdTypes: string[] = [];
  let ogType: string | null = null;
  let installHints: string[] = [];
  let software: { os?: string; price?: string } | null = null;
  const limitations: string[] = [];
  let stored = false;

  const useRepo = (r: RepoInfo) => {
    repo = r;
    linkStatus = r.archived ? "arquivado" : "disponivel";
    httpStatus = 200;
    title = title || r.fullName;
    description = r.description;
    text = r.readme;
    installHints = r.installHints;
    details.github = { fullName: r.fullName, description: r.description, homepage: r.homepage, language: r.language, languages: r.languages, license: r.license, stars: r.stars, forks: r.forks, openIssues: r.openIssues, archived: r.archived, fork: r.fork, topics: r.topics, pushedAt: r.pushedAt, createdAt: r.createdAt, release: r.release, rootFiles: r.rootFiles, requirements: r.requirements, maintenance: r.maintenance, installHints: r.installHints, isSkill: r.isSkill };
    details.links = [...new Set([r.homepage, ...[...r.readme.matchAll(/https?:\/\/[^\s)>\]"']+/g)].map((m) => m[0])].filter(Boolean) as string[])].slice(0, 200);
    Object.assign(facts, { github: details.github });
    meta = { ...meta, favicon: "https://github.com/favicon.ico", siteName: "GitHub" };
  };

  if (captured && item.url) {
    const ex = captured.html ? extractHtml(captured.html, item.url) : null;
    const rd = captured.readable || null;
    title = title || rd?.title || ex?.title || captured.title || null;
    description = ex?.description || rd?.excerpt || null;
    const rt = (rd?.text || "").trim();
    text = (rt.length >= 200 || !ex ? rt : ex.text).slice(0, 120000);
    if (ex) {
      keywords = ex.keywords;
      jsonLdTypes = ex.jsonLdTypes;
      ogType = ex.ogType;
      installHints = ex.installHints;
      software = ex.software;
      details.links = ex.links.slice(0, 200);
      details.headings = ex.headings.slice(0, 25);
      details.meta_description = ex.description;
      meta = { ...meta, image: ex.image, favicon: ex.favicon, siteName: ex.siteName, lang: ex.lang, author: ex.author, published: ex.published, canonical: ex.canonical };
      Object.assign(facts, { description: ex.description, siteName: ex.siteName, jsonLd: jsonLdTypes, software });
    }
    if (["pendente", "sem_url"].includes(linkStatus)) linkStatus = "disponivel";
    const gh = parseGithubRepo(item.url);
    if (gh) {
      const r = await readRepo(gh.owner, gh.repo).catch(() => null);
      if (r && "fullName" in r) useRepo(r);
    }
    const yt = youtubeId(item.url);
    if (yt) {
      isVideo = true;
      details.video = { id: yt, note: "Lido no navegador: título, descrição e o que estava visível na página. A transcrição só entra se estiver aberta na tela." };
      meta = { ...meta, image: meta.image || `https://i.ytimg.com/vi/${yt}/hqdefault.jpg` };
    }
    if (looksLikeLoginWall(text, title)) {
      limitations.push("No navegador, a página mostrava uma tela de login; o conteúdo não foi lido.");
      text = "";
      description = null;
    } else if (!text.trim()) limitations.push("A página não tinha texto legível no navegador.");
  } else if (item.url && item.details?.capture && !parseGithubRepo(item.url)) {
    // Lido pela extensão: reanalisa a captura (o servidor pode não ter acesso à página).
    stored = true;
    description = (item.details.meta_description as string) || null;
    isVideo = !!youtubeId(item.url);
    limitations.push("Reanalisado a partir da captura feita no navegador. Para atualizar o conteúdo, salve a página de novo pela extensão.");
  } else if (item.url) {
    const gh = parseGithubRepo(item.url);
    const yt = youtubeId(item.url);
    if (gh) {
      const r = await readRepo(gh.owner, gh.repo);
      if ("fullName" in r) {
        repo = r;
        linkStatus = r.archived ? "arquivado" : "disponivel";
        httpStatus = 200;
        title = title || r.fullName;
        description = r.description;
        text = r.readme;
        installHints = r.installHints;
        details.github = { fullName: r.fullName, description: r.description, homepage: r.homepage, language: r.language, languages: r.languages, license: r.license, stars: r.stars, forks: r.forks, openIssues: r.openIssues, archived: r.archived, fork: r.fork, topics: r.topics, pushedAt: r.pushedAt, createdAt: r.createdAt, release: r.release, rootFiles: r.rootFiles, requirements: r.requirements, maintenance: r.maintenance, installHints: r.installHints, isSkill: r.isSkill };
        details.links = [...new Set([r.homepage, ...[...r.readme.matchAll(/https?:\/\/[^\s)>\]"']+/g)].map((m) => m[0])].filter(Boolean) as string[])].slice(0, 200);
        Object.assign(facts, { github: details.github });
        meta = { ...meta, favicon: "https://github.com/favicon.ico", siteName: "GitHub" };
      } else {
        const st = linkStatusFrom({ status: r.status, chain: [item.url], finalUrl: item.url, headers: {} } as unknown as FetchResult, null, item.link_status);
        linkStatus = st.status;
        httpStatus = r.status;
        limitations.push(r.status === 404 ? "Repositório não encontrado ou privado (o GitHub responde 404 nos dois casos)." : `GitHub respondeu ${r.status}.`);
      }
    } else {
      let res: FetchResult | null = null;
      try {
        res = await safeFetch(item.url);
        const st = linkStatusFrom(res, null, item.link_status);
        linkStatus = st.status;
        if (st.note) limitations.push(st.note);
        httpStatus = res.status;
        finalUrl = res.finalUrl !== item.url ? res.finalUrl : null;
      } catch (e) {
        const st = linkStatusFrom(null, e, item.link_status);
        linkStatus = st.status;
        limitations.push(st.note || "Não foi possível acessar o endereço.");
      }
      if (res?.ok) {
        if (res.contentType.includes("pdf") || /\.pdf($|\?)/i.test(res.finalUrl)) {
          isPdf = true;
          const pdf = await extractPdf(res.body).catch(() => null);
          if (pdf) {
            text = pdf.text;
            title = title || pdf.title;
            details.pdf = { pages: pdf.pages };
          } else limitations.push("PDF ilegível.");
        } else if (res.contentType.includes("html") || res.contentType.includes("xml") || !res.contentType) {
          const ex = extractHtml(decodeBody(res), res.finalUrl);
          title = title || ex.title;
          description = ex.description;
          text = ex.text;
          keywords = ex.keywords;
          jsonLdTypes = ex.jsonLdTypes;
          ogType = ex.ogType;
          installHints = ex.installHints;
          software = ex.software;
          details.links = ex.links.slice(0, 200);
          details.headings = ex.headings.slice(0, 25);
          details.meta_description = ex.description;
          meta = { ...meta, image: ex.image, favicon: ex.favicon, siteName: ex.siteName, lang: ex.lang, author: ex.author, published: ex.published, canonical: ex.canonical };
          Object.assign(facts, { description: ex.description, siteName: ex.siteName, jsonLd: jsonLdTypes, software });
          if (res.truncated) limitations.push("Página muito grande: apenas o início foi lido.");
          if (looksLikeLoginWall(ex.text, ex.title)) {
            linkStatus = "privado";
            limitations.push("A página exige login. O LinkBase não contorna autenticação e não leu o conteúdo.");
            text = "";
            description = null;
            installHints = [];
          } else if (!ex.text.trim()) {
            limitations.push("A página não tem texto legível sem executar JavaScript (ou exige login); resumo não gerado.");
          }
        } else if (res.contentType.includes("json") || res.contentType.startsWith("text/")) {
          text = decodeBody(res).slice(0, 60000);
          if (/markdown|\.md($|\?)/i.test(res.contentType + " " + res.finalUrl)) title = title || text.match(/^#\s+(.+)$/m)?.[1]?.trim() || null;
        } else {
          limitations.push(`Tipo de conteúdo não interpretado (${res.contentType.split(";")[0]}).`);
        }
      }
      if (yt) {
        isVideo = true;
        details.video = { id: yt, transcript: "indisponivel", note: "A transcrição não foi acessada: o YouTube não oferece transcrições por API pública sem autenticação. O resumo usa apenas título e descrição." };
        limitations.push("Transcrição do vídeo não acessada; resumo limitado ao título e à descrição.");
        meta = { ...meta, image: meta.image || `https://i.ytimg.com/vi/${yt}/hqdefault.jpg` };
      }
    }
  } else if (item.kind === "file" && item.file_id) {
    const [f] = await sql`select text_content, name from files where id = ${item.file_id}`;
    text = f?.text_content || "";
    title = title || f?.name || null;
  }

  // Regras locais
  const rules = classify({
    url: item.url, domain: item.domain || domainOf(item.url), title, description, text, keywords, topics: repo?.topics, kind: item.kind,
    isGithub: !!repo, isSkill: repo?.isSkill, isVideo, isPdf, jsonLdTypes, ogType, license: repo?.license, installHints, softwareOs: software?.os, price: software?.price,
  });
  if (item.details?.declared_type && CONTENT_TYPES[item.details.declared_type]) rules.content_type = item.details.declared_type;
  const sum = ruleSummary(description, item.kind === "note" ? text : repo ? repo.description : text.slice(0, 600));
  const out: Record<string, unknown> = {
    title: title ? truncate(title, 300) : null,
    summary: sum.summary,
    what_it_does: sum.what,
    use_cases: null,
    how_to_use: installHints.length ? `Instalação indicada pela fonte (não executada pelo LinkBase): ${installHints.slice(0, 3).join(" · ")}` : null,
    ...rules,
    requirements: repo?.requirements.join(", ") || null,
  };
  let source = "regras";

  // IA (somente quando configurada e autorizada)
  const wantAI = settings.ai.enabled && (settings.ai.useInAutoProcessing || item.details?.force_ai) && text.trim().length > 40;
  if (wantAI && (await providers(userId)).length) {
    const projects = (await sql`select name, description from projects where user_id = ${userId} and deleted_at is null`).map((p) => `${p.name}${p.description ? ` (${p.description})` : ""}`);
    try {
      const r = await chat(userId, "analise", ANALYSIS_SYSTEM, analysisUserPrompt({ url: item.url, title, type: rules.content_type, facts, text, projects }), {
        json: true,
        allowExternal: !item.is_private || settings.ai.allowPrivateToExternal,
      });
      const j = parseJsonLoose(r.text);
      if (j) {
        const str = (x: unknown, n: number) => (typeof x === "string" && x.trim() ? truncate(x.trim(), n) : null);
        const list = (x: unknown, allowed?: readonly string[], n = 8) =>
          Array.isArray(x) ? [...new Set(x.filter((s) => typeof s === "string").map((s: string) => s.trim()).filter((s) => s && (!allowed || allowed.includes(s))))].slice(0, n) : [];
        out.title = out.title || str(j.titulo, 300);
        out.summary = str(j.resumo, 600) || out.summary;
        out.what_it_does = str(j.o_que_faz, 400) || out.what_it_does;
        out.use_cases = str(j.para_que_serve, 600);
        out.how_to_use = str(j.como_usar, 800) || out.how_to_use;
        if (typeof j.tipo === "string" && CONTENT_TYPES[j.tipo] && !item.details?.declared_type) out.content_type = repo && j.tipo !== "skill" ? "github" : j.tipo;
        const cats = list(j.categorias, CATEGORIES.map((c) => c.slug), 3);
        if (cats.length) out.categories = [...new Set([...cats, ...(repo ? ["github"] : [])])];
        out.subcategory = str(j.subcategoria, 60) || out.subcategory;
        const tags = list(j.tags, undefined, 8).map((t) => t.toLowerCase().slice(0, 30));
        if (tags.length) out.tags = [...new Set([...tags, ...(rules.tags as string[])])].slice(0, 12);
        if (typeof j.preco === "string" && PRICING[j.preco] && rules.pricing === "desconhecido") out.pricing = j.preco;
        const pl = list(j.plataformas, PLATFORMS);
        if (pl.length) out.platforms = [...new Set([...(rules.platforms as string[]), ...pl])];
        const ins = list(j.instalacao, INSTALL_METHODS);
        if (ins.length) out.install = [...new Set([...(rules.install as string[]), ...ins])];
        out.requirements = out.requirements || str(j.requisitos, 400);
        if (j.especifico && typeof j.especifico === "object" && JSON.stringify(j.especifico).length <= 8000) details.specific = j.especifico;
        details.project_applications = str(j.aplicacoes_projetos, 600);
        source = `ia:${r.provider.kind}${r.cached ? " (cache)" : ""}`;
      }
    } catch (e) {
      limitations.push(e instanceof BudgetExceeded ? `IA não utilizada: ${e.message}` : `IA indisponível: ${truncate((e as Error).message, 160)}`);
    }
  }

  // Respeita campos editados manualmente
  // Campos editados à mão e campos gravados pelo assistente não são sobrescritos pela reanálise.
  const edited = new Set<string>([...(item.details?.user_edited || []), ...(item.details?.assistant?.fields || [])]);
  for (const k of edited) delete out[k];
  if (item.title) delete out.title; // título existente (importado ou editado) é preservado
  // Tags enviadas pela API de integração (details.declared_tags) permanecem junto das geradas pela análise.
  const declared = item.details?.declared_tags as string[] | undefined;
  if (declared?.length && Array.isArray(out.tags)) out.tags = [...new Set([...declared, ...(out.tags as string[])])].slice(0, 20);

  const hash = captured || stored ? null : createHash("sha256").update(text || "").digest("hex").slice(0, 32);
  const partial = !text.trim() || (!captured && !stored && ["privado", "bloqueado", "removido", "invalido", "indisponivel_temporario"].includes(linkStatus));
  if ((captured || stored) && source === "regras") source = "navegador";
  details.limitations = limitations;
  details.force_ai = false;
  details.needs_review = false;
  const update = {
    ...out,
    meta,
    link_status: linkStatus,
    http_status: httpStatus,
    final_url: finalUrl,
    content_text: text ? text.slice(0, 60000) : item.content_text,
    content_hash: hash,
    analysis_status: item.details?.assistant ? (item.details.assistant.status === "parcial" ? "parcial" : "concluido") : partial ? "parcial" : "concluido",
    analysis_source: item.details?.assistant ? "assistente" : source,
    analysis_error: null,
    analyzed_at: new Date(),
    last_checked_at: new Date(),
  };
  await sql`update items set ${sql(update as never)}, details = details || ${sql.json(details as never)}, version = version + 1, updated_at = now() where id = ${itemId}`;
  await writeSearchDoc(itemId);
  await computeRelations(userId, itemId);
  await suggestProjects(userId, itemId);
  if (settings.ai.enabled && settings.ai.semanticSearch) await enqueue(userId, [itemId], "embed");
}

async function embedItem(userId: string, itemId: string) {
  const [it] = await sql`select title, summary, what_it_does, use_cases, tags, categories, is_private, left(coalesce(content_text,''), 2000) as c from items where id = ${itemId}`;
  if (!it) return;
  const s = await getSettings(userId);
  const textIn = [it.title, it.summary, it.what_it_does, it.use_cases, (it.tags || []).join(", "), it.c].filter(Boolean).join("\n");
  const r = await embed(userId, [textIn], !it.is_private || s.ai.allowPrivateToExternal).catch(() => null);
  if (r) await sql`update items set embedding = ${r.vectors[0]}, embedding_model = ${r.model} where id = ${itemId}`;
}

// ---------- Verificação periódica ----------

async function checkItem(userId: string, itemId: string) {
  const [item] = await sql`select id, url, link_status, content_hash, details, final_url from items where id = ${itemId} and user_id = ${userId} and deleted_at is null`;
  if (!item?.url) return;
  const s = await getSettings(userId);
  const gh = parseGithubRepo(item.url);
  const changes: string[] = [];
  let status = item.link_status, http: number | null = null, finalUrl = item.final_url, changed = false;
  const det: Record<string, unknown> = {};
  if (gh) {
    const r = await readRepo(gh.owner, gh.repo);
    if ("fullName" in r) {
      status = r.archived ? "arquivado" : "disponivel";
      http = 200;
      const prev = item.details?.github || {};
      if (prev.release?.tag && r.release?.tag && prev.release.tag !== r.release.tag) changes.push(`Nova versão: ${prev.release.tag} → ${r.release.tag}`);
      if (!prev.archived && r.archived) changes.push("Repositório arquivado pelo autor.");
      det.github = { ...prev, stars: r.stars, archived: r.archived, pushedAt: r.pushedAt, release: r.release, maintenance: r.maintenance };
    } else {
      status = r.status === 404 ? (item.link_status === "removido" || item.link_status === "indisponivel_temporario" ? "removido" : "indisponivel_temporario") : "indisponivel_temporario";
      http = r.status;
    }
  } else {
    try {
      const res = await safeFetch(item.url, { maxBytes: 1_500_000 });
      const st = linkStatusFrom(res, null, item.link_status);
      status = st.status;
      http = res.status;
      finalUrl = res.finalUrl !== item.url ? res.finalUrl : null;
      if (res.ok && res.contentType.includes("html")) {
        const ex = extractHtml(decodeBody(res), res.finalUrl);
        const h = createHash("sha256").update(ex.text).digest("hex").slice(0, 32);
        // Página que já era privada e continua sem texto legível (ex.: só JavaScript) segue privada.
        if (looksLikeLoginWall(ex.text, ex.title) || (item.link_status === "privado" && ex.text.trim().length < 200)) status = "privado";
        else if (item.content_hash && h !== item.content_hash) {
          changed = true;
          changes.push("Conteúdo da página mudou desde a última análise.");
        }
      }
    } catch (e) {
      status = linkStatusFrom(null, e, item.link_status).status;
    }
  }
  // Página captada no navegador que o servidor não alcança (login, bloqueio): status atualiza sem pedir revisão.
  const quiet = !!item.details?.capture && ["privado", "bloqueado", "indisponivel_temporario", "redirecionado"].includes(status);
  if (status !== item.link_status && !quiet) changes.push(`Disponibilidade: ${item.link_status} → ${status}`);
  if (changes.length) await snapshot(itemId, userId, "verificacao");
  det.last_check = { at: new Date().toISOString(), changes };
  if (changes.length) det.needs_review = true;
  await sql`update items set link_status = ${status}, http_status = ${http}, final_url = ${finalUrl}, last_checked_at = now(),
            details = details || ${sql.json(det as never)}, updated_at = now(), version = version + (${changes.length ? 1 : 0})::int where id = ${itemId}`;
  if (changed && s.processing.autoReanalyzeOnChange) await enqueue(userId, [itemId], "analyze");
}

export async function scheduleChecks(limit = 40) {
  const users = await sql`select user_id, data from settings`;
  for (const u of users) {
    const days = Number(u.data?.processing?.checkIntervalDays ?? 30);
    if (!days || !(await entitlementsOf(u.user_id)).auto_checks) continue;
    const ids = (await sql`select id from items where user_id = ${u.user_id} and deleted_at is null and url is not null
                           and coalesce(last_checked_at, added_at) < now() - ${days + " days"}::interval order by last_checked_at nulls first limit ${limit}`).map((r) => r.id);
    await enqueue(u.user_id, ids, "check");
  }
}
