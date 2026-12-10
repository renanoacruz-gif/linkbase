import { test, expect, type Page, type BrowserContext, type APIRequestContext } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

// Fluxos principais do LinkBase contra servidor real (build de produção), Postgres real e fixtures locais.
const FX = "http://127.0.0.1:4010";
const SHOTS = join(__dirname, "screenshots");
mkdirSync(SHOTS, { recursive: true });
const USER = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
const VIEWPORTS = [
  { name: "smartphone-375x812", width: 375, height: 812, mobile: true },
  { name: "smartphone-390x844", width: 390, height: 844, mobile: true },
  { name: "tablet-800x1280", width: 800, height: 1280, mobile: true },
  { name: "notebook-1366x768", width: 1366, height: 768, mobile: false },
  { name: "desktop-1920x1080", width: 1920, height: 1080, mobile: false },
  { name: "ultrawide-2560x1080", width: 2560, height: 1080, mobile: false },
];

test.describe.configure({ mode: "serial" });
let ctx: BrowserContext;
let page: Page;
let storage: string;

type ApiItem = { id: string; seq: number; title: string | null; url: string | null; analysis_status: string; link_status: string; summary: string | null; categories: string[]; content_type: string; completeness: string; final_url: string | null };
async function items(req: APIRequestContext): Promise<ApiItem[]> {
  return (await (await req.get("/api/items?limit=200")).json()).items;
}
async function waitQueue(req: APIRequestContext, ms = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    await req.post("/api/jobs/run", { headers: { origin: "http://127.0.0.1:3000" } });
    const s = await (await req.get("/api/jobs/status")).json();
    if (s.queued + s.running === 0) return;
    await new Promise((r) => setTimeout(r, 800));
  }
  throw new Error("fila não esvaziou");
}
const byUrl = (list: ApiItem[], path: string) => list.find((i) => i.url?.endsWith(path));

test.beforeAll(async ({ browser }) => {
  ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  page = await ctx.newPage();
});
test.afterAll(async () => ctx?.close());

test("primeiro acesso cria a conta principal e mostra a biblioteca vazia", async () => {
  // visitante vê a página de apresentação na raiz; páginas internas e o app instalado seguem para o login
  await page.goto("/");
  await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/);
  await expect(page.getByRole("heading", { level: 1, name: /Tudo o que você salva/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Planos" })).toBeVisible();
  await page.goto("/biblioteca");
  await expect(page).toHaveURL(/\/login\?next=%2Fbiblioteca/);
  await page.goto("/?source=pwa");
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/");
  await page.getByRole("banner").getByRole("link", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole("heading", { name: "Primeiro acesso" })).toBeVisible();
  await page.getByLabel("Nome").fill(USER.name);
  await page.getByLabel("E-mail").fill(USER.email);
  await page.getByLabel("Senha").fill(USER.password);
  await page.getByRole("button", { name: "Criar conta" }).click();
  // conta nova cai no guia "Como usar", sem projetos nem dados prévios
  await expect(page.getByRole("heading", { name: "Como usar o LinkBase" })).toBeVisible();
  await expect(page.getByText("Tudo o que você salva é só seu.")).toBeVisible();
  expect((await (await page.request.get("/api/projects")).json()).projects).toHaveLength(0);
  await page.goto("/projetos");
  await expect(page.getByText("Você ainda não tem projetos.")).toBeVisible();
  await page.goto("/");
  await expect(page.getByText("Sua biblioteca está vazia.")).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "00-inicio-vazio.png") });
  storage = join(SHOTS, "..", ".auth.json");
  await ctx.storageState({ path: storage });
  // cadastro fica fechado após o primeiro usuário
  const r = await page.request.post("/api/auth/register", { data: { email: "outro@x.com", password: "0123456789ab" }, headers: { origin: "http://127.0.0.1:3000" } });
  expect(r.status()).toBe(403);
});

test("cadastro individual pelo botão Adicionar", async () => {
  await page.getByRole("button", { name: "Adicionar" }).first().click();
  const dlg = page.getByRole("dialog", { name: "Adicionar à biblioteca" });
  await dlg.getByLabel("Links ou mensagens").fill(`${FX}/tool`);
  await expect(dlg.getByText("1 link(s) detectado(s)")).toBeVisible();
  await dlg.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText("1 adicionada(s)")).toBeVisible();
  await waitQueue(page.request);
  const it = byUrl(await items(page.request), "/tool")!;
  expect(it.analysis_status).toBe("concluido");
  expect(it.title).toContain("Spacedesk");
  expect(it.categories).toContain("hardware");
});

test("cadastro em lote com mensagem do WhatsApp colada (inclui duplicado)", async () => {
  // O contador da fixture é cumulativo (a fixture pode ser reutilizada entre execuções): a guarda abaixo compara com o valor de antes deste teste.
  const ghBefore: number = (await (await fetch(`${FX}/gh/_stats`)).json()).hits;
  await page.keyboard.press("n");
  const dlg = page.getByRole("dialog", { name: "Adicionar à biblioteca" });
  const msg = `[19/11/2026 09:00] Renan: olha esses links\n${FX}/tool (de novo) ${FX}/guide\nRepo oficial https://github.com/anthropics/claude-cookbooks\n${FX}/tool-paid, ${FX}/gone ${FX}/private ${FX}/blocked\n${FX}/redirect ${FX}/doc.pdf ${FX}/whatsapp-api https://github.com/x/nao-existe\n${FX}/design-skill ${FX}/curso ${FX}/docs`;
  await dlg.getByLabel("Links ou mensagens").fill(msg);
  await expect(dlg.getByText("14 link(s) detectado(s)")).toBeVisible();
  await dlg.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText(/13 adicionada\(s\) · 1 já existia/)).toBeVisible();
  // Os links github.com acima são só dados: a leitura vai pela API configurada em GITHUB_API_BASE. Se o servidor do app estiver sem ela,
  // o teste leria o GitHub ao vivo (falha sem internet, ou resultado diferente da fixture). Antes de esperar a fila, que ficaria
  // tentando de novo até estourar o tempo, confirma que a fixture local recebeu leituras e, se não, falha com a causa.
  let novas = 0;
  for (let i = 0; i < 20 && novas === 0; i++) {
    await page.request.post("/api/jobs/run", { headers: { origin: "http://127.0.0.1:3000" } });
    novas = (await (await fetch(`${FX}/gh/_stats`)).json()).hits - ghBefore;
    if (!novas) await new Promise((r) => setTimeout(r, 1000));
  }
  expect(novas, "o servidor do app deve subir com GITHUB_API_BASE=http://127.0.0.1:4010/gh (fixture); sem isso o e2e lê o GitHub ao vivo").toBeGreaterThan(0);
  await waitQueue(page.request, 90000);
});

test("importação da base inicial com auditoria e pendentes de identificação", async () => {
  await page.goto("/importar?tipo=base_inicial");
  await page.getByLabel("Total declarado").fill("8");
  await page.getByLabel("Conteúdo para importar").fill(readFileSync(join(__dirname, "data/base.txt"), "utf8"));
  await page.getByRole("button", { name: "Importar texto" }).click();
  const audit = page.locator("section.panel", { hasText: "Auditoria da importação" });
  await expect(audit).toBeVisible();
  await expect(audit.getByText("reconhecidos")).toBeVisible();
  await expect(audit.getByText(/Diferença de 1 entre o declarado \(8\) e o reconhecido \(7\)/)).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "01-importacao-auditoria.png"), fullPage: true });
  const list = await items(page.request);
  const lw = list.find((i) => i.title === "Linkwarden")!;
  expect(lw.completeness).toBe("incompleto");
  expect(lw.url).toBeNull(); // nenhum endereço inventado
});

test("importação de WhatsApp exportado, favoritos HTML e CSV por arquivo", async () => {
  await page.goto("/importar");
  for (const [mode, file, expectText] of [["WhatsApp", "whatsapp.txt", /3 reconhecidos|reconhecidos/], ["Favoritos", "favoritos.html", /reconhecidos/], ["CSV · JSON · MD · TXT", "lista.csv", /reconhecidos/]] as const) {
    await page.getByRole("button", { name: mode, exact: true }).click();
    await page.locator('input[type="file"]').setInputFiles(join(__dirname, "data", file));
    await expect(page.locator("section.panel", { hasText: "Auditoria da importação" }).getByText(expectText)).toBeVisible();
  }
  const list = await items(page.request);
  expect(list.find((i) => i.title === "Design skill" || i.url?.endsWith("/design-skill"))).toBeTruthy();
  expect(list.find((i) => i.title === "Sem link")?.completeness).toBe("incompleto");
  await waitQueue(page.request);
});

test("leitura de repositório GitHub e páginas externas, com status diferenciados", async () => {
  const list = await items(page.request);
  const repo = list.find((i) => i.url === "https://github.com/anthropics/claude-cookbooks")!;
  expect(repo.content_type).toBe("github");
  expect(byUrl(list, "/gone")!.link_status).toBe("indisponivel_temporario");
  expect(byUrl(list, "/private")!.link_status).toBe("privado");
  expect(byUrl(list, "/blocked")!.link_status).toBe("bloqueado");
  expect(byUrl(list, "/redirect")!.link_status).toBe("redirecionado");
  expect(byUrl(list, "/doc.pdf")!.title).toContain("Manual Docker Compose");
  expect(list.find((i) => i.url?.includes("nao-existe"))!.analysis_status).toBe("parcial");
  await page.goto(`/ficha?id=${repo.id}`);
  await expect(page.getByRole("heading", { name: "Repositório GitHub" })).toBeVisible();
  await expect(page.getByText("MIT", { exact: true })).toBeVisible();
  await expect(page.getByText("não indicam, sozinhas, segurança ou qualidade")).toBeVisible();
  await expect(page.getByText("O LinkBase nunca executa comandos")).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "02-ficha-github.png"), fullPage: true });
});

test("relações: guia ligado ao repositório oficial e duplicidade por redirecionamento", async () => {
  const list = await items(page.request);
  const guide = byUrl(list, "/guide")!;
  const d = await (await page.request.get(`/api/items/${guide.id}`)).json();
  expect(d.relations.some((r: { type: string; other_url: string }) => r.type === "guia_de" && r.other_url.includes("claude-cookbooks"))).toBeTruthy();
  await page.goto("/entrada");
  const dup = page.locator(".rel", { hasText: "Os endereços levam à mesma página" });
  await expect(dup).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "03-caixa-de-entrada.png"), fullPage: true });
  await dup.getByRole("button", { name: "Mesclar" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Mesclar" }).click();
  await expect(page.getByText("Registros mesclados.")).toBeVisible();
});

test("identificação de referência sem endereço: candidatos e validação", async () => {
  const list = await items(page.request);
  const cb = list.find((i) => i.title === "Claude Cookbooks" && i.completeness === "incompleto")!;
  await page.goto(`/ficha?id=${cb.id}`);
  await expect(page.getByText("Pendente de identificação.")).toBeVisible();
  await page.getByRole("button", { name: "Localizar possíveis endereços" }).click();
  await expect(page.getByText("Mais de uma possibilidade: confirme qual corresponde à referência.")).toBeVisible();
  await page.locator(".rel", { hasText: "Busca no GitHub" }).filter({ hasText: "exemplo/cookbooks-fork" }).getByRole("button", { name: "É este" }).click();
  await expect(page.getByText("Endereço vinculado. Análise iniciada.")).toBeVisible();
  await waitQueue(page.request);
  const after = (await items(page.request)).find((i) => i.id === cb.id)!;
  expect(after.completeness).toBe("completo");
  expect(after.url).toContain("github.com/exemplo/cookbooks-fork");
});

test("pesquisa contextual explica por que cada resultado apareceu", async () => {
  await page.goto("/buscar?q=" + encodeURIComponent("Como transformar meu tablet em segundo monitor?"));
  const first = page.locator(".irow").first();
  await expect(first).toContainText("Spacedesk");
  await expect(first).toContainText("Título contém");
  await page.screenshot({ path: join(SHOTS, "04-busca.png") });
  await page.goto("/buscar?q=" + encodeURIComponent("Quais projetos posso instalar com Docker?"));
  await expect(page.getByText(/entendi: Instala com Docker/)).toBeVisible();
  await expect(page.locator(".irow").first()).toContainText(/Docker|Evolution|karakeep/i);
  // Ctrl+K
  await page.goto("/biblioteca");
  await expect(page.locator(".irow").first()).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Pesquisar" }).fill("whatsapp saas");
  await expect(page.getByRole("listbox").getByRole("option").first()).toContainText("Evolution API");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/ficha\?id=/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Evolution API");
});

test("biblioteca: três visualizações, filtros combinados e edição em lote", async () => {
  await page.goto("/biblioteca");
  await expect(page.locator(".split")).toBeVisible();
  await page.getByRole("button", { name: "Filtros" }).click();
  await page.locator(".filters").getByRole("button", { name: "Repositório GitHub" }).click();
  await expect(page.locator(".list-pane .irow").first()).toContainText(/github|karakeep|cookbooks/i);
  await page.getByRole("button", { name: "Limpar filtros" }).click();
  await page.getByRole("button", { name: "Grade" }).click();
  await expect(page.locator(".tile").first()).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "05-biblioteca-grade.png") });
  await page.getByRole("button", { name: "Tabela" }).click();
  await expect(page.locator("table.t")).toBeVisible();
  const boxes = page.locator("table.t tbody input[type=checkbox]");
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await page.getByLabel("Definir status").selectOption("quero_testar");
  await expect(page.getByText("2 referência(s) atualizada(s).")).toBeVisible();
  await page.getByRole("button", { name: "Lista" }).click();
});

test("IA modular: provedor compatível, análise sob demanda, limites e busca semântica", async () => {
  await page.goto("/configuracoes#ia");
  await page.locator("#ia").getByRole("button", { name: "Adicionar", exact: true }).click();
  const dlg = page.getByRole("dialog", { name: "Adicionar provedor de IA" });
  await dlg.getByLabel("Provedor").selectOption("compatible");
  await dlg.getByLabel("URL base").fill(`${FX}/ai/v1`);
  await dlg.getByLabel("Modelo", { exact: true }).fill("mock-chat");
  await dlg.getByLabel("Modelo de embeddings (opcional)").fill("mock-embed");
  await dlg.getByRole("button", { name: "Adicionar" }).click();
  await expect(page.getByText("Provedor adicionado.")).toBeVisible();
  await page.getByRole("button", { name: "Testar" }).click();
  await expect(page.getByText(/Conexão ok/)).toBeVisible();
  await page.getByRole("switch", { name: "Usar IA" }).click();
  await expect(page.getByRole("switch", { name: "Usar IA" })).toHaveAttribute("aria-checked", "true");
  await page.screenshot({ path: join(SHOTS, "06-configuracoes-ia.png"), fullPage: true });
  const tool = byUrl(await items(page.request), "/tool")!;
  await page.goto(`/ficha?id=${tool.id}`);
  await page.getByRole("button", { name: "Mais ações" }).click();
  await page.getByRole("menuitem", { name: "Analisar com IA" }).click();
  await expect(page.getByText("Análise com IA na fila (respeita seus limites).")).toBeVisible();
  await waitQueue(page.request);
  await page.reload();
  await expect(page.getByText("Resumo gerado pela IA de teste")).toBeVisible();
  await expect(page.getByText(/IA \(compatible\)/)).toBeVisible();
  const d = await (await page.request.get(`/api/items/${tool.id}`)).json();
  expect(d.item.categories).not.toContain("nao-existe"); // saída da IA validada
  expect(d.history.length).toBeGreaterThan(0); // análise anterior preservada
  // embeddings + busca semântica
  await page.request.post("/api/items/bulk", { data: { ids: (await items(page.request)).map((i) => i.id), action: "analyze" }, headers: { origin: "http://127.0.0.1:3000" } });
  await waitQueue(page.request, 90000);
  const s = await (await page.request.get("/api/search?q=" + encodeURIComponent("tela extra para o computador"))).json();
  expect(s.semantic).toBe(true);
  const usage = await (await page.request.get("/api/ai/usage")).json();
  expect(usage.month.calls).toBeGreaterThan(0);
});

test("assistente responde com base na biblioteca e cita os registros", async () => {
  await page.goto("/assistente");
  await page.getByRole("button", { name: "Quais skills ainda não utilizei?" }).click();
  await expect(page.locator(".msg.bot").last()).toContainText("Da sua biblioteca");
  await expect(page.locator(".msg.bot .cites").last()).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "07-assistente.png") });
  // sem IA, continua funcionando (busca local)
  await page.request.patch("/api/settings", { data: { ai: { enabled: false } }, headers: { origin: "http://127.0.0.1:3000" } });
  const r = await (await page.request.post("/api/assistant", { data: { message: "Crie um plano de estudos com os conteúdos que salvei" }, headers: { origin: "http://127.0.0.1:3000" } })).json();
  expect(r.mode).toBe("local");
  expect(r.answer).toContain("Plano de estudos");
});

test("coleções e projetos compartilham a mesma base", async () => {
  await page.goto("/colecoes");
  await page.getByRole("button", { name: "Ferramentas para instalar" }).click();
  await expect(page.getByText("Coleção “Ferramentas para instalar” criada.")).toBeVisible();
  const evo = byUrl(await items(page.request), "/whatsapp-api")!;
  await page.goto(`/ficha?id=${evo.id}`);
  await page.getByRole("button", { name: "Coleção" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Ferramentas para instalar/ }).click();
  await expect(page.getByText("Adicionado à coleção.")).toBeVisible();
  await page.goto("/colecoes");
  await page.getByRole("link", { name: /Ferramentas para instalar/ }).click();
  await expect(page.locator(".irow", { hasText: "Evolution API" })).toBeVisible();
  // Projetos: sugestão explicada → aceitar → prompt de implementação
  const created = await page.request.post("/api/projects", { data: { name: "DuoMente", description: "App mobile para casais.", keywords: ["expo", "react native", "supabase", "mobile", "casal", "relacionamento"] }, headers: { origin: "http://127.0.0.1:3000" } });
  expect(created.status()).toBe(201);
  await page.goto("/projetos");
  await page.getByRole("link", { name: /DuoMente/ }).click();
  const sug = page.locator(".panel .rel", { hasText: "React Native" });
  await expect(sug).toContainText("Compartilha termos com DuoMente");
  await sug.getByRole("button", { name: "Aceitar" }).click();
  await expect(page.locator(".irow", { hasText: "React Native" })).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "08-projeto.png"), fullPage: true });
  await page.getByRole("button", { name: "Gerar prompt de implementação" }).click();
  await page.getByLabel("Objetivo").fill("Criar a tela de login do DuoMente");
  await page.getByRole("dialog").getByRole("button", { name: "Gerar", exact: true }).click();
  await expect(page.getByRole("dialog").getByText("Projeto: DuoMente")).toBeVisible();
  await page.getByRole("button", { name: "Salvar em Prompts" }).click();
  await expect(page.getByText("Salvo em Prompts.")).toBeVisible();
});

test("prompts com histórico de versões", async () => {
  await page.goto("/prompts");
  await page.locator(".irow", { hasText: "Implementação — DuoMente" }).click();
  const dlg = page.getByRole("dialog", { name: "Prompt" });
  await dlg.getByLabel("Prompt").fill("Versão 2 do prompt");
  await dlg.getByLabel("O que mudou nesta versão").fill("Simplificado");
  await dlg.getByRole("button", { name: "Salvar nova versão" }).click();
  await expect(page.getByText("Nova versão salva.")).toBeVisible();
  await expect(page.locator(".irow", { hasText: "Implementação — DuoMente" })).toContainText("v2");
});

test("persistência após recarregar e exportação/restauração de backup", async () => {
  const before = (await items(page.request)).length;
  await page.goto("/biblioteca");
  await page.reload();
  await expect(page.getByText(`${before} referência(s)`)).toBeVisible();
  const backup = await (await page.request.get("/api/export?format=json")).json();
  expect(backup.format).toBe("linkbase-backup");
  for (const f of ["csv", "html", "md"]) expect((await page.request.get(`/api/export?format=${f}`)).status()).toBe(200);
  const victim = byUrl(await items(page.request), "/docs")!;
  await page.request.delete(`/api/items/${victim.id}`, { headers: { origin: "http://127.0.0.1:3000" } });
  expect((await items(page.request)).length).toBe(before - 1);
  const r = await (await page.request.post("/api/backup/restore", { data: { data: backup, mode: "merge" }, headers: { origin: "http://127.0.0.1:3000" } })).json();
  expect(r.items).toBe(1);
  expect((await items(page.request)).length).toBe(before);
  // Restauração pela tela (mesclar): o aviso separa as referências que já existiam dos prompts e coleções com o mesmo nome.
  expect(backup.prompts.length).toBeGreaterThan(0);
  expect(backup.collections.length).toBeGreaterThan(0);
  await page.goto("/configuracoes#dados");
  await page.locator('input[type="file"][accept=".json"]').setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)) });
  const np = backup.prompts.length, nc = backup.collections.length;
  const aviso = page.getByText(/^Restaurado: /);
  await expect(aviso).toContainText(`0 referências (${backup.items.length} já existiam)`);
  await expect(aviso).toContainText(np === 1 ? "1 prompt com o mesmo nome já existia e foi mantido como estava, sem importar as versões do backup." : `${np} prompts com o mesmo nome já existiam e foram mantidos como estava, sem importar as versões do backup.`);
  await expect(aviso).toContainText(nc === 1 ? "1 coleção com o mesmo nome já existia: as referências do backup foram adicionadas a ela." : `${nc} coleções com o mesmo nome já existiam: as referências do backup foram adicionadas a elas.`);
  expect((await items(page.request)).length).toBe(before);
});

test("PWA: manifest, service worker, consulta offline e fila sem conexão", async () => {
  const m = await (await page.request.get("/manifest.webmanifest")).json();
  expect(m.display).toBe("standalone");
  expect(m.share_target.action).toBe("/compartilhar");
  await page.goto("/");
  const sw = await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
  expect(["activated", "activating"]).toContain(sw);
  await page.waitForTimeout(2500); // pré-cache + sincronização do IndexedDB
  await page.goto("/biblioteca");
  await page.waitForTimeout(1500);
  await ctx.setOffline(true);
  await page.reload();
  await expect(page.getByText(/Sem conexão — consultando/)).toBeVisible();
  await expect(page.locator(".irow").first()).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "09-offline.png") });
  await page.goto("/");
  await page.getByLabel("Pesquisar ou colar um link para salvar").fill(`${FX}/tool-paid?offline=1`);
  await page.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(page.getByText(/Sem conexão: salvo no dispositivo/)).toBeVisible();
  await ctx.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(async () => (await items(page.request)).some((i) => i.url?.includes("offline=1")), { timeout: 20000 }).toBe(true);
});

test("sincronização entre dispositivos: salvo no celular, encontrado no computador", async ({ browser }) => {
  const phone = await browser.newContext({ storageState: storage, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
  const p = await phone.newPage();
  await p.goto("/");
  await expect(p.locator(".tabbar")).toBeVisible();
  await p.getByRole("button", { name: "Adicionar link ou nota" }).click();
  await p.getByLabel("Links ou mensagens").fill(`${FX}/curso?via=celular`);
  await p.getByRole("dialog").getByRole("button", { name: "Salvar" }).click();
  await expect(p.getByText("1 adicionada(s)")).toBeVisible();
  await p.screenshot({ path: join(SHOTS, "10-celular-salvou.png") });
  await waitQueue(p.request);
  await page.goto("/buscar?q=" + encodeURIComponent("curso react native expo"));
  await expect(page.locator(".irow", { hasText: "Curso de React Native" }).first()).toBeVisible();
  const synced = (await items(page.request)).find((i) => i.url?.includes("via=celular"))!;
  expect(synced.analysis_status).toBe("concluido");
  // compartilhamento nativo / atalho: a tela mostra o alvo e salva no toque
  await p.goto(`/compartilhar?url=${encodeURIComponent(FX + "/docs?via=share")}&title=Docs`);
  await expect(p.getByText(`${FX}/docs?via=share`)).toBeVisible();
  await p.getByRole("button", { name: "Salvar referência" }).click();
  await expect(p.getByText(/Salvo como #\d+/)).toBeVisible();
  await phone.close();
});

test("sair apaga o espelho local: nada de uma conta fica no navegador para a próxima", async ({ browser }) => {
  // sessão própria: sair aqui não pode derrubar a sessão `storage` usada pelos outros testes
  const c = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const p = await c.newPage();
  const login = await p.request.post("/api/auth/login", { data: { email: USER.email, password: USER.password }, headers: { origin: "http://127.0.0.1:3000" } });
  expect(login.ok()).toBeTruthy();
  await p.goto("/biblioteca");
  await expect(p.locator(".irow").first()).toBeVisible();
  await p.waitForTimeout(2500); // sincronização do IndexedDB
  const idb = (op: "count" | "seed", store: string) => p.evaluate(([o, s]) => new Promise<number>((res, rej) => {
    const r = indexedDB.open("linkbase");
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const db = r.result;
      const t = db.transaction(s, o === "seed" ? "readwrite" : "readonly");
      const st = t.objectStore(s);
      const q = o === "seed" ? st.add(s === "outbox" ? { op: "residuo" } : { id: "residuo", key: "residuo" }) : st.count();
      t.oncomplete = () => { db.close(); res(o === "count" ? (q as IDBRequest<number>).result : 1); };
      t.onerror = () => rej(t.error);
    };
  }), [op, store] as const);
  const stores = ["items", "collections", "projects", "prompts", "outbox", "meta"];
  // antes de sair: itens sincronizados e resíduos de cada store (inclusive a fila de envio pendente)
  for (const s of stores.slice(1)) await idb("seed", s);
  for (const s of stores) expect(await idb("count", s), `${s} antes de sair`).toBeGreaterThan(0);
  await p.goto("/configuracoes#conta");
  await p.getByRole("button", { name: "Sair" }).click();
  // o resíduo na fila de envio é recusado pelo servidor: sair com trabalho não enviado exige confirmação explícita (nunca descarta em silêncio)
  await p.getByRole("dialog").getByRole("button", { name: "Sair e descartar" }).click();
  // a página navega depois de sair (início ou login): -1 = contexto trocando, tenta de novo
  for (const s of stores) await expect.poll(() => idb("count", s).catch(() => -1), { message: `${s} depois de sair`, timeout: 20000 }).toBe(0);
  expect((await p.request.get("/api/auth/me")).status()).toBe(401);
  await c.close();
});

test("validação visual e de navegação nas seis resoluções", async ({ browser }) => {
  test.setTimeout(400_000);
  const list = await items(page.request);
  const sample = byUrl(list, "/guide")!;
  for (const vp of VIEWPORTS) {
    const c = await browser.newContext({ storageState: storage, viewport: { width: vp.width, height: vp.height }, isMobile: vp.mobile && vp.width < 700, hasTouch: vp.mobile });
    const p = await c.newPage();
    for (const [slug, path] of [["inicio", "/"], ["biblioteca", "/biblioteca"], ["ficha", `/ficha?id=${sample.id}`], ["busca", "/buscar?q=claude"], ["entrada", "/entrada"], ["projetos", "/projetos"], ["assistente", "/assistente"], ["mapa", "/mapa"], ["configuracoes", "/configuracoes"]]) {
      await p.goto(path);
      await p.waitForLoadState("networkidle");
      await p.waitForTimeout(slug === "mapa" ? 1800 : 400);
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${vp.name} ${slug} sem rolagem horizontal`).toBeLessThanOrEqual(1);
      await p.screenshot({ path: join(SHOTS, `vp-${vp.name}-${slug}.png`) });
    }
    if (vp.width < 768) {
      await expect(p.locator(".tabbar")).toBeVisible();
      await p.locator(".tabbar").getByRole("link", { name: "Biblioteca" }).click();
      await expect(p).toHaveURL(/\/biblioteca/);
    } else await expect(p.locator(".side")).toBeVisible();
    await c.close();
  }
  await page.goto("/login");
});
