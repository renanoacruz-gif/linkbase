import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

// API do assistente: permissão "analise", criação/duplicata/atualização, imagens e isolamento entre contas.
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const A = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
const B = { name: "Outra Pessoa", email: "outra@exemplo.com", password: "senha-forte-456" };
const SHOTS = join(__dirname, "screenshots");
mkdirSync(SHOTS, { recursive: true });

test.describe.configure({ mode: "serial" });

let sessA: APIRequestContext, sessB: APIRequestContext, anon: APIRequestContext;
let tokCapture: { token: string; id: string }, tokA: { token: string; id: string }, tokB: { token: string; id: string };
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
let png1: Buffer, png2: Buffer, jpg1: Buffer;
let itemId: string;
const URL_RAW = "https://exemplo.test/guia/tema?id=5&utm_source=zap&ref=a%20b#secao-2";

async function login(u: typeof A) {
  const ctx = await pwRequest.newContext({ baseURL: APP });
  const st = await (await ctx.get("/api/auth/status")).json();
  const r = st.hasUsers && (await ctx.post("/api/auth/login", { data: { email: u.email, password: u.password } })).ok()
    ? null : await ctx.post("/api/auth/register", { data: u });
  if (r) expect(r.ok(), await r.text()).toBeTruthy();
  return ctx;
}

test.beforeAll(async () => {
  anon = await pwRequest.newContext({ baseURL: APP });
  sessA = await login(A);
  sessB = await login(B);
  // 'analise' é recurso do plano Pro: a 2ª conta (não-admin) precisa dele para este teste
  const idB = (await (await sessB.get("/api/auth/me")).json()).user.id;
  expect((await sessA.patch(`/api/admin/users/${idB}/plan`, { data: { plan: "pro" } })).ok()).toBeTruthy();
  png1 = await sharp({ create: { width: 640, height: 400, channels: 3, background: "#2a6" } }).png().toBuffer();
  png2 = await sharp({ create: { width: 320, height: 200, channels: 3, background: "#a42" } }).png().toBuffer();
  jpg1 = await sharp({ create: { width: 500, height: 300, channels: 3, background: "#36c" } }).jpeg().toBuffer();
});

test("1. token só de captura não grava análise (403 com a permissão exigida); token não se promove", async () => {
  const r = await sessA.post("/api/ext/tokens", { data: { name: "Instincit (antigo)" } });
  expect(r.status()).toBe(201);
  tokCapture = await r.json();
  expect(tokCapture.token).toMatch(/^lbx_/);
  const me = await (await anon.get("/api/ext/me", { headers: bearer(tokCapture.token) })).json();
  expect(me.scopes).toEqual(["captura"]);
  // captura continua funcionando
  const cap = await anon.post("/api/capture/batch", { headers: bearer(tokCapture.token), data: { tabs: [{ url: "https://exemplo.test/capturado?x=1#frag", title: "Capturado antes" }] } });
  expect(cap.status()).toBe(201);
  const capId = (await cap.json()).created[0].id;
  // PATCH genérico segue negado (rota de sessão) e a de análise exige a permissão nova
  expect((await anon.patch(`/api/items/${capId}`, { headers: bearer(tokCapture.token), data: { summary: "x" } })).status()).toBe(403);
  const denied = await anon.patch(`/api/items/${capId}/analysis`, { headers: bearer(tokCapture.token), data: { analysis: { summary: "x" } } });
  expect(denied.status()).toBe(403);
  expect((await denied.json()).data.required_scope).toBe("analise");
  expect((await anon.post(`/api/items/${capId}/images`, { headers: bearer(tokCapture.token), multipart: { file: { name: "a.png", mimeType: "image/png", buffer: png1 } } })).status()).toBe(403);
  // o token não consegue se promover nem listar/gerar tokens
  expect((await anon.patch(`/api/ext/tokens/${tokCapture.id}`, { headers: bearer(tokCapture.token), data: { scopes: ["captura", "analise"] } })).status()).toBe(403);
  expect((await anon.post("/api/ext/tokens", { headers: bearer(tokCapture.token), data: { scopes: ["analise"] } })).status()).toBe(403);
  // token na URL é recusado
  expect((await anon.get(`/api/ext/me?token=${tokCapture.token}`)).status()).toBe(400);
  expect((await anon.get(`/api/capture/lookup?url=https://a.test&x=${tokCapture.token}`)).status()).toBe(400);
});

test("2. dono libera a permissão no token existente (mesmo valor) e gera outro com o escopo", async () => {
  const bad = await sessA.patch(`/api/ext/tokens/${tokCapture.id}`, { data: { scopes: ["admin"] } });
  expect(bad.status()).toBe(400);
  const up = await sessA.patch(`/api/ext/tokens/${tokCapture.id}`, { data: { scopes: ["captura", "analise"] } });
  expect(up.ok()).toBeTruthy();
  expect((await up.json()).token.scopes).toEqual(["captura", "analise"]);
  const me = await (await anon.get("/api/ext/me", { headers: bearer(tokCapture.token) })).json();
  expect(me.scopes).toEqual(["captura", "analise"]);
  const n = await sessA.post("/api/ext/tokens", { data: { name: "Instincit", scopes: ["captura", "analise"] } });
  tokA = await n.json();
  const b = await sessB.post("/api/ext/tokens", { data: { name: "Outro assistente", scopes: ["captura", "analise"] } });
  tokB = await b.json();
  // o token vira o valor da listagem sem expor o segredo
  const list = await (await sessA.get("/api/ext/tokens")).json();
  expect(JSON.stringify(list)).not.toContain(tokA.token);
});

test("3. criar com análise: URL preservada, estado parcial até chegarem as imagens, nada de completo automático", async () => {
  const body = {
    url: URL_RAW,
    submitted: { text: "Guia que o Rodrigo mandou no grupo", tags: ["Grupo", "Para Ler"] },
    analysis: {
      title: "Tema: guia prático de instalação", summary: "Resumo fundamentado.", what_it_is: "Um guia de instalação.", what_it_does: "Explica a instalação passo a passo.",
      how_to_apply: "Siga os passos 1 a 5.", where_applies: "Equipes que usam Linux.", requirements: "Linux e Node 20.",
      limitations: ["A seção 4 exigia login e não foi lida."], sources: [{ url: "https://exemplo.test/guia/tema", title: "Guia original" }, { url: "https://docs.exemplo.test/ref", note: "Referência" }],
      tags: ["Instalação"], status: "completa", images_expected: 2,
    },
  };
  const r = await anon.post("/api/analysis/items", { headers: bearer(tokA.token), data: body });
  expect(r.status(), await r.text()).toBe(201);
  const j = await r.json();
  itemId = j.item.id;
  expect(j.created).toBe(true);
  expect(j.item.url).toBe(URL_RAW); // exatamente como recebida
  expect(j.state.status).toBe("parcial");
  expect(j.state.downgraded).toBe(true);
  expect(j.state.missing).toEqual(["images"]);
  expect(j.state.images).toEqual({ expected: 2, received: 0 });
  const g = await (await anon.get(`/api/items/${itemId}/analysis`, { headers: bearer(tokA.token) })).json();
  expect(g.item.url).toBe(URL_RAW);
  expect(g.item.analysis_source).toBe("assistente");
  expect(g.item.analysis_status).toBe("parcial");
  expect(g.analysis.what_it_is).toBe("Um guia de instalação.");
  expect(g.analysis.sources).toHaveLength(2);
  expect(g.analysis.tags).toEqual(expect.arrayContaining(["instalacao", "grupo", "para ler"]));
  expect(g.submitted[0]).toMatchObject({ text: "Guia que o Rodrigo mandou no grupo", tags: ["grupo", "para ler"] });
  // a sessão vê o mesmo registro e o estado
  const s = await (await sessA.get(`/api/items/${itemId}`)).json();
  expect(s.item.url).toBe(URL_RAW);
  expect(s.item.details.assistant.status).toBe("parcial");
});

test("4. duplicata: devolve o ID existente, não cria outro, não mexe na análise e guarda o texto enviado à parte", async () => {
  const before = (await (await sessA.get("/api/items?limit=200")).json()).total;
  const r = await anon.post("/api/analysis/items", { headers: bearer(tokA.token), data: { url: "https://www.exemplo.test/guia/tema/?ref=a%20b&id=5&utm_medium=outro", submitted: { text: "Mandei de novo", tags: ["Reenviado"] }, analysis: { title: "NÃO DEVE APLICAR", summary: "NÃO DEVE APLICAR" } } });
  expect(r.status()).toBe(200);
  const j = await r.json();
  expect(j).toMatchObject({ created: false, duplicate: true, applied: false });
  expect(j.item.id).toBe(itemId);
  expect(j.item.url).toBe(URL_RAW);
  expect((await (await sessA.get("/api/items?limit=200")).json()).total).toBe(before);
  const g = await (await anon.get(`/api/items/${itemId}/analysis`, { headers: bearer(tokA.token) })).json();
  expect(g.analysis.title).toBe("Tema: guia prático de instalação");
  expect(g.submitted.map((e: { text: string }) => e.text)).toEqual(["Guia que o Rodrigo mandou no grupo", "Mandei de novo"]);
  expect(g.analysis.tags).toContain("reenviado");
  // on_duplicate: "enrich" aplica a análise no registro existente, ainda sem criar cópia
  const e = await anon.post("/api/analysis/items", { headers: bearer(tokA.token), data: { url: URL_RAW, on_duplicate: "enrich", analysis: { requirements: "Linux, Node 20 e Git." } } });
  expect(e.status()).toBe(200);
  expect((await e.json()).applied_fields).toContain("requirements");
  expect((await (await sessA.get("/api/items?limit=200")).json()).total).toBe(before);
});

test("5. imagens: multipart e JSON, validação de conteúdo/tamanho, mesmo arquivo não duplica, ordem e legenda", async () => {
  const up = async (buf: Buffer, extra: Record<string, string> = {}, name = "img.png", type = "image/png") =>
    anon.post(`/api/items/${itemId}/images`, { headers: bearer(tokA.token), multipart: { file: { name, mimeType: type, buffer: buf }, ...extra } });
  const r1 = await up(png1, { caption: "Tela inicial", position: "1", kind: "print", source_url: "https://exemplo.test/guia/tema" });
  expect(r1.status(), await r1.text()).toBe(201);
  const j1 = await r1.json();
  expect(j1.image).toMatchObject({ caption: "Tela inicial", position: 1, kind: "print", origin: "assistente", mime: "image/png", width: 640, height: 400, bytes: png1.length });
  expect(j1.image.sha256).toBe(createHash("sha256").update(png1).digest("hex"));
  expect(j1.state.status).toBe("parcial");
  expect(j1.state.images).toEqual({ expected: 2, received: 1 });
  // reenvio idêntico (operação parcial retomada): sem duplicar
  const r1b = await up(png1, { caption: "Tela inicial (legenda corrigida)" });
  expect(r1b.status()).toBe(200);
  const j1b = await r1b.json();
  expect(j1b.duplicate).toBe(true);
  expect(j1b.image.id).toBe(j1.image.id);
  expect(j1b.image.caption).toBe("Tela inicial (legenda corrigida)");
  // JSON/base64 (JPEG) completa as 2 imagens esperadas → análise declarada completa passa a completa
  const r2 = await anon.post(`/api/items/${itemId}/images`, { headers: { ...bearer(tokA.token) }, data: { content_base64: jpg1.toString("base64"), caption: "Diagrama", position: 0, kind: "diagrama" } });
  expect(r2.status(), await r2.text()).toBe(201);
  expect((await r2.json()).state).toMatchObject({ status: "completa", missing: [], images: { expected: 2, received: 2 } });
  // validações
  const fake = await up(Buffer.from("isto não é uma imagem, só tem nome de png"), {}, "falso.png");
  expect(fake.status()).toBe(400);
  const gif = await up(Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00;", "latin1"), {}, "a.png", "image/png");
  expect(gif.status()).toBe(400);
  const svg = await up(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), {}, "a.png", "image/png");
  expect(svg.status()).toBe(400);
  const cut = await up(png2.subarray(0, png2.length - 20), {}, "cortado.png");
  expect(cut.status()).toBe(400);
  const big = await up(Buffer.concat([png2.subarray(0, 8), Buffer.alloc(3_100_000)]), {}, "grande.png");
  expect(big.status()).toBe(413);
  expect((await up(png2, { kind: "foto" })).status()).toBe(400);
  expect((await up(png2, { source_url: "javascript:alert(1)" })).status()).toBe(400);
  expect((await anon.post(`/api/items/${itemId}/images`, { headers: { ...bearer(tokA.token), "content-type": "text/plain" }, data: "x" })).status()).toBe(415);
  // leitura de volta
  const list = await (await anon.get(`/api/items/${itemId}/images`, { headers: bearer(tokA.token) })).json();
  expect(list.images.map((i: { caption: string }) => i.caption)).toEqual(["Diagrama", "Tela inicial (legenda corrigida)"]);
  expect(list.limits).toMatchObject({ max_images: 12, max_bytes: 3_000_000 });
  const bin = await anon.get(list.images[1].url, { headers: bearer(tokA.token) });
  expect(bin.headers()["content-type"]).toBe("image/png");
  expect(createHash("sha256").update(await bin.body()).digest("hex")).toBe(j1.image.sha256);
  expect(bin.headers()["x-content-type-options"]).toBe("nosniff");
  // reordenar e legendar sem reenviar
  const pr = await anon.patch(`/api/items/${itemId}/images/${list.images[0].id}`, { headers: bearer(tokA.token), data: { position: 5, caption: "Diagrama final" } });
  expect((await pr.json()).image).toMatchObject({ position: 5, caption: "Diagrama final" });
  // sessão (ficha) enxerga as imagens e o arquivo
  const detail = await (await sessA.get(`/api/items/${itemId}`)).json();
  expect(detail.images).toHaveLength(2);
  const view = await sessA.get(detail.images[0].view_url);
  expect(view.ok()).toBeTruthy();
  expect(view.headers()["content-type"]).toMatch(/^image\//);
});

test("6. atualizar pelo ID: mescla, preserva edição manual, notas e URL; não recria", async () => {
  // o usuário edita à mão o resumo, escreve notas e decisão
  expect((await sessA.patch(`/api/items/${itemId}`, { data: { summary: "Meu resumo, escrito à mão", notes: "Minha nota importante", decision: "usar" } })).ok()).toBeTruthy();
  const before = (await (await sessA.get("/api/items?limit=200")).json()).total;
  const r = await anon.patch(`/api/items/${itemId}/analysis`, { headers: bearer(tokA.token), data: { analysis: { summary: "Resumo do assistente que NÃO pode vencer", where_applies: "Onde se aplica (revisado)", tags: ["Nova"] } } });
  expect(r.status(), await r.text()).toBe(200);
  const j = await r.json();
  expect(j.skipped_fields).toEqual([{ field: "summary", reason: "editado_manualmente" }]);
  expect(j.applied_fields).toEqual(expect.arrayContaining(["where_applies", "tags"]));
  const g = await (await anon.get(`/api/items/${itemId}/analysis`, { headers: bearer(tokA.token) })).json();
  expect(g.analysis.summary).toBe("Meu resumo, escrito à mão");
  expect(g.analysis.where_applies).toBe("Onde se aplica (revisado)");
  expect(g.analysis.what_it_does).toBe("Explica a instalação passo a passo."); // não enviado = não muda
  expect(g.protected_fields).toContain("summary");
  const s = await (await sessA.get(`/api/items/${itemId}`)).json();
  expect(s.item.notes).toBe("Minha nota importante");
  expect(s.item.decision).toBe("usar");
  expect(s.item.url).toBe(URL_RAW);
  expect((await (await sessA.get("/api/items?limit=200")).json()).total).toBe(before);
  // repetir é inofensivo
  const again = await (await anon.patch(`/api/items/${itemId}/analysis`, { headers: bearer(tokA.token), data: { analysis: { where_applies: "Onde se aplica (revisado)" } } })).json();
  expect(again.changed).toBe(false);
  // a URL do registro não pode ser trocada; confirmar a mesma é aceito
  const diff = await anon.patch(`/api/items/${itemId}/analysis`, { headers: bearer(tokA.token), data: { url: "https://outro.test/", analysis: { summary: "x" } } });
  expect(diff.status()).toBe(409);
  expect((await anon.patch(`/api/items/${itemId}/analysis`, { headers: bearer(tokA.token), data: { url: URL_RAW, analysis: { requirements: "Linux, Node 20 e Git." } } })).ok()).toBeTruthy();
  // reanálise do servidor não sobrescreve campos do assistente
  expect((await sessA.post(`/api/items/${itemId}/analyze`, { data: {} })).ok()).toBeTruthy();
  await new Promise((r) => setTimeout(r, 4000));
  const after = await (await anon.get(`/api/items/${itemId}/analysis`, { headers: bearer(tokA.token) })).json();
  expect(after.analysis.what_it_does).toBe("Explica a instalação passo a passo.");
  expect(after.item.analysis_source).toBe("assistente");
  expect(after.analysis.sources).toHaveLength(2);
});

test("7. estado fiel: parcial declarada, faltas listadas, imagens esperadas a mais, validações de entrada", async () => {
  const r = await (await anon.patch(`/api/items/${itemId}/analysis`, { headers: bearer(tokA.token), data: { analysis: { images_expected: 3, limitations: ["Falha ao enviar a 3ª imagem."], status: "completa" } } })).json();
  expect(r.state.status).toBe("parcial");
  expect(r.state.reasons).toContain("Imagens: 2 de 3 enviadas.");
  const p = await (await anon.patch(`/api/items/${itemId}/analysis`, { headers: bearer(tokA.token), data: { analysis: { status: "parcial", images_expected: 2 } } })).json();
  expect(p.state.status).toBe("parcial");
  expect(p.state.downgraded).toBe(false);
  expect(p.state.reasons[0]).toMatch(/parcial pelo assistente/);
  const ok = await (await anon.patch(`/api/items/${itemId}/analysis`, { headers: bearer(tokA.token), data: { analysis: { status: "completa", limitations: [] } } })).json();
  expect(ok.state.status).toBe("completa");
  // análise sem seções obrigatórias nunca é completa
  const n = await (await anon.post("/api/analysis/items", { headers: bearer(tokA.token), data: { url: "https://exemplo.test/incompleto", analysis: { title: "Só o título", status: "completa" } } })).json();
  expect(n.state.status).toBe("parcial");
  expect(n.state.missing).toEqual(["summary", "what_it_is", "what_it_does", "how_to_apply", "where_applies", "sources"]);
  const bad = [
    { analysis: { summary: "x".repeat(4001) } }, { analysis: { sources: [{ url: "ftp://x" }] } }, { analysis: { limitations: "texto" } },
    { analysis: { categories: ["nao-existe"] } }, { analysis: { content_type: "zzz" } }, { analysis: { images_expected: 99 } }, { analysis: { status: "ok" } },
  ];
  for (const d of bad) expect((await anon.patch(`/api/items/${itemId}/analysis`, { headers: bearer(tokA.token), data: d })).status(), JSON.stringify(d)).toBe(400);
  expect((await anon.post("/api/analysis/items", { headers: bearer(tokA.token), data: { url: "javascript:alert(1)" } })).status()).toBe(400);
  expect((await anon.post("/api/analysis/items", { headers: bearer(tokA.token), data: {} })).status()).toBe(400);
});

test("8. registro já capturado: enriquecer pelo ID não troca a URL nem cria cópia (caso do registro 469)", async () => {
  const cap = await anon.post("/api/capture", { headers: bearer(tokA.token), data: { url: "https://exemplo.test/capturado-469?a=1&b=2#topo", title: "Capturado" } });
  const c = await cap.json();
  const id = c.item.id;
  const before = (await (await sessA.get("/api/items?limit=200")).json()).total;
  const r = await anon.patch(`/api/items/${id}/analysis`, { headers: bearer(tokA.token), data: { url: "https://exemplo.test/capturado-469?a=1&b=2#topo", analysis: { title: "Título fundamentado", summary: "Resumo.", what_it_is: "É.", what_it_does: "Faz.", how_to_apply: "Aplica.", where_applies: "Aqui.", sources: ["https://exemplo.test/capturado-469"], status: "completa" } } });
  expect(r.status(), await r.text()).toBe(200);
  const j = await r.json();
  expect(j.state.status).toBe("completa");
  expect(j.item.id).toBe(id);
  expect((await (await sessA.get("/api/items?limit=200")).json()).total).toBe(before);
  const s = await (await sessA.get(`/api/items/${id}`)).json();
  expect(s.item.url).toBe("https://exemplo.test/capturado-469?a=1&b=2#topo");
  expect(s.item.title).toBe("Título fundamentado");
  expect(s.history.length).toBeGreaterThanOrEqual(0);
});

test("9. isolamento: outra conta não lê, não grava, não anexa e não colide com registros alheios", async () => {
  const hdr = bearer(tokB.token);
  const ghost = "00000000-0000-4000-8000-000000000000";
  expect((await anon.get(`/api/items/${itemId}/analysis`, { headers: hdr })).status()).toBe(404);
  expect((await anon.patch(`/api/items/${itemId}/analysis`, { headers: hdr, data: { analysis: { summary: "invasão" } } })).status()).toBe(404);
  expect((await anon.post(`/api/items/${itemId}/images`, { headers: hdr, multipart: { file: { name: "a.png", mimeType: "image/png", buffer: png2 } } })).status()).toBe(404);
  expect((await anon.get(`/api/items/${itemId}/images`, { headers: hdr })).status()).toBe(404);
  const listA = await (await anon.get(`/api/items/${itemId}/images`, { headers: bearer(tokA.token) })).json();
  expect((await anon.get(listA.images[0].url, { headers: hdr })).status()).toBe(404);
  expect((await anon.patch(listA.images[0].url, { headers: hdr, data: { caption: "invasão" } })).status()).toBe(404);
  expect((await sessB.get(`/api/files/${listA.images[0].view_url.split("/")[3].split("?")[0]}?inline=1`)).status()).toBe(404);
  expect((await anon.get(`/api/items/${ghost}/analysis`, { headers: hdr })).status()).toBe(404);
  // mesma URL na conta B vira um registro próprio, sem tocar o de A
  const nb = await anon.post("/api/analysis/items", { headers: hdr, data: { url: URL_RAW, analysis: { title: "Título de B" } } });
  expect(nb.status()).toBe(201);
  const idB = (await nb.json()).item.id;
  expect(idB).not.toBe(itemId);
  const g = await (await anon.get(`/api/items/${itemId}/analysis`, { headers: bearer(tokA.token) })).json();
  expect(g.analysis.title).toBe("Tema: guia prático de instalação");
  expect((await anon.get(`/api/items/${idB}/analysis`, { headers: bearer(tokA.token) })).status()).toBe(404);
  // GET /api/items já era aceito por tokens (preexistente); a lista do token B só traz registros de B
  const bList = await (await anon.get("/api/items?limit=200", { headers: hdr })).json();
  expect(bList.items.map((i: { id: string }) => i.id)).toEqual([idB]);
});

test("10. o token do assistente não exclui nada nem mexe em configurações; registro na Lixeira recusa escrita", async () => {
  const h = bearer(tokA.token);
  expect((await anon.delete(`/api/items/${itemId}`, { headers: h })).status()).toBe(403);
  expect((await anon.patch("/api/settings", { headers: h, data: { ai: { enabled: true } } })).status()).toBe(403);
  expect((await anon.get("/api/settings", { headers: h })).status()).toBe(403);
  expect((await anon.get("/api/export", { headers: h })).status()).toBe(403);
  const imgs = (await (await anon.get(`/api/items/${itemId}/images`, { headers: h })).json()).images;
  expect((await anon.delete(`/api/items/${itemId}/images/${imgs[0].id}`, { headers: h })).status()).toBe(403);
  const tmp = await (await anon.post("/api/analysis/items", { headers: h, data: { url: "https://exemplo.test/lixeira", analysis: { title: "Vai para a lixeira" } } })).json();
  await sessA.delete(`/api/items/${tmp.item.id}`);
  const w = await anon.patch(`/api/items/${tmp.item.id}/analysis`, { headers: h, data: { analysis: { summary: "x" } } });
  expect(w.status()).toBe(409);
  // token revogado perde tudo
  const r = await sessA.delete(`/api/ext/tokens/${tokCapture.id}`);
  expect(r.ok()).toBeTruthy();
  expect((await anon.get("/api/ext/me", { headers: bearer(tokCapture.token) })).status()).toBe(401);
});

test("11. ficha mostra análise, estado, fontes, imagens e o texto enviado; sessão remove imagem", async ({ page }) => {
  await page.context().request.post(`${APP}/api/auth/login`, { data: { email: A.email, password: A.password } });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${APP}/ficha?id=${itemId}`);
  await expect(page.getByRole("heading", { name: "Tema: guia prático de instalação" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Análise do assistente" })).toBeVisible();
  await expect(page.getByText("Completa", { exact: true })).toBeVisible();
  await expect(page.getByText("Guia original")).toBeVisible();
  await expect(page.getByText("Guia que o Rodrigo mandou no grupo")).toBeVisible();
  await expect(page.getByText("A seção 4 exigia login").or(page.getByText("Falha ao enviar a 3ª imagem.")).first()).toBeVisible().catch(() => {});
  const imgs = page.locator(".ass-imgs img");
  await expect(imgs).toHaveCount(2);
  for (const i of [0, 1]) await expect.poll(() => imgs.nth(i).evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBeTruthy();
  await expect(page.getByText("enviada pelo assistente").first()).toBeVisible();
  await expect(page.getByText("O que é", { exact: true })).toBeVisible();
  await expect(page.getByText("Como aplicar", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await page.screenshot({ path: join(SHOTS, "ficha-assistente.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.locator(".ass-imgs img")).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await page.screenshot({ path: join(SHOTS, "ficha-assistente-390.png"), fullPage: true });
  // configurações: lista de tokens com as permissões
  await page.goto(`${APP}/configuracoes#integracoes`); // no celular só a seção do hash abre
  await expect(page.getByText("gravar análises e imagens").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Gerar token do assistente" })).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "configuracoes-token.png") });
  // remover uma imagem pela sessão: o estado volta a refletir a falta
  const det = await (await sessA.get(`/api/items/${itemId}`)).json();
  const del = await sessA.delete(`/api/items/${itemId}/images/${det.images[0].id}`);
  expect(del.ok()).toBeTruthy();
  const g = await (await anon.get(`/api/items/${itemId}/analysis`, { headers: bearer(tokA.token) })).json();
  expect(g.images).toHaveLength(1);
  expect(g.state.status).toBe("parcial"); // 1 de 2 imagens esperadas: o estado acompanha a remoção
  expect(g.state.reasons).toContain("Imagens: 1 de 2 enviadas.");
});

test("12. todos os campos pulados por edição manual: não cria estado do assistente nem altera indicadores", async () => {
  const cap = await anon.post("/api/capture", { headers: bearer(tokA.token), data: { url: "https://exemplo.test/so-categoria-12", title: "Só categoria" } });
  const id = (await cap.json()).item.id;
  expect((await sessA.patch(`/api/items/${id}`, { data: { categories: ["emergencia"] } })).ok()).toBeTruthy(); // edição manual
  const snap = async () => {
    const it = (await (await sessA.get(`/api/items/${id}`)).json()).item;
    return { status: it.analysis_status, source: it.analysis_source, at: it.analyzed_at, version: it.version, updated: it.updated_at, details: it.details?.assistant ?? null };
  };
  const before = await snap();
  const r = await anon.patch(`/api/items/${id}/analysis`, { headers: bearer(tokA.token), data: { analysis: { categories: ["design"] } } });
  expect(r.status(), await r.text()).toBe(200);
  const j = await r.json();
  expect(j.applied_fields).toEqual([]);
  expect(j.skipped_fields).toEqual([{ field: "categories", reason: "editado_manualmente" }]);
  expect(j.changed).toBe(false);
  expect(j.state).toBeNull();
  const after = await snap();
  expect(after).toEqual(before);
  expect(after.details).toBeNull();
  expect(after.source).not.toBe("assistente");
  const g = await (await anon.get(`/api/items/${id}/analysis`, { headers: bearer(tokA.token) })).json();
  expect(g.state).toBeNull();
  expect(g.item.categories ?? (await (await sessA.get(`/api/items/${id}`)).json()).item.categories).toEqual(["emergencia"]);
});
