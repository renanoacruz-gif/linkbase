import { test, expect, chromium, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXT_ID } from "../src/lib/extension";

// Extensão do navegador contra o servidor real: conexão, captura com login, privacidade, fila offline e desfazer.
const APP = "http://127.0.0.1:3000";
const FX = "http://127.0.0.1:4010";
// Domínio próprio para a área de membros: o servidor só conhece a versão com login.
const MX = "http://localhost:4010";
const USER = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
const SHOTS = join(__dirname, "screenshots");
const EXT_DIR = join(__dirname, "..", "scratch", "extension-test");
mkdirSync(SHOTS, { recursive: true });

test.describe.configure({ mode: "serial" });
let ctx: BrowserContext;
let app: Page;
let sw: Worker;

const headers = { origin: APP };
async function openPopup(tabUrl: string) {
  const id = await sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url?.startsWith(u))?.id, tabUrl);
  expect(id).toBeTruthy();
  const [popup] = await Promise.all([
    ctx.waitForEvent("page", (p) => p.url().includes("popup.html")),
    sw.evaluate((tabId) => chrome.windows.create({ url: chrome.runtime.getURL(`popup.html?tab=${tabId}`), type: "popup", width: 400, height: 760 }), id),
  ]);
  await popup.waitForLoadState();
  return popup;
}

test.beforeAll(async () => {
  execFileSync("node", ["scripts/build-extension.mjs", "--test", APP, "--out", EXT_DIR], { cwd: join(__dirname, "..") });
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "lb-ext-")), {
    executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome",
    headless: true,
    locale: "pt-BR",
    viewport: { width: 1280, height: 800 },
    args: ["--no-sandbox", `--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`],
  });
  sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  app = ctx.pages()[0] || (await ctx.newPage());
  const st = await (await app.request.get(`${APP}/api/auth/status`)).json();
  const r = st.hasUsers
    ? await app.request.post(`${APP}/api/auth/login`, { data: { email: USER.email, password: USER.password }, headers })
    : await app.request.post(`${APP}/api/auth/register`, { data: USER, headers });
  expect(r.ok()).toBeTruthy();
});
test.afterAll(async () => ctx?.close());

test("chave fixa gera o ID esperado e a página /extensao conecta a extensão", async () => {
  expect(new URL(sw.url()).host).toBe(EXT_ID);
  await app.goto(`${APP}/extensao`);
  await expect(app.getByText(/Extensão instalada \(versão 1\.1\.2\), ainda não conectada/)).toBeVisible();
  await expect(app.getByText(/Há uma versão nova/)).toHaveCount(0); // versão do app = versão do manifest
  await app.getByRole("button", { name: "Conectar extensão" }).click();
  await expect(app.getByText(`Conectada como ${USER.email}.`)).toBeVisible();
  await expect(app.locator(".mini", { hasText: "Chrome" })).toHaveCount(1);
  await app.screenshot({ path: join(SHOTS, "ext-01-conectada.png"), fullPage: true });
  const cfg = await sw.evaluate(() => chrome.storage.local.get(["token", "email", "server"]));
  expect(cfg.token).toMatch(/^lbx_/);
  expect(cfg.server).toBe(APP);
});

test("token da extensão só alcança as rotas de captura", async () => {
  const { token } = await sw.evaluate(() => chrome.storage.local.get("token"));
  const req = await (await import("@playwright/test")).request.newContext();
  const auth = { authorization: `Bearer ${token}` };
  expect((await req.get(`${APP}/api/ext/me`, { headers: auth })).status()).toBe(200);
  expect((await req.get(`${APP}/api/settings`, { headers: auth })).status()).toBe(403);
  expect((await req.get(`${APP}/api/ext/tokens`, { headers: auth })).status()).toBe(403);
  expect((await req.get(`${APP}/api/ext/me`, { headers: { authorization: "Bearer lbx_invalido_invalido_invalido" } })).status()).toBe(401);
  // cookie de sessão sem bearer continua exigindo mesma origem em escritas
  expect((await app.request.post(`${APP}/api/ext/tokens`, { data: { name: "x" }, headers: { origin: "https://malicioso.example" } })).status()).toBe(403);
  await req.dispose();
});

test("página com login: o servidor vê o login, a extensão salva o conteúdo lido no navegador", async () => {
  const col = await (await app.request.post(`${APP}/api/collections`, { data: { name: "Cofre de homelab" }, headers })).json();
  await app.request.post(`${APP}/api/items`, { data: { url: `${MX}/members` }, headers });
  for (let i = 0; i < 40; i++) {
    await app.request.post(`${APP}/api/jobs/run`, { headers });
    const s = await (await app.request.get(`${APP}/api/jobs/status`)).json();
    if (s.queued + s.running === 0) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  const look0 = await (await app.request.get(`${APP}/api/capture/lookup?url=${encodeURIComponent(`${MX}/members`)}`)).json();
  expect(look0.saved).toBe(true);
  expect(look0.item.link_status).toBe("privado");
  expect(look0.domain_unreadable).toBe(true);

  await ctx.addCookies([{ name: "member", value: "1", url: MX }]);
  const site = await ctx.newPage();
  await site.goto(`${MX}/members`);
  await site.evaluate(() => {
    const r = document.createRange();
    r.selectNodeContents(document.getElementById("trecho")!);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
  });

  const popup = await openPopup(`${MX}/members`);
  const sent: string[] = [];
  popup.on("request", (r) => { if (r.url().endsWith("/api/capture") && r.method() === "POST") sent.push(r.postData() || ""); });
  await expect(popup.getByText(/Já salvo · [A-Z]{2}·\d{4}/)).toBeVisible();
  await expect(popup.getByText("Só pelo navegador")).toBeVisible();
  await expect(popup.getByText(/Texto · .* car\./)).toBeVisible();
  await expect(popup.getByText("Dados: Product")).toBeVisible();
  await expect(popup.getByText("1 bloco de código")).toBeVisible();
  await expect(popup.getByText("1 imagem", { exact: true })).toBeVisible();
  await expect(popup.getByText("1 vídeo", { exact: true })).toBeVisible();
  await popup.getByRole("button", { name: "Ler 1 conteúdo incorporado" }).click();
  await expect(popup.getByText(/Incorporado · .* car\./)).toBeVisible();
  await expect(popup.getByText("Trecho importante para guardar no cofre do LinkBase.")).toBeVisible();
  await expect(popup.locator("label", { hasText: "Incluir print da tela" }).locator("input")).toBeChecked();
  await expect(popup.locator("label", { hasText: "Privado" }).locator("input")).toBeChecked();
  await popup.getByLabel("Tags").fill("cofre, homelab-membros");
  await popup.getByLabel("Coleção").selectOption({ label: "Cofre de homelab" });
  await popup.getByLabel("Anotação").fill("Guardar para montar o rack em dezembro.");
  await popup.screenshot({ path: join(SHOTS, "ext-02-popup.png") });
  await popup.getByRole("button", { name: "Atualizar no LinkBase" }).click();
  await expect(popup.getByRole("heading", { name: "Atualizado no LinkBase" })).toBeVisible({ timeout: 30000 });
  await popup.screenshot({ path: join(SHOTS, "ext-03-salvo.png") });

  // nada sensível sai do navegador
  expect(sent).toHaveLength(1);
  for (const s of ["SEGREDO-CSRF-123", "SEGREDO-META-456", "SEGREDO-SCRIPT-789", "valor-digitado-secreto", "senha-secreta"]) expect(sent[0]).not.toContain(s);
  const body = JSON.parse(sent[0]);
  expect(body.screenshot).toMatch(/^data:image\/jpeg;base64,/);
  expect(body.html).toContain("application/ld+json");

  const d = await (await app.request.get(`${APP}/api/items/${look0.item.id}`)).json();
  const it = d.item;
  expect(it.analysis_source).toBe("navegador");
  expect(it.summary).toBeTruthy();
  expect(it.is_private).toBe(true);
  expect(it.tags).toEqual(expect.arrayContaining(["cofre", "homelab-membros"]));
  expect(it.notes).toContain("rack em dezembro");
  expect(d.collections.map((c: { id: string }) => c.id)).toContain(col.collection?.id || col.id);
  const cap = it.details.capture;
  expect(cap.highlights[0].text).toBe("Trecho importante para guardar no cofre do LinkBase.");
  expect(cap.structured[0]).toMatchObject({ tipo: "Product", nome: "Kit Homelab Pro", preco: "BRL 199.90" });
  expect(cap.images.some((m: { src: string }) => m.src.endsWith("/img/foto.svg"))).toBe(true);
  expect(cap.code[0]).toContain("docker compose up -d");
  expect(cap.videos[0]).toMatchObject({ provider: "youtube", id: "dQw4w9WgXcQ" });
  expect(cap.screenshots).toHaveLength(1);
  expect(it.excerpt).toContain("homelab com Proxmox");
  expect(it.excerpt).not.toContain("Faça login");
  const full = await (await app.request.get(`${APP}/api/search?q=${encodeURIComponent("VLAN")}`)).json();
  expect(JSON.stringify(full)).toContain(it.id);

  // a listagem não carrega a captura inteira
  const list = await (await app.request.get(`${APP}/api/items?limit=200`)).json();
  expect(list.items.find((x: { id: string }) => x.id === it.id).details.capture).toBeUndefined();

  // ficha mostra a captura e o print
  await app.goto(`${APP}/ficha?id=${it.id}`);
  await expect(app.getByRole("heading", { name: "Captura do navegador" })).toBeVisible();
  await expect(app.getByText("lido no seu navegador pela extensão")).toBeVisible();
  await expect(app.locator(".ficha-head, header, article").getByText("Lido no navegador").first()).toBeVisible();
  await expect(app.getByText("Preço")).toBeVisible();
  await expect(app.getByText("Em estoque")).toBeVisible();
  const img = app.locator(".cap-shots img").first();
  await expect(img).toBeVisible();
  expect(await img.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBeGreaterThan(100);
  await app.screenshot({ path: join(SHOTS, "ext-04-ficha.png"), fullPage: true });

  // reanálise e verificação não apagam o que foi lido no navegador
  await app.request.post(`${APP}/api/items/${it.id}/analyze`, { data: {}, headers });
  await app.request.post(`${APP}/api/items/${it.id}/check`, { data: {}, headers });
  for (let i = 0; i < 40; i++) {
    await app.request.post(`${APP}/api/jobs/run`, { headers });
    const s = await (await app.request.get(`${APP}/api/jobs/status`)).json();
    if (s.queued + s.running === 0) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  const after = (await (await app.request.get(`${APP}/api/items/${it.id}`)).json()).item;
  expect(after.excerpt).toContain("homelab com Proxmox");
  expect(after.summary).toBeTruthy();
  expect(after.details.needs_review).toBeFalsy();
  expect(after.details.capture.screenshots).toHaveLength(1);
  await site.close();
});

test("página nova: salva, abre ficha e desfaz", async () => {
  const site = await ctx.newPage();
  await site.goto(`${FX}/curso?aula=7`);
  const popup = await openPopup(`${FX}/curso?aula=7`);
  await expect(popup.getByRole("button", { name: "Salvar no LinkBase" })).toBeVisible();
  await popup.keyboard.press("Control+Enter");
  await expect(popup.getByRole("heading", { name: "Salvo no LinkBase" })).toBeVisible({ timeout: 30000 });
  const look = await (await app.request.get(`${APP}/api/capture/lookup?url=${encodeURIComponent(`${FX}/curso?aula=7`)}`)).json();
  expect(look.saved).toBe(true);
  expect(look.item.captured).toBe(true);
  await popup.getByRole("button", { name: "Desfazer" }).click();
  await expect(popup.getByRole("heading", { name: "Removido" })).toBeVisible();
  const gone = await (await app.request.get(`${APP}/api/capture/lookup?url=${encodeURIComponent(`${FX}/curso?aula=7`)}`)).json();
  expect(gone.saved).toBe(false);
  await site.close();
});

test("sem conexão: guarda na fila e envia depois", async () => {
  const site = await ctx.newPage();
  await site.goto(`${FX}/tool-paid?plano=anual`);
  await sw.evaluate(() => chrome.storage.local.set({ server: "http://127.0.0.1:3999" }));
  const popup = await openPopup(`${FX}/tool-paid?plano=anual`);
  await popup.getByRole("button", { name: "Salvar no LinkBase" }).click();
  await expect(popup.getByRole("heading", { name: "Guardado na fila" })).toBeVisible({ timeout: 30000 });
  expect(await sw.evaluate(async () => (await chrome.storage.local.get("queue")).queue.length)).toBe(1);
  await sw.evaluate((s) => chrome.storage.local.set({ server: s }), APP);
  const opts = await ctx.newPage();
  await opts.goto(`chrome-extension://${EXT_ID}/options.html`);
  await expect(opts.getByText("1 página na fila")).toBeVisible();
  await opts.getByRole("button", { name: "Enviar agora" }).click();
  await expect(opts.getByText("Fila vazia")).toBeVisible({ timeout: 30000 });
  await opts.screenshot({ path: join(SHOTS, "ext-05-opcoes.png"), fullPage: true });
  const look = await (await app.request.get(`${APP}/api/capture/lookup?url=${encodeURIComponent(`${FX}/tool-paid?plano=anual`)}`)).json();
  expect(look.saved).toBe(true);
  await site.close();
});

test("painel lateral busca na biblioteca e desconectar revoga o acesso", async () => {
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
  await expect(panel.getByText("Salvos recentemente")).toBeVisible();
  await panel.getByLabel("Buscar na biblioteca").fill("homelab");
  await expect(panel.getByText(/^\d+ resultados?$/)).toBeVisible();
  await expect(panel.locator(".res", { hasText: "Kit Homelab Pro" })).toBeVisible();
  await expect(panel.locator(".res", { hasText: "DisplayPro" })).toHaveCount(0);
  await panel.setViewportSize({ width: 380, height: 760 });
  await panel.screenshot({ path: join(SHOTS, "ext-06-painel.png") });

  await app.goto(`${APP}/extensao`);
  await app.locator(".mini", { hasText: "Chrome" }).getByRole("button", { name: "Desconectar" }).click();
  await app.getByRole("dialog").getByRole("button", { name: "Desconectar" }).click();
  await expect(app.getByText("Nenhum navegador conectado.")).toBeVisible();
  await panel.reload();
  await panel.getByLabel("Buscar na biblioteca").fill("homelab");
  await expect(panel.getByText("Extensão desconectada.")).toBeVisible();
  expect(await sw.evaluate(async () => (await chrome.storage.local.get("token")).token)).toBeUndefined();
});

test("desconectar pelo usuário apaga a fila offline; token expirado (401) a mantém para reenvio", async () => {
  const entry = { p: { url: "https://exemplo.com/pagina-capturada" }, at: Date.now() };
  const seed = () => sw.evaluate((e) => chrome.storage.local.set({ token: "lbx_residuo_de_outra_conta_000000", email: "outra@exemplo.com", queue: [e] }), entry);
  const state = () => sw.evaluate(() => chrome.storage.local.get(["token", "queue"]));
  const opts = await ctx.newPage();
  await opts.goto(`chrome-extension://${EXT_ID}/options.html`);
  // 401: lib.js chama disconnect() sem argumento; a fila precisa sobreviver (o flush reenvia depois)
  await seed();
  await opts.evaluate(async () => { const m = await import(chrome.runtime.getURL("lib.js")); await m.disconnect(); });
  const expired = await state();
  expect(expired.token).toBeUndefined();
  expect(expired.queue).toHaveLength(1);
  // botão "Desconectar" das opções: a fila guarda páginas capturadas e não pode seguir para outra conta
  await seed();
  await opts.reload();
  await expect(opts.locator("#conn")).toHaveText("Desconectar");
  await expect(opts.getByText("1 página na fila")).toBeVisible();
  await opts.locator("#conn").click();
  await expect(opts.getByText("Fila vazia")).toBeVisible();
  const cleared = await state();
  expect(cleared.token).toBeUndefined();
  expect(cleared.queue).toBeUndefined();
  await opts.close();
});

test("pacote da loja: manifest sem 'key', sem código remoto e com tudo o que o manifest cita", async () => {
  execFileSync("node", ["scripts/build-extension.mjs", "--store"], { cwd: join(__dirname, "..") });
  const ver = JSON.parse(readFileSync(join(__dirname, "..", "extension", "manifest.json"), "utf8")).version;
  const zip = join(__dirname, "..", "store", `linkbase-extensao-loja-${ver}.zip`);
  const dir = mkdtempSync(join(tmpdir(), "lb-store-"));
  execFileSync("unzip", ["-q", zip, "-d", dir]);
  const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  expect(m.key).toBeUndefined();
  expect(m.version).toBe(ver);
  expect(m.description.length).toBeLessThanOrEqual(132);
  for (const f of [m.background.service_worker, m.action.default_popup, m.side_panel.default_path, m.options_ui.page, ...Object.values<string>(m.icons)]) expect(existsSync(join(dir, f)), f).toBe(true);
  for (const f of ["background.js", "lib.js", "popup.js", "sidepanel.js", "options.js", "extract.js"]) {
    const src = readFileSync(join(dir, f), "utf8");
    expect(/\beval\(|new Function\(|importScripts\(/.test(src), `${f}: código remoto`).toBe(false);
  }
});
