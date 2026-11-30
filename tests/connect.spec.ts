import { test, expect, request as pwRequest, type APIRequestContext, type APIResponse } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// LinkBase Connect: API v1, escopos, isolamento, exportação para o Obsidian e catálogo de integrações.
// Requer banco novo, ALLOW_SIGNUP=false, LB_CONNECT_ENABLED=all e LB_CONNECT_EXPORT_PER_HOUR=20 (o mesmo valor no servidor e aqui).
//   BASE_URL=http://127.0.0.1:3000 npx playwright test tests/connect.spec.ts
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const H = { origin: APP };
const A = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
const B = { name: "Beatriz", email: "beatriz@exemplo.com", password: "senha-forte-123" };
const C = { name: "Caio", email: "caio@exemplo.com", password: "senha-forte-123" };
const U = (p: string) => `https://exemplo-connect.test${p}`;
const V = "/api/v1";

test.describe.configure({ mode: "serial" });

const ip = () => `10.7.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const client = (extra: Record<string, string> = {}) => pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { ...H, "x-forwarded-for": ip(), ...extra } });
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

let sessA: APIRequestContext, sessB: APIRequestContext, sessC: APIRequestContext, anon: APIRequestContext;
let idA = "", idB = "";
let tokFull = "", tokWrite = "", tokExport = "", tokCaptura = "", tokB = "";
const linkIds: string[] = [];
let ownA = "";

const body = async (r: APIResponse) => (await r.json()) as Record<string, any>;
const get = (t: string, path: string) => anon.get(V + path, { headers: bearer(t) });
const post = (t: string, path: string, data: unknown, headers: Record<string, string> = {}) => anon.post(V + path, { headers: { ...bearer(t), ...headers }, data });
const patch = (t: string, path: string, data: unknown) => anon.patch(V + path, { headers: bearer(t), data });
async function mint(sess: APIRequestContext, name: string, scopes: string[]) {
  const r = await sess.post("/api/ext/tokens", { data: { name, scopes } });
  expect(r.status(), await r.text()).toBe(201);
  const j = await r.json();
  return { token: j.token as string, id: j.id as string };
}

test.beforeAll(async () => {
  anon = await client();
  sessA = await client();
  expect((await sessA.post("/api/auth/register", { data: A })).status()).toBe(201);
  idA = (await (await sessA.get("/api/auth/me")).json()).user.id;
  const invite = async (u: typeof B) => {
    const inv = await (await sessA.post("/api/admin/invites", { data: { email: u.email, days: 7 } })).json();
    const s = await client();
    expect((await s.post("/api/auth/register", { data: { ...u, invite: inv.token } })).status()).toBe(201);
    return s;
  };
  sessB = await invite(B);
  sessC = await invite(C);
  idB = (await (await sessB.get("/api/auth/me")).json()).user.id;
  expect((await sessA.patch(`/api/admin/users/${idB}/plan`, { data: { plan: "pro" } })).ok()).toBeTruthy();
});
test.afterAll(async () => {
  for (const c of [anon, sessA, sessB, sessC]) await c?.dispose();
});

test("1. sem token: 401 com corpo padronizado, x-request-id e versão; token na URL é recusado", async () => {
  const r = await anon.get(`${V}/links`);
  expect(r.status()).toBe(401);
  expect(r.headers()["x-linkbase-api-version"]).toBe("1");
  expect(r.headers()["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  const j = await body(r);
  expect(j.error).toMatchObject({ code: "unauthorized" });
  expect(j.request_id).toBe(r.headers()["x-request-id"]);
  const bad = await anon.get(`${V}/links`, { headers: bearer("lbx_inventado") });
  expect(bad.status()).toBe(401);
  const url = await anon.get(`${V}/links?token=abc`);
  expect(url.status()).toBe(400);
  expect((await body(url)).error.code).toBe("invalid_request");
  // rota inexistente também responde no formato novo
  const nf = await anon.get(`${V}/nada`);
  expect(nf.status()).toBe(404);
  expect((await body(nf)).error.code).toBe("not_found");
});

test("2. permissões: cada token só faz o que foi concedido; captura legada só escreve", async () => {
  tokFull = (await mint(sessA, "completo", ["links:read", "links:write", "library:search", "categories:read", "tags:read"])).token;
  tokWrite = (await mint(sessA, "só escrita", ["links:write"])).token;
  tokExport = (await mint(sessA, "exportação", ["library:export"])).token;
  tokCaptura = (await mint(sessA, "extensão", ["captura"])).token;

  // escrita não lê
  const w = await get(tokWrite, "/links");
  expect(w.status()).toBe(403);
  expect((await body(w)).error).toMatchObject({ code: "forbidden", details: { required_scope: "links:read" } });
  // leitura não escreve
  const rd = await post(tokFull, "/links", { url: U("/escopo") });
  expect(rd.status()).toBe(201); // tokFull tem links:write
  const onlyRead = (await mint(sessA, "só leitura", ["links:read"])).token;
  expect((await post(onlyRead, "/links", { url: U("/escopo2") })).status()).toBe(403);
  expect((await get(onlyRead, "/search?q=x")).status()).toBe(403);
  expect((await get(onlyRead, "/categories")).status()).toBe(403);
  expect((await get(onlyRead, "/tags")).status()).toBe(403);
  // exportação só com a permissão própria, que nenhum outro token carrega
  for (const t of [tokFull, tokWrite, onlyRead, tokCaptura]) expect((await post(t, "/export", { format: "csv" })).status()).toBe(403);
  expect((await post(tokExport, "/export", { format: "csv" })).status()).toBe(200);
  expect((await get(tokExport, "/links")).status()).toBe(403);
  // captura (extensão) herda só links:write
  expect((await post(tokCaptura, "/links", { url: U("/da-extensao") })).status()).toBe(201);
  expect((await get(tokCaptura, "/links")).status()).toBe(403);
  // escopo desconhecido ou reservado não é concedível
  expect((await sessA.post("/api/ext/tokens", { data: { name: "x", scopes: ["links:delete"] } })).status()).toBe(400);
  expect((await sessA.post("/api/ext/tokens", { data: { name: "x", scopes: ["webhooks:manage"] } })).status()).toBe(400);
  // a lista mostra as permissões novas
  const list = await (await sessA.get("/api/ext/tokens")).json();
  expect(list.tokens.find((t: any) => t.name === "completo").scopes).toEqual(["links:read", "links:write", "library:search", "categories:read", "tags:read"]);
});

test("3. plano: API é do Pro; captura legada segue livre no Grátis; a regra vale a cada chamada", async () => {
  const no = await sessC.post("/api/ext/tokens", { data: { name: "api", scopes: ["links:read"] } });
  expect(no.status()).toBe(402);
  expect((await no.json()).data).toMatchObject({ codigo: "LIMITE_PLANO", recurso: "api_token" });
  const old = await sessC.post("/api/ext/tokens", { data: { name: "extensão", scopes: ["captura"] } });
  expect(old.status()).toBe(201);
  const t = (await old.json()).token as string;
  // rota legada continua funcionando para o plano Grátis
  const share = await anon.post("/api/capture/share", { headers: bearer(t), data: { url: U("/gratis-legado") } });
  expect(share.status(), await share.text()).toBe(201);
  // a v1 não: é API
  const v1 = await post(t, "/links", { url: U("/gratis-v1") });
  expect(v1.status()).toBe(402);
  expect((await body(v1)).error.code).toBe("plan_limit");
  // mensagem antiga da permissão "analise" preservada
  const an = await sessC.post("/api/ext/tokens", { data: { name: "x", scopes: ["analise"] } });
  expect(an.status()).toBe(402);
  expect((await an.json()).error).toContain("analise");
  // rebaixamento derruba o acesso do token existente na hora, sem apagar nada
  tokB = (await mint(sessB, "da Beatriz", ["links:read", "links:write", "library:search", "categories:read", "tags:read"])).token;
  expect((await post(tokB, "/links", { url: U("/da-beatriz") })).status()).toBe(201);
  expect((await sessA.patch(`/api/admin/users/${idB}/plan`, { data: { plan: "gratis" } })).ok()).toBeTruthy();
  expect((await get(tokB, "/links")).status()).toBe(402);
  expect((await sessA.patch(`/api/admin/users/${idB}/plan`, { data: { plan: "pro" } })).ok()).toBeTruthy();
  expect((await get(tokB, "/links")).status()).toBe(200);
});

test("4. criar link: idempotente por chave e por endereço, origem e tags gravadas, entrada inválida recusada", async () => {
  const k = { "idempotency-key": "n8n-run-42" };
  const a = await post(tokFull, "/links", { url: U("/guia?id=1&utm_source=zap"), title: "Guia dos roteadores quânticos", tags: ["Inteligência Artificial", "  Pesquisa "], origin: "n8n", note: "vi no grupo" }, k);
  expect(a.status()).toBe(201);
  const ja = (await body(a)).data;
  expect(ja).toMatchObject({ source: "api", source_ref: "n8n", duplicate: false, url: U("/guia?id=1&utm_source=zap") });
  linkIds.push(ja.id);
  ownA = ja.id;
  // mesma chave: não cria outro
  const b = await post(tokFull, "/links", { url: U("/guia?id=1&utm_source=zap") }, k);
  expect(b.status()).toBe(200);
  expect((await body(b)).data).toMatchObject({ id: ja.id, duplicate: true });
  // mesmo endereço sem rastreadores, outra chave: duplicado por URL normalizada
  const c = await post(tokFull, "/links", { url: U("/guia?id=1") }, { "idempotency-key": "outra" });
  expect(c.status()).toBe(200);
  expect((await body(c)).data.id).toBe(ja.id);
  // tags normalizadas
  const d = (await body(await get(tokFull, `/links/${ja.id}`))).data;
  expect(d.tags).toEqual(expect.arrayContaining(["inteligencia artificial", "pesquisa"]));
  expect(d.notes).toContain("vi no grupo");
  // entrada inválida
  for (const bad of [{}, { url: "javascript:alert(1)" }, { url: "ftp://x.test/a" }, { url: U("/x"), origin: "N8N Cliente!" }, { url: U("/x"), tags: "uma" }, { url: U("/x"), collection_id: "nao-uuid" }]) {
    const r = await post(tokFull, "/links", bad);
    expect(r.status(), JSON.stringify(bad)).toBe(400);
    expect((await body(r)).error.code).toBe("invalid_request");
  }
  // coleção de outro usuário não existe para quem pede
  const col = await (await sessB.post("/api/collections", { data: { name: "da Beatriz" } })).json();
  const colId = col.id ?? col.collection?.id;
  expect(colId).toBeTruthy();
  expect((await post(tokFull, "/links", { url: U("/em-colecao-alheia"), collection_id: colId })).status()).toBe(404);
});

test("5. captura universal: texto com vários endereços, duplicados e inválidos", async () => {
  const r = await post(tokFull, "/capture", { text: `olha ${U("/cap/um")} e também ${U("/cap/dois")} e de novo ${U("/cap/um")}`, origin: "obsidian", note: "da reunião" });
  expect(r.status()).toBe(201);
  const j = (await body(r)).data;
  expect(j).toMatchObject({ saved: 2, invalid: [] });
  expect(j.message).toMatch(/Salvo no LinkBase/);
  const again = await post(tokFull, "/capture", { text: U("/cap/um") });
  expect(again.status()).toBe(200);
  expect((await body(again)).data).toMatchObject({ saved: 0, duplicates: 1 });
  // contrato da captura central: texto sem endereço fica como registro incompleto, aguardando identificação
  const semUrl = await post(tokFull, "/capture", { text: "ferramenta de grafos que vi no podcast" });
  expect(semUrl.status()).toBe(201);
  expect((await body(semUrl)).data).toMatchObject({ saved: 1 });
  expect((await post(tokFull, "/capture", { text: "   " })).status()).toBe(400);
  expect((await post(tokFull, "/capture", {})).status()).toBe(400);
  expect((await post(tokFull, "/capture", { url: "http://127.0.0.1/admin" })).status()).toBe(201); // aceita o registro; a leitura da página é bloqueada pelo SSRF do servidor
  const bloqueado = (await body(await get(tokFull, "/links?limit=100"))).data.find((l: any) => l.url === "http://127.0.0.1/admin");
  expect(bloqueado).toBeTruthy();
});

test("6. listagem: paginação completa sem repetir, filtros e limites", async () => {
  for (let i = 0; i < 5; i++) expect((await post(tokFull, "/links", { url: U(`/pag/${i}`) })).status()).toBe(201);
  const all = await body(await get(tokFull, "/links?limit=100"));
  const total = all.page.total;
  expect(total).toBeGreaterThanOrEqual(10);
  const seen: string[] = [];
  let off: number | null = 0;
  let guard = 0;
  while (off !== null && guard++ < 50) {
    const p = await body(await get(tokFull, `/links?limit=3&offset=${off}&sort=oldest`));
    expect(p.data.length).toBeLessThanOrEqual(3);
    expect(p.page).toMatchObject({ limit: 3, offset: off, total });
    seen.push(...p.data.map((l: any) => l.id));
    off = p.page.next_offset;
  }
  expect(seen).toHaveLength(total);
  expect(new Set(seen).size).toBe(total);
  for (const q of ["limit=0", "limit=101", "limit=abc", "offset=-1", "sort=aleatorio", "collection=xyz"]) expect((await get(tokFull, `/links?${q}`)).status(), q).toBe(400);
  // campos internos nunca saem
  const sample = all.data[0];
  for (const k of ["content_text", "embedding", "details", "meta", "file_id", "user_id", "url_normalized", "client_id"]) expect(sample, k).not.toHaveProperty(k);
  // filtro por favorito e por status
  const fav = (await body(await patch(tokFull, `/links/${ownA}`, { favorite: true, personal_status: "quero_estudar" }))).data;
  expect(fav).toMatchObject({ favorite: true, personal_status: "quero_estudar" });
  const f = await body(await get(tokFull, "/links?favorite=true"));
  expect(f.data.map((l: any) => l.id)).toEqual([ownA]);
  expect((await body(await get(tokFull, "/links?status=quero_estudar"))).data.map((l: any) => l.id)).toEqual([ownA]);
  expect((await body(await get(tokFull, "/links?status=descartado"))).data).toEqual([]);
});

test("7. atualizar: só acrescenta; campos fora da lista, categoria inválida e versão antiga são recusados", async () => {
  const before = (await body(await get(tokFull, `/links/${ownA}`))).data;
  const r = await patch(tokFull, `/links/${ownA}`, { add_tags: ["Novo Tag"], categories: ["ia"], append_note: "segunda anotação" });
  expect(r.status()).toBe(200);
  const j = (await body(r)).data;
  expect(j.tags).toEqual(expect.arrayContaining([...before.tags, "novo tag"]));
  expect(j.categories).toEqual(["ia"]);
  expect(j.notes).toContain("vi no grupo");
  expect(j.notes).toContain("segunda anotação");
  expect(j.version).toBeGreaterThan(before.version);
  // o que não é permitido
  for (const bad of [{ url: U("/outro") }, { title: "novo" }, { summary: "x" }, { notes: "apagar" }, { is_private: true }, { deleted_at: null }]) {
    const x = await patch(tokFull, `/links/${ownA}`, bad);
    expect(x.status(), JSON.stringify(bad)).toBe(400);
    expect((await body(x)).error.code).toBe("invalid_fields");
  }
  expect((await patch(tokFull, `/links/${ownA}`, { categories: ["inexistente"] })).status()).toBe(400);
  expect((await patch(tokFull, `/links/${ownA}`, { personal_status: "xyz" })).status()).toBe(400);
  // versão desatualizada → 409, sem sobrescrever e sem vazar campos internos
  const conf = await patch(tokFull, `/links/${ownA}`, { add_tags: ["conflito"], base_version: 1 });
  expect(conf.status()).toBe(409);
  const cj = await body(conf);
  expect(cj.error).toMatchObject({ code: "version_conflict" });
  expect(cj.error.details.current.id).toBe(ownA);
  for (const k of ["details", "content_text", "meta"]) expect(cj.error.details.current).not.toHaveProperty(k);
  expect((await body(await get(tokFull, `/links/${ownA}`))).data.tags).not.toContain("conflito");
  expect((await patch(tokFull, `/links/${ownA}`, {})).status()).toBe(200); // vazio não muda nada
});

test("8. isolamento: a outra conta não vê, não altera e não exporta nada", async () => {
  const mine = (await body(await get(tokB, "/links?limit=100"))).data;
  expect(mine.every((l: any) => l.url.includes("da-beatriz") || l.url.includes("exemplo-connect.test/da-beatriz"))).toBe(true);
  expect(mine.map((l: any) => l.id)).not.toContain(ownA);
  for (const [m, p] of [["get", `/links/${ownA}`], ["get", `/links/${ownA}/export`]] as const) expect((await (m === "get" ? get : get)(tokB, p)).status(), p).toBe(m === "get" && p.endsWith("export") ? 403 : 404);
  expect((await patch(tokB, `/links/${ownA}`, { add_tags: ["invasao"] })).status()).toBe(404);
  const tokBExp = (await mint(sessB, "export B", ["library:export"])).token;
  expect((await get(tokBExp, `/links/${ownA}/export`)).status()).toBe(404);
  expect((await post(tokBExp, "/export", { format: "obsidian", ids: [ownA] })).status()).toBe(404);
  const zip = await post(tokBExp, "/export", { format: "obsidian" });
  expect(zip.status()).toBe(200);
  const dir = mkdtempSync(join(tmpdir(), "lbx-"));
  const f = join(dir, "b.zip");
  writeFileSync(f, await zip.body());
  const names = execFileSync("unzip", ["-Z1", f]).toString();
  expect(names).toContain("da-beatriz");
  expect(names).not.toMatch(/guia|roteadores/i);
  expect((await body(await get(tokB, "/tags"))).data.map((t: any) => t.tag)).not.toContain("pesquisa");
  expect((await body(await get(tokB, "/search?q=roteadores"))).data).toEqual([]);
  // título só da conta A não aparece nas categorias de B
  const cats = (await body(await get(tokB, "/categories"))).data;
  expect(cats.find((c: any) => c.slug === "ia").count).toBe(0);
});

test("9. busca, categorias e tags", async () => {
  await sessA.post("/api/jobs/run"); // processa a fila agora, para o índice de busca existir
  await expect.poll(async () => (await body(await get(tokFull, "/search?q=roteadores"))).data.length, { timeout: 30_000 }).toBeGreaterThan(0);
  const s = await body(await get(tokFull, "/search?q=roteadores&limit=5"));
  expect(s.data[0]).toMatchObject({ id: ownA });
  expect(s.data[0].reasons.length).toBeGreaterThan(0);
  expect(s.meta.semantic).toBe(false); // sem IA e sem custo, a menos que peçam
  expect((await get(tokFull, "/search")).status()).toBe(400);
  expect((await get(tokFull, "/search?q=roteadores&limit=51")).status()).toBe(400);
  const cats = (await body(await get(tokFull, "/categories"))).data;
  expect(cats.find((c: any) => c.slug === "ia").count).toBeGreaterThanOrEqual(1);
  expect(cats.length).toBeGreaterThan(10);
  const tags = (await body(await get(tokFull, "/tags"))).data;
  expect(tags.find((t: any) => t.tag === "pesquisa").count).toBe(1);
  expect((await get(tokFull, "/tags?limit=501")).status()).toBe(400);
});

test("10. importação: texto, Markdown, repetição sem duplicar, formato inválido", async () => {
  const r = await post(tokFull, "/import", { text: `${U("/imp/a")}\n${U("/imp/b")}\n`, format: "text", origin: "obsidian" });
  expect(r.status()).toBe(201);
  expect((await body(r)).data).toMatchObject({ saved: 2, duplicates: 0 });
  const again = await post(tokFull, "/import", { text: `${U("/imp/a")}\n${U("/imp/b")}\n`, format: "text" });
  expect((await body(again)).data).toMatchObject({ saved: 0, duplicates: 2 });
  const md = await post(tokFull, "/import", { text: `# Estudos\n- [Primeiro](${U("/md/1")}) — nota\n- [Segundo](${U("/md/2")})\n`, format: "markdown", origin: "obsidian" });
  expect(md.status()).toBe(201);
  expect((await body(md)).data.saved).toBe(2);
  expect((await post(tokFull, "/import", { text: "", format: "text" })).status()).toBe(400);
  expect((await post(tokFull, "/import", { text: "x", format: "docx" })).status()).toBe(400);
  expect((await post(tokWrite, "/import", { text: U("/imp/c"), format: "text" })).status()).toBe(201);
  expect((await post(tokExport, "/import", { text: U("/imp/d"), format: "text" })).status()).toBe(403);
  const ln = (await body(await get(tokFull, "/links?limit=100"))).data.find((l: any) => l.url === U("/imp/a"));
  expect(ln).toMatchObject({ source: "api", source_ref: "obsidian" });
});

test("11. exportação para o Obsidian: zip válido, frontmatter, nota única e URI; conteúdo hostil neutralizado", async () => {
  // categoria conhecida para a pasta; resumo hostil gravado pelo dono (sessão), como se viesse de uma página externa
  const hostile = "<script>alert(1)</script>\n![t](http://evil.test/p.png)\n```dataviewjs\ndv.view('x')\n```\n<% tp.system.prompt() %>\n[[Cofre]] [x](obsidian://advanced-uri?commandid=app:delete-file)";
  expect((await sessA.patch(`/api/items/${ownA}`, { data: { summary: hostile } })).ok()).toBeTruthy();

  const zip = await post(tokExport, "/export", { format: "obsidian" });
  expect(zip.status()).toBe(200);
  expect(zip.headers()["content-type"]).toBe("application/zip");
  expect(zip.headers()["content-disposition"]).toMatch(/linkbase-obsidian-\d{4}-\d{2}-\d{2}\.zip/);
  const dir = mkdtempSync(join(tmpdir(), "lbx-"));
  const f = join(dir, "a.zip");
  writeFileSync(f, await zip.body());
  expect(execFileSync("unzip", ["-t", f]).toString()).toMatch(/No errors detected/);
  const names = execFileSync("unzip", ["-Z1", f]).toString().trim().split("\n");
  expect(names.length).toBeGreaterThanOrEqual(10);
  expect(names.every((n) => n.startsWith("LinkBase/") && !n.includes(".."))).toBe(true);
  const mine = names.find((n) => n.includes("roteadores"))!;
  expect(mine).toContain("LinkBase/Inteligência artificial/");
  const text = execFileSync("unzip", ["-p", f, mine]).toString();
  expect(text).toMatch(/^---\ntitle: "Guia dos roteadores quânticos"\nsource: "https:\/\/exemplo-connect\.test\/guia\?id=1&utm_source=zap"\nlinkbase_id: "/);
  expect(text).toContain("category: \"Inteligência artificial\"");
  expect(text).toMatch(/tags:\n  - inteligencia-artificial/);
  for (const bad of ["<script", "![", "```", "<%", "obsidian://", "[["]) expect(text.split("\n---\n").slice(1).join(""), bad).not.toContain(bad);
  // subconjunto por ids
  const one = await post(tokExport, "/export", { format: "obsidian", ids: [ownA] });
  const f2 = join(dir, "um.zip");
  writeFileSync(f2, await one.body());
  expect(execFileSync("unzip", ["-Z1", f2]).toString().trim().split("\n")).toHaveLength(1);
  // nota única + URI
  const note = (await body(await get(tokExport, `/links/${ownA}/export?vault=Meu%20Cofre`))).data;
  expect(note.path).toMatch(/^LinkBase\/Inteligência artificial\/.+ - \d+\.md$/);
  expect(note.markdown).toBe(text);
  expect(note.obsidian_uri).toMatch(/^obsidian:\/\/new\?vault=Meu%20Cofre&file=/);
  // outros formatos
  const csv = await post(tokExport, "/export", { format: "csv" });
  expect(csv.headers()["content-type"]).toContain("text/csv");
  expect(await csv.text()).toContain("roteadores");
  expect((await post(tokExport, "/export", { format: "md" })).status()).toBe(200);
  const js = await body(await post(tokExport, "/export", { format: "json", ids: [ownA] }));
  expect(js.data).toHaveLength(1);
  expect(js.data[0]).not.toHaveProperty("content_text");
  expect((await post(tokExport, "/export", { format: "csv", ids: [ownA] })).status()).toBe(400);
  expect((await post(tokExport, "/export", { format: "docx" })).status()).toBe(400);
  expect((await post(tokExport, "/export", {})).status()).toBe(400);
});

test("12. catálogo de integrações mostra o estado real, sem prometer o que não existe", async () => {
  const list = (await body(await get(tokFull, "/integrations"))).data as any[];
  const by = Object.fromEntries(list.map((i) => [i.id, i]));
  expect(by["rest-api-v1"]).toMatchObject({ status: "experimental", enabled: true, state: "ativa" });
  expect(by["obsidian-export"]).toMatchObject({ status: "experimental", state: "ativa" });
  expect(by["extensao-navegador"]).toMatchObject({ status: "disponivel", state: "ativa" });
  for (const id of ["mcp-server", "webhooks", "email-captura", "rss", "n8n", "obsidian-nivel2"]) expect(by[id], id).toMatchObject({ enabled: false, state: "nao_implementada" });
  expect(by["atalho-iphone"].limitations.join(" ")).toMatch(/iPhone real/);
  const st = await body(await get(tokFull, "/integrations/rest-api-v1/status"));
  expect(st.data).toMatchObject({ id: "rest-api-v1", state: "ativa" });
  expect(st.data.active_tokens).toBeGreaterThanOrEqual(4);
  expect((await get(tokFull, "/integrations/inexistente/status")).status()).toBe(404);
  // o token da extensão (captura) também pode consultar o catálogo
  expect((await get(tokCaptura, "/integrations")).status()).toBe(200);
});

test("13. OpenAPI público e coerente com as rotas; nada destrutivo, sem webhooks nem MCP expostos", async () => {
  const r = await anon.get(`${V}/openapi.json`);
  expect(r.status()).toBe(200);
  const doc = await r.json();
  expect(doc.openapi).toBe("3.1.0");
  const paths = Object.keys(doc.paths);
  for (const p of ["/v1/links", "/v1/links/{id}", "/v1/links/{id}/export", "/v1/categories", "/v1/tags", "/v1/search", "/v1/capture", "/v1/import", "/v1/export", "/v1/integrations", "/v1/integrations/{id}/status"]) expect(paths, p).toContain(p);
  const ops = paths.flatMap((p) => Object.entries(doc.paths[p]).map(([m, o]: [string, any]) => ({ p, m, o })));
  expect(new Set(ops.map((x) => x.o.operationId)).size).toBe(ops.length);
  expect(ops.some((x) => x.m === "delete")).toBe(false);
  for (const x of ops.filter((x) => x.o.operationId !== "openapi")) expect(x.o.security, x.p).toEqual([{ bearer: [] }]);
  expect(doc.paths["/v1/export"].post["x-required-scope"]).toBe("library:export");
  expect(doc.paths["/v1/links"].post.parameters.some((p: any) => p.name === "Idempotency-Key")).toBe(true);
  // toda rota GET documentada sem parâmetro de caminho responde de fato
  for (const p of paths.filter((p) => !p.includes("{") && doc.paths[p].get && p !== "/v1/openapi.json" && p !== "/v1/search")) {
    const res = await get(tokFull, p.replace("/v1", ""));
    expect(res.status(), p).toBe(200);
  }
  // o que não existe de propósito
  expect((await anon.delete(`${V}/links/${ownA}`, { headers: bearer(tokFull) })).status()).toBe(404);
  expect((await anon.delete(`${V}/links`, { headers: bearer(tokFull) })).status()).toBe(404);
  for (const p of ["/webhooks", "/mcp", "/tokens", "/users", "/settings", "/admin"]) expect((await get(tokFull, p)).status(), p).toBe(404);
  // e o token continua incapaz de excluir pelas rotas do aplicativo
  const del = await anon.delete(`/api/items/${ownA}`, { headers: bearer(tokFull) });
  expect(del.status()).toBe(403);
  expect((await get(tokFull, `/links/${ownA}`)).status()).toBe(200);
});

test("14. sem regressão: captura legada e rotas do aplicativo seguem iguais", async () => {
  const me = await (await anon.get("/api/ext/me", { headers: bearer(tokCaptura) })).json();
  expect(me.scopes).toEqual(["captura"]);
  const lk = await anon.get("/api/capture/lookup", { headers: bearer(tokCaptura), params: { url: U("/guia?id=1") } });
  expect(lk.status()).toBe(200);
  expect((await lk.json()).saved).toBe(true);
  expect((await anon.post("/api/capture/share", { headers: bearer(tokCaptura), data: { url: U("/legado/ok") } })).status()).toBe(201);
  // token só de captura continua sem poder ler a biblioteca pelas rotas v1 nem gravar análise
  expect((await anon.post("/api/analysis/items", { headers: bearer(tokCaptura), data: { url: U("/x"), analysis: { title: "x" } } })).status()).toBe(403);
  // sessão do navegador usa a mesma API sem token
  const viaSessao = await sessA.get(`${V}/links?limit=1`);
  expect(viaSessao.status()).toBe(200);
  expect((await sessA.get("/api/items?limit=1")).status()).toBe(200);
  expect((await sessA.get("/api/health")).status()).toBe(200);
});

test("15. limite de exportação por hora e revogação: token revogado deixa de funcionar na hora", async () => {
  let code = 0;
  const lim = Number(process.env.LB_CONNECT_EXPORT_PER_HOUR) || 5;
  for (let i = 0; i < lim + 3 && code !== 429; i++) code = (await post(tokExport, "/export", { format: "csv" })).status();
  expect(code).toBe(429);
  const r = await post(tokExport, "/export", { format: "csv" });
  expect((await body(r)).error.code).toBe("rate_limited");
  // o limite é por conta: a outra conta não é afetada
  const tokBExp2 = (await mint(sessB, "export B2", ["library:export"])).token;
  expect((await post(tokBExp2, "/export", { format: "csv" })).status()).toBe(200);
  // revogação
  const tmp = await mint(sessA, "temporário", ["links:read"]);
  expect((await get(tmp.token, "/links?limit=1")).status()).toBe(200);
  expect((await sessA.delete(`/api/ext/tokens/${tmp.id}`)).ok()).toBeTruthy();
  const after = await get(tmp.token, "/links?limit=1");
  expect(after.status()).toBe(401);
  expect((await body(after)).error.code).toBe("unauthorized");
  // revogar tudo zera o estado conectado
  const toks = (await (await sessA.get("/api/ext/tokens")).json()).tokens as { id: string }[];
  for (const t of toks) await sessA.delete(`/api/ext/tokens/${t.id}`);
  const fresh = (await mint(sessA, "painel", ["links:read"])).token;
  expect((await body(await get(fresh, "/integrations/rest-api-v1/status"))).data.active_tokens).toBe(1);
  expect((await get(tokFull, "/links")).status()).toBe(401);
});
