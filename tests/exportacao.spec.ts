import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";

// Ida e volta da exportação e da restauração (JSON e CSV), só pela API.
// Requer banco novo, ALLOW_SIGNUP=false, LB_UNSAFE_ALLOW_PRIVATE_NETWORK=true e o servidor de fixtures no ar
// (FIXTURE_URL, padrão http://127.0.0.1:4010; FIXTURE_PORT do servidor deve ser o mesmo). Nenhuma rede externa é usada.
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const FX = process.env.FIXTURE_URL || "http://127.0.0.1:4010";
const OWNER = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
const GUESTS = {
  json: { name: "Destino JSON", email: "destino-json@exemplo.com", password: "senha-forte-123" },
  csv: { name: "Destino CSV", email: "destino-csv@exemplo.com", password: "senha-forte-123" },
};
test.describe.configure({ mode: "serial" });

const ip = () => `10.2.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const client = () => pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { origin: APP, "x-forwarded-for": ip() } });

type Row = Record<string, unknown>;
type Backup = { format: string; version: number; items: Row[]; collections: Row[]; collectionItems: Row[]; projects: Row[]; projectItems: Row[]; prompts: Row[]; promptVersions: Row[]; relations: Row[]; settings: unknown; [k: string]: unknown };

let owner: APIRequestContext, destJson: APIRequestContext, destCsv: APIRequestContext;

async function waitQueue(req: APIRequestContext, ms = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    await req.post("/api/jobs/run");
    const s = await (await req.get("/api/jobs/status")).json();
    if (s.queued + s.running === 0) return;
    await new Promise((r) => setTimeout(r, 800));
  }
  throw new Error("fila não esvaziou");
}
const list = async (req: APIRequestContext) => (await (await req.get("/api/items?limit=200")).json()).items as Row[];
const exportJson = async (req: APIRequestContext) => {
  const r = await req.get("/api/export?format=json");
  expect(r.status()).toBe(200);
  return (await r.json()) as Backup;
};
const restore = async (req: APIRequestContext, data: unknown, mode: "merge" | "replace") => {
  const r = await req.post("/api/backup/restore", { data: { data, mode } });
  expect(r.status(), await r.text()).toBe(200);
  return (await r.json()) as Row & { items: number; skipped: number; blocked: number; collections: number; projects: number; prompts: number };
};

// Leitor CSV independente do código do produto (RFC 4180 + vírgula), para validar o arquivo exportado.
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// Projeção estável de um item exportado: só o que o usuário vê e edita (ids, seq e carimbos variam entre contas).
const keyOf = (i: Row) => String(i.url_normalized ?? i.url ?? `nota:${i.title}`);
const view = (i: Row) => ({
  url: i.url, title: i.title, domain: i.domain, kind: i.kind, summary: i.summary, content_type: i.content_type, categories: i.categories, tags: i.tags,
  notes: i.notes, favorite: i.favorite, personal_status: i.personal_status, priority: i.priority, pricing: i.pricing, added_at: i.added_at,
});
const byKey = (items: Row[]) => Object.fromEntries(items.map((i) => [keyOf(i), view(i)]));
const titleOf = (items: Row[], id: unknown) => keyOf(items.find((i) => i.id === id)!);

// Estrutura relacional comparável entre contas (ids trocados por chaves dos itens).
const structure = (b: Backup) => ({
  collections: Object.fromEntries(b.collections.map((c) => [c.name as string, { description: c.description, icon: c.icon, items: b.collectionItems.filter((ci) => ci.collection_id === c.id).map((ci) => titleOf(b.items, ci.item_id)).sort() }])),
  projects: Object.fromEntries(b.projects.map((p) => [p.name as string, { description: p.description, status: p.status, stack: p.stack, items: b.projectItems.filter((pi) => pi.project_id === p.id && pi.status === "aceita").map((pi) => titleOf(b.items, pi.item_id)).sort() }])),
  prompts: Object.fromEntries(b.prompts.map((p) => [p.title as string, { objective: p.objective, tool: p.tool, tags: p.tags, versions: b.promptVersions.filter((v) => v.prompt_id === p.id).sort((x, y) => Number(x.n) - Number(y.n)).map((v) => [v.n, v.body, v.note]) }])),
});

const NOTE_TEXT = 'Linha 1 com "aspas", vírgula, ponto; e vírgula\nLinha 2 — acentuação: ação, coração, ñ';
let ownerBackup: Backup;
let urlItems: Row[] = [];

test.beforeAll(async () => {
  owner = await client();
  destJson = await client();
  destCsv = await client();
  const st = await (await owner.get("/api/auth/status")).json();
  const r = st.hasUsers ? await owner.post("/api/auth/login", { data: OWNER }) : await owner.post("/api/auth/register", { data: OWNER });
  expect(r.ok(), await r.text()).toBeTruthy();
  for (const [req, who] of [[destJson, GUESTS.json], [destCsv, GUESTS.csv]] as const) {
    const inv = await (await owner.post("/api/admin/invites", { data: { days: 1 } })).json();
    const g = await req.post("/api/auth/register", { data: { ...who, invite: inv.token } });
    expect(g.status(), await g.text()).toBe(201);
  }
});

test("0. semeia a biblioteca de origem: links, nota com caracteres especiais, coleção, projeto e prompt com 2 versões", async () => {
  for (const [path, tags, note] of [["/docs", ["api", "referencia"], "Doc oficial; usar sempre"], ["/tool", ["monitor"], null], ["/guide", ["guia"], 'Guia com "aspas", e vírgula']] as const) {
    const r = await owner.post("/api/items", { data: { url: `${FX}${path}`, tags, note } });
    expect(r.status(), await r.text()).toBe(201);
  }
  const n = await owner.post("/api/items", { data: { kind: "note", title: "Nota de exportação", text: NOTE_TEXT, tags: ["teste"] } });
  expect(n.status(), await n.text()).toBe(201);
  await waitQueue(owner);
  const all = await list(owner);
  expect(all.length).toBe(4);
  const docs = all.find((i) => String(i.url).endsWith("/docs"))!;
  const tool = all.find((i) => String(i.url).endsWith("/tool"))!;
  const note = all.find((i) => i.kind === "note")!;
  const p1 = await owner.patch(`/api/items/${docs.id}`, { data: { favorite: true, personal_status: "quero_testar", notes: 'Anotação: "importante"; ver depois,\nsegunda linha' } });
  expect(p1.status(), await p1.text()).toBe(200);
  const col = await (await owner.post("/api/collections", { data: { name: "Referências de API", description: "Coleção de teste", item_ids: [docs.id, note.id] } })).json();
  expect(col.collection.id).toBeTruthy();
  const proj = await (await owner.post("/api/projects", { data: { name: "Projeto Exportação", description: "Projeto de teste", stack: ["next", "postgres"] } })).json();
  expect((await owner.post(`/api/projects/${proj.project.id}/items`, { data: { ids: [tool.id] } })).status()).toBe(200);
  const pr = await owner.post("/api/prompts", { data: { title: "Prompt de teste", objective: "Verificar backup", tool: "Claude", body: "Versão 1 do prompt", tags: ["backup"] } });
  expect(pr.status(), await pr.text()).toBe(201);
  const promptId = (await pr.json()).prompt.id;
  expect((await owner.post(`/api/prompts/${promptId}/versions`, { data: { body: "Versão 2 — acentuação ç ã", note: "ajuste" } })).status()).toBe(201);
});

test("1. exportar JSON: cabeçalho, contagem, dados completos e sem segredos", async () => {
  const r = await owner.get("/api/export?format=json");
  expect(r.status()).toBe(200);
  expect(r.headers()["content-type"]).toContain("application/json");
  expect(r.headers()["content-disposition"]).toMatch(/attachment; filename="linkbase-\d{4}-\d{2}-\d{2}\.json"/);
  ownerBackup = (await r.json()) as Backup;
  urlItems = ownerBackup.items.filter((i) => i.url);
  expect(ownerBackup).toMatchObject({ format: "linkbase-backup", version: 1, counts: { items: 4 } });
  expect(ownerBackup.items).toHaveLength(4);
  expect(ownerBackup.collections).toHaveLength(1);
  expect(ownerBackup.collectionItems).toHaveLength(2);
  expect(ownerBackup.projects).toHaveLength(1);
  expect(ownerBackup.prompts).toHaveLength(1);
  expect(ownerBackup.promptVersions).toHaveLength(2);
  expect(ownerBackup.items.find((i) => i.kind === "note")!.notes).toBe(NOTE_TEXT);
  expect(Object.keys(ownerBackup)).not.toEqual(expect.arrayContaining(["ai_providers", "providers", "tokens", "sessions"]));
  expect(JSON.stringify(ownerBackup)).not.toMatch(/api_key|password|password_hash|secret/i);
});

test("2. JSON ida e volta: restaurar em conta vazia e exportar de novo dá o mesmo conteúdo", async () => {
  expect((await list(destJson)).length).toBe(0);
  const rep = await restore(destJson, ownerBackup, "merge");
  expect(rep).toMatchObject({ items: 4, skipped: 0, blocked: 0, collections: 1, projects: 1, prompts: 1 });
  const back = await exportJson(destJson);
  expect(back.counts).toMatchObject({ items: 4 });
  // Mesmo conteúdo dos itens (campo a campo do que o usuário vê) e mesma estrutura de coleções, projetos e prompts.
  expect(byKey(back.items)).toEqual(byKey(ownerBackup.items));
  expect(structure(back)).toEqual(structure(ownerBackup));
  expect(structure(back).collections["Referências de API"].items).toHaveLength(2);
  expect(structure(back).prompts["Prompt de teste"].versions).toHaveLength(2);
  const note = back.items.find((i) => i.kind === "note")!;
  expect(note.notes).toBe(NOTE_TEXT);
  // Os registros restaurados vêm marcados com a origem "backup" e a origem anterior fica guardada.
  expect(back.items.every((i) => i.source === "backup")).toBe(true);
  // Os ids são novos: a conta de destino nunca reaproveita os da origem.
  expect(back.items.map((i) => i.id).filter((id) => ownerBackup.items.some((o) => o.id === id))).toEqual([]);
});

test("3. JSON: restaurar de novo (mesclar) é idempotente e não duplica nada", async () => {
  const rep = await restore(destJson, ownerBackup, "merge");
  expect(rep).toMatchObject({ items: 0, skipped: 4, blocked: 0, promptsIgnorados: 1, colecoesIgnoradas: 1 }); // skipped é só de itens
  expect((await list(destJson)).length).toBe(4);
  // O backup lido na própria conta de origem também não cria cópias.
  const same = await restore(owner, ownerBackup, "merge");
  expect(same).toMatchObject({ items: 0, skipped: 4, promptsIgnorados: 1, colecoesIgnoradas: 1 });
  expect((await list(owner)).length).toBe(4);
});

test("4. JSON: item excluído não sai na exportação e volta ao mesclar o backup antigo", async () => {
  const victim = urlItems.find((i) => String(i.url).endsWith("/guide"))!;
  const live = (await list(destJson)).find((i) => String(i.url).endsWith("/guide"))!;
  expect((await destJson.delete(`/api/items/${live.id}`)).status()).toBe(200);
  const after = await exportJson(destJson);
  expect(after.items).toHaveLength(3);
  expect(after.items.some((i) => keyOf(i) === keyOf(victim))).toBe(false);
  const rep = await restore(destJson, ownerBackup, "merge");
  expect(rep.items).toBe(1);
  expect(rep.skipped).toBe(3); // só itens já existentes
  expect(rep).toMatchObject({ promptsIgnorados: 1, colecoesIgnoradas: 1 });
  const again = await exportJson(destJson);
  expect(again.items).toHaveLength(4);
  expect(byKey(again.items)[keyOf(victim)]).toEqual(byKey(ownerBackup.items)[keyOf(victim)]);
});

test("5. JSON: substituir apaga o que não está no backup e traz de volta o que está", async () => {
  const extra = await destJson.post("/api/items", { data: { kind: "note", title: "Só no destino", text: "não está no backup" } });
  expect(extra.status()).toBe(201);
  const del = (await list(destJson)).find((i) => String(i.url).endsWith("/docs"))!;
  expect((await destJson.delete(`/api/items/${del.id}`)).status()).toBe(200);
  const rep = await restore(destJson, ownerBackup, "replace");
  expect(rep).toMatchObject({ items: 4, blocked: 0, collections: 1, prompts: 1 });
  const after = await exportJson(destJson);
  expect(after.items.map(keyOf).sort()).toEqual(ownerBackup.items.map(keyOf).sort());
  expect(byKey(after.items)).toEqual(byKey(ownerBackup.items));
  expect(after.collections).toHaveLength(1); // a coleção anterior foi arquivada, não duplicada
  expect(after.prompts).toHaveLength(1);
  expect(structure(after)).toEqual(structure(ownerBackup));
});

test("6. JSON: arquivo que não é backup é recusado sem alterar nada", async () => {
  const before = (await list(destJson)).length;
  for (const bad of [{ format: "outro", items: [] }, { format: "linkbase-backup" }, { items: [{ title: "x" }] }]) {
    const r = await destJson.post("/api/backup/restore", { data: { data: bad, mode: "replace" } });
    expect(r.status()).toBe(400);
  }
  expect((await list(destJson)).length).toBe(before);
});

test("7. exportar CSV: cabeçalho, uma linha por registro e escape de aspas, vírgula, ponto e vírgula e quebra de linha", async () => {
  const r = await owner.get("/api/export?format=csv");
  expect(r.status()).toBe(200);
  expect(r.headers()["content-type"]).toContain("text/csv");
  expect(r.headers()["content-disposition"]).toMatch(/\.csv"/);
  const text = await r.text();
  expect(text.charCodeAt(0)).toBe(0xfeff); // BOM para o Excel reconhecer UTF-8
  const rows = parseCsv(text.slice(1));
  const [head, ...data] = rows;
  expect(head).toEqual(expect.arrayContaining(["seq", "title", "url", "domain", "categories", "tags", "personal_status", "favorite", "summary", "notes", "added_at"]));
  expect(data).toHaveLength(4);
  expect(data.every((row) => row.length === head.length)).toBe(true);
  const col = (row: string[], name: string) => row[head.indexOf(name)];
  const note = data.find((row) => col(row, "title") === "Nota de exportação")!;
  expect(col(note, "notes")).toBe(NOTE_TEXT);
  const docs = data.find((row) => col(row, "url").endsWith("/docs"))!;
  expect(col(docs, "notes")).toBe('Anotação: "importante"; ver depois,\nsegunda linha');
  expect(col(docs, "favorite")).toBe("true");
  expect(col(docs, "personal_status")).toBe("quero_testar");
  // Listas saem separadas por "; " e batem com as tags do JSON (a análise do servidor define as tags finais).
  const jsonDocs = ownerBackup.items.find((i) => String(i.url).endsWith("/docs"))!;
  expect(col(docs, "tags")).toBe((jsonDocs.tags as string[]).join("; "));
});

test("8. CSV ida e volta: importar o CSV exportado em conta vazia recria os mesmos registros", async () => {
  const csv = await (await owner.get("/api/export?format=csv")).text();
  const src = parseCsv(csv.slice(1));
  const head = src[0];
  const srcRows = src.slice(1).map((row) => Object.fromEntries(head.map((h, i) => [h, row[i]])));
  expect((await list(destCsv)).length).toBe(0);
  const r = await destCsv.post("/api/import", { data: { text: csv, format: "csv", label: "ida-e-volta.csv" } });
  expect(r.status(), await r.text()).toBe(201);
  const rep = (await r.json()).report;
  expect(rep).toMatchObject({ format: "csv", lines: 4, recognized: 4, created: 4, duplicates: 0, invalid: [] });
  await waitQueue(destCsv);
  const back = await exportJson(destCsv);
  expect(back.items).toHaveLength(4);
  const byTitleSrc = Object.fromEntries(srcRows.map((x) => [x.title, x]));
  for (const it of back.items) {
    const s = byTitleSrc[String(it.title)] ?? srcRows.find((x) => x.url && x.url === it.url);
    expect(s, `registro importado sem correspondente: ${it.title}`).toBeTruthy();
    // URL (quando há) e anotação sobrevivem à volta, inclusive aspas, vírgula, ponto e vírgula e quebra de linha.
    expect(it.url ?? "").toBe(s.url);
    expect(String(it.notes ?? "")).toContain(s.notes);
  }
  const note = back.items.find((i) => i.title === "Nota de exportação")!;
  expect(String(note.notes)).toContain(NOTE_TEXT);
  // Data de inclusão preservada pelo CSV (ISO 8601). O importador lê data e hora só até o minuto (parseDate), então segundos e milissegundos não voltam.
  for (const it of back.items.filter((i) => i.url)) {
    const s = srcRows.find((x) => x.url === it.url)!;
    expect(new Date(it.added_at as string).toISOString().slice(0, 16)).toBe(s.added_at.slice(0, 16));
  }
});

test("9. CSV: importar o mesmo arquivo de novo só encontra duplicatas", async () => {
  const csv = await (await owner.get("/api/export?format=csv")).text();
  const before = (await list(destCsv)).length;
  const r = await destCsv.post("/api/import", { data: { text: csv, format: "csv" } });
  expect(r.status(), await r.text()).toBe(201);
  const rep = (await r.json()).report;
  expect(rep.created).toBeLessThan(before); // nenhum link repetido é recriado
  const after = (await list(destCsv)).filter((i) => i.url);
  expect(new Set(after.map((i) => i.url)).size).toBe(after.length);
});

// Conta nova por convite do dono, para testes de regressão que precisam de biblioteca própria.
async function novaConta(nome: string) {
  const req = await client();
  const inv = await (await owner.post("/api/admin/invites", { data: { days: 1 } })).json();
  const g = await req.post("/api/auth/register", { data: { name: nome, email: `${nome.toLowerCase().replace(/\s+/g, "-")}@exemplo.com`, password: "senha-forte-123", invite: inv.token } });
  expect(g.status(), await g.text()).toBe(201);
  return req;
}
const promptsOf = async (req: APIRequestContext) => (await (await req.get("/api/prompts")).json()).prompts as Row[];
const promptDetail = async (req: APIRequestContext, id: unknown) => (await req.get(`/api/prompts/${id}`)).json() as Promise<{ prompt: Row; versions: Row[] }>;

test("10. regressão: prompt com o mesmo nome prevalece, não recebe versões do backup e conta como ignorado", async () => {
  const conta = await novaConta("Conta prompt");
  const mine = await conta.post("/api/prompts", { data: { title: "prompt DE teste", objective: "Objetivo local", tool: "Outra", body: "Corpo local v1", tags: ["local"] } });
  expect(mine.status(), await mine.text()).toBe(201);
  const localId = (await mine.json()).prompt.id;
  const before = await promptDetail(conta, localId);
  expect(before.versions).toHaveLength(1);

  // O backup traz o prompt "Prompt de teste" (mesmo título, outra caixa) com 2 versões.
  const rep = await restore(conta, ownerBackup, "merge");
  expect(rep.prompts).toBe(0);
  expect(rep.promptsIgnorados).toBe(1);
  expect(rep.skipped).toBe(0); // skipped é só de itens: os 4 itens são novos (a tela diz "N já existiam" com esse número)
  expect(rep.items).toBe(4);

  const prompts = await promptsOf(conta);
  expect(prompts).toHaveLength(1);
  const after = await promptDetail(conta, localId);
  expect(after.versions.map((v) => [v.n, v.body, v.note])).toEqual(before.versions.map((v) => [v.n, v.body, v.note]));
  expect(after.prompt).toMatchObject({ title: "prompt DE teste", objective: "Objetivo local", tool: "Outra" });
  expect(after.prompt.version).toBe(before.prompt.version); // não foi alterado
  expect(JSON.stringify(after.versions)).not.toContain("Versão 2");

  // Restaurar de novo continua sem mexer no prompt.
  const again = await restore(conta, ownerBackup, "merge");
  expect(again).toMatchObject({ prompts: 0, items: 0, skipped: 4, promptsIgnorados: 1 });
  expect((await promptDetail(conta, localId)).versions).toHaveLength(1);
});

test("11. regressão: notas idênticas e sem URL dentro do mesmo backup são todas restauradas", async () => {
  const conta = await novaConta("Conta notas");
  const quando = "2026-01-02T03:04:05.678Z";
  const nota = (id: string) => ({ id, kind: "note", title: "Lembrete", notes: "texto idêntico", url: null, url_normalized: null, added_at: quando });
  const backup = { format: "linkbase-backup", version: 1, items: [nota("a1"), nota("a2"), nota("a3")] };

  const rep = await restore(conta, backup, "merge");
  expect(rep).toMatchObject({ items: 3, skipped: 0, blocked: 0 });
  expect((await exportJson(conta)).items.filter((i) => i.title === "Lembrete")).toHaveLength(3);

  // Idempotente: o mesmo backup de novo só reconhece o que já existia antes do lote.
  const again = await restore(conta, backup, "merge");
  expect(again).toMatchObject({ items: 0, skipped: 3 });
  expect((await list(conta)).length).toBe(3);

  // Se uma delas for apagada, só a que falta volta (cada nota do backup consome uma existente).
  const live = (await list(conta))[0];
  expect((await conta.delete(`/api/items/${live.id}`)).status()).toBe(200);
  const refill = await restore(conta, backup, "merge");
  expect(refill).toMatchObject({ items: 1, skipped: 2 });
  expect((await list(conta)).length).toBe(3);
});
