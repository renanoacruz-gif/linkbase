import { test, expect, request as pwRequest, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";

// Captura por compartilhamento: Web Share Target do Android, atalho do iPhone e a tela /compartilhar.
// Requer banco novo, ALLOW_SIGNUP=false e LB_UNSAFE_ALLOW_PRIVATE_NETWORK=false (para checar o bloqueio de rede interna).
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const H = { origin: APP };
const DONO = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
const CONVIDADA = { name: "Convidada", email: "convidada@exemplo.com", password: "senha-forte-123" };
const U = (p: string) => `https://exemplo-compartilhado.test${p}`;

test.describe.configure({ mode: "serial" });

let ctx: BrowserContext, page: Page;
let dono: APIRequestContext, outra: APIRequestContext, anon: APIRequestContext;

const client = () => pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { ...H, "x-forwarded-for": `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });
const share = (c: APIRequestContext, data: Record<string, unknown>, headers: Record<string, string> = {}) => c.post("/api/capture/share", { data, headers });
const itens = async (c: APIRequestContext) => (await (await c.get("/api/items?limit=200")).json()).items as { id: string; seq: number; url: string | null; title: string | null; kind: string; notes: string | null; link_status: string }[];

test.beforeAll(async ({ browser }) => {
  ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, extraHTTPHeaders: H });
  const r = await ctx.request.post("/api/auth/register", { data: DONO, headers: H });
  expect(r.status(), await r.text()).toBe(201);
  page = await ctx.newPage();
  dono = ctx.request;
  anon = await client();
  // Segunda conta, por convite, para provar o isolamento entre bibliotecas.
  const inv = await (await dono.post("/api/admin/invites", { data: { email: CONVIDADA.email, days: 7 } })).json();
  outra = await client();
  expect((await outra.post("/api/auth/register", { data: { ...CONVIDADA, invite: inv.token } })).status()).toBe(201);
});
test.afterAll(async () => {
  await ctx?.close();
  await anon?.dispose();
  await outra?.dispose();
});

test("1. compartilhamento com endereço direto cria a referência", async () => {
  const r = await share(dono, { url: U("/post/alpha"), title: "Post alpha", source: "compartilhar" });
  expect(r.status(), await r.text()).toBe(201);
  const b = await r.json();
  expect(b).toMatchObject({ ok: true, saved: 1, duplicates: 0, invalid: [], item: { duplicate: false } });
  expect(b.message).toMatch(/^Salvo no LinkBase como #\d+\.$/);
  expect(b.app_url).toBe(`/ficha?id=${b.item.id}`);
  const i = (await itens(dono)).find((x) => x.url?.endsWith("/post/alpha"));
  expect(i?.title).toBe("Post alpha");
});

test("2. endereço dentro do texto (Instagram, WhatsApp, Threads) e anotação", async () => {
  // Esses apps mandam a URL no campo text, junto de texto solto; o título costuma vir separado.
  const r = await share(dono, { text: `olha isso aqui ó ${U("/reel/beta")} melhor coisa da semana`, note: "ver com a Thamyres" });
  expect(r.status()).toBe(201);
  expect((await r.json()).saved).toBe(1);
  const i = (await itens(dono)).find((x) => x.url?.endsWith("/reel/beta"));
  expect(i).toBeTruthy();
  expect(i!.notes).toContain("ver com a Thamyres");
  expect(i!.notes).toContain("melhor coisa da semana");
});

test("3. texto com vários endereços salva todos de uma vez", async () => {
  const r = await share(dono, { text: `lista:\n${U("/a/um")} primeiro\n${U("/a/dois")} segundo` });
  expect(r.status()).toBe(201);
  expect((await r.json()).saved).toBe(2);
  const lista = await itens(dono);
  expect(lista.filter((x) => x.url?.includes("/a/"))).toHaveLength(2);
});

test("4. texto sem endereço vira nota, não erro", async () => {
  const r = await share(dono, { text: "lembrar de revisar o orçamento antes de sexta" });
  expect(r.status()).toBe(201);
  const i = (await itens(dono)).find((x) => x.title?.startsWith("lembrar de revisar"));
  expect(i?.kind).toBe("note");
});

test("5. endereço repetido avisa a duplicata e não cria outro registro", async () => {
  const antes = (await itens(dono)).length;
  const r = await share(dono, { url: U("/post/alpha") });
  expect(r.status()).toBe(200);
  const b = await r.json();
  expect(b).toMatchObject({ saved: 0, duplicates: 1, item: { duplicate: true } });
  expect(b.message).toMatch(/^Já estava salvo como #\d+\.$/);
  expect((await itens(dono)).length).toBe(antes);
  // o mesmo endereço com rastreadores e www é reconhecido como o mesmo
  const r2 = await share(dono, { url: `https://www.exemplo-compartilhado.test/post/alpha?utm_source=instagram&igshid=42` });
  expect((await r2.json()).duplicates).toBe(1);
  expect((await itens(dono)).length).toBe(antes);
});

test("6. idempotência: a mesma chave reenviada não duplica", async () => {
  const chave = "atalho-" + Date.now();
  const a = await share(dono, { url: U("/post/idem") }, { "idempotency-key": chave });
  expect(a.status()).toBe(201);
  const antes = (await itens(dono)).length;
  const b = await share(dono, { url: U("/post/idem") }, { "idempotency-key": chave });
  expect((await b.json()).saved).toBe(0);
  expect((await itens(dono)).length).toBe(antes);
});

test("7. endereços inválidos e conteúdo vazio são recusados", async () => {
  for (const url of ["javascript:alert(1)", "ftp://exemplo.test/x", "data:text/html,<b>x</b>", "nao-e-url"]) {
    const r = await share(dono, { url });
    expect(r.status(), `aceitou ${url}`).toBe(400);
  }
  expect((await share(dono, {})).status()).toBe(400);
  expect((await share(dono, { text: "   " })).status()).toBe(400);
});

test("8. sem sessão a API recusa e a tela guarda o que foi compartilhado", async () => {
  expect((await share(anon, { url: U("/post/anon") })).status()).toBe(401);
  const livre = await ctx.browser()!.newContext();
  const p = await livre.newPage();
  await p.goto(`/compartilhar?url=${encodeURIComponent(U("/post/anon"))}&title=Algo`);
  // o payload sobrevive ao desvio para o login
  await expect(p).toHaveURL(/\/login\?next=%2Fcompartilhar/);
  expect(decodeURIComponent(new URL(p.url()).searchParams.get("next")!)).toContain("/post/anon");
  await livre.close();
});

test("9. isolamento: cada conta tem a sua biblioteca", async () => {
  const r = await share(outra, { url: U("/post/alpha"), title: "mesmo endereço, outra conta" });
  // mesmo endereço do dono: para a convidada é um registro novo, não uma duplicata
  expect(r.status()).toBe(201);
  const dela = await itens(outra);
  expect(dela).toHaveLength(1);
  expect(dela[0].title).toBe("mesmo endereço, outra conta");
  const dele = await itens(dono);
  expect(dele.some((x) => x.title === "mesmo endereço, outra conta")).toBe(false);
  expect((await outra.get(`/api/items/${dele[0].id}`)).status()).toBe(404);
});

test("10. token do atalho: salva, só no cabeçalho, e não passa do escopo", async () => {
  const t = await (await dono.post("/api/ext/tokens", { data: { name: "Atalho do iPhone", scopes: ["captura"] } })).json();
  expect(t.token).toMatch(/^lbx_/);
  const comToken = await client();
  const r = await comToken.post("/api/capture/share", { data: { url: U("/post/atalho"), source: "atalho" }, headers: { authorization: `Bearer ${t.token}` } });
  expect(r.status(), await r.text()).toBe(201);
  expect((await r.json()).message).toMatch(/Salvo no LinkBase/);
  // token na URL é recusado, para não vazar em histórico e log de proxy
  expect((await comToken.post(`/api/capture/share?token=${t.token}`, { data: { url: U("/post/x") } })).status()).toBe(400);
  // escopo: o token de captura não alcança configurações nem exclusão
  expect((await comToken.get("/api/settings", { headers: { authorization: `Bearer ${t.token}` } })).status()).toBe(403);
  expect((await comToken.post("/api/capture/share", { data: { url: U("/post/y") }, headers: { authorization: "Bearer lbx_invalido" } })).status()).toBe(401);
  // revogado deixa de valer na hora
  const lista = await (await dono.get("/api/ext/tokens")).json();
  const id = lista.tokens.find((x: { name: string }) => x.name === "Atalho do iPhone").id;
  await dono.delete(`/api/ext/tokens/${id}`);
  expect((await comToken.post("/api/capture/share", { data: { url: U("/post/z") }, headers: { authorization: `Bearer ${t.token}` } })).status()).toBe(401);
  await comToken.dispose();
});

test("11. endereço de rede interna é salvo, mas o servidor nunca o lê (SSRF)", async () => {
  const r = await share(dono, { url: "http://169.254.169.254/latest/meta-data/" });
  expect(r.status()).toBe(201);
  const id = (await r.json()).item.id;
  for (let i = 0; i < 25; i++) {
    await dono.post("/api/jobs/run", { headers: H });
    const s = await (await dono.get("/api/jobs/status")).json();
    if (s.queued + s.running === 0) break;
    await new Promise((res) => setTimeout(res, 400));
  }
  const i = (await itens(dono)).find((x) => x.id === id)!;
  expect(i.link_status).toBe("invalido");
});

test("12. tela de captura: alvo, origem, duplicata, anotação e confirmação", async () => {
  await page.goto(`/compartilhar?url=${encodeURIComponent("https://www.instagram.com/p/XYZ/")}&via=atalho`);
  await expect(page.getByRole("heading", { name: "Salvar no LinkBase" })).toBeVisible();
  await expect(page.getByText("https://www.instagram.com/p/XYZ/")).toBeVisible();
  await expect(page.getByText(/Instagram · compartilhado pelo atalho do iPhone/)).toBeVisible();
  await page.getByLabel("Anotação (opcional)").fill("referência de carrossel");
  await page.getByRole("button", { name: "Salvar referência" }).click();
  await expect(page.getByRole("heading", { name: /^Salvo como #\d+$/ })).toBeVisible();
  // de volta à mesma página: agora o aviso de duplicata aparece antes de salvar
  await page.goto(`/compartilhar?url=${encodeURIComponent("https://www.instagram.com/p/XYZ/")}`);
  await expect(page.getByText(/Já está na sua biblioteca como/)).toBeVisible();
  const i = (await itens(dono)).find((x) => x.url?.includes("instagram.com/p/XYZ"))!;
  expect(i.notes).toContain("referência de carrossel");
});

test("13. sem conexão a captura entra na fila e sobe sozinha depois", async () => {
  await ctx.setOffline(true);
  await page.goto(`/compartilhar?url=${encodeURIComponent(U("/post/offline"))}`).catch(() => {});
  await page.getByRole("button", { name: "Salvar referência" }).click();
  await expect(page.getByRole("heading", { name: "Guardado no dispositivo" })).toBeVisible();
  await ctx.setOffline(false);
  await page.goto("/entrada");
  await expect.poll(async () => (await itens(dono)).some((x) => x.url?.endsWith("/post/offline")), { timeout: 30000 }).toBe(true);
});

test("14. limite de requisições protege a conta", async () => {
  let bloqueou = false;
  for (let i = 0; i < 70 && !bloqueou; i++) {
    const r = await share(dono, { url: U(`/flood/${i}`) });
    if (r.status() === 429) bloqueou = true;
  }
  expect(bloqueou).toBe(true);
});
