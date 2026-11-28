import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";
import postgres from "postgres";

// Backup e restauração sem referências quebradas: o backup não carrega arquivos (anexos, prints, imagens),
// então não pode apontar para eles. Prova no banco: nenhuma referência a arquivo que não exista.
// Requer banco novo, ALLOW_SIGNUP=false, DATABASE_URL (o mesmo do app), LB_UNSAFE_ALLOW_PRIVATE_NETWORK=true e o servidor
// de fixtures no ar (FIXTURE_URL, padrão http://127.0.0.1:4010). Nenhuma rede externa é usada.
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const FX = process.env.FIXTURE_URL || "http://127.0.0.1:4010";
const OWNER = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
const GUEST = { name: "Destino do backup", email: "destino-arquivos@exemplo.com", password: "senha-forte-123" };
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
test.describe.configure({ mode: "serial" });

const ip = () => `10.4.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const client = () => pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { origin: APP, "x-forwarded-for": ip() } });

type Row = Record<string, unknown>;
type Backup = Row & { items: Row[]; counts: Row; history: Row[] };

let owner: APIRequestContext, guest: APIRequestContext;
let db: ReturnType<typeof postgres>;
let ownerId = "", guestId = "";
let backup: Backup;
let fileIds: string[] = [];
let raw = "";

const exportJson = async () => {
  const r = await owner.get("/api/export?format=json");
  expect(r.status()).toBe(200);
  raw = await r.text();
  return JSON.parse(raw) as Backup;
};
const restore = async (req: APIRequestContext, data: unknown, mode: "merge" | "replace") => {
  const r = await req.post("/api/backup/restore", { data: { data, mode } });
  expect(r.status(), await r.text()).toBe(200);
  return (await r.json()) as Row & { items: number; skipped: number; semArquivos: number };
};
// Referências a arquivos (anexo, prints, imagens da ficha) cujo arquivo não existe.
const dangling = async (userId: string) => {
  const [a] = await db`select count(*)::int as n from items i, jsonb_array_elements(case when jsonb_typeof(i.details->'capture'->'screenshots') = 'array' then i.details->'capture'->'screenshots' else '[]'::jsonb end) s
                       where i.user_id = ${userId} and not exists (select 1 from files f where f.id::text = s->>'file_id')`;
  const [b] = await db`select count(*)::int as n from items i where i.user_id = ${userId} and i.file_id is not null and not exists (select 1 from files f where f.id = i.file_id)`;
  return (a.n as number) + (b.n as number);
};
const refsOf = async (userId: string) => {
  const [a] = await db`select count(*)::int as n from items i, jsonb_array_elements(case when jsonb_typeof(i.details->'capture'->'screenshots') = 'array' then i.details->'capture'->'screenshots' else '[]'::jsonb end) s where i.user_id = ${userId}`;
  const [b] = await db`select count(*)::int as n from items where user_id = ${userId} and file_id is not null`;
  return (a.n as number) + (b.n as number);
};

test.beforeAll(async () => {
  expect(process.env.DATABASE_URL, "defina DATABASE_URL (o mesmo do app)").toBeTruthy();
  db = postgres(process.env.DATABASE_URL as string, { max: 2, onnotice: () => {} });
  owner = await client();
  guest = await client();
  const st = await (await owner.get("/api/auth/status")).json();
  const r = st.hasUsers ? await owner.post("/api/auth/login", { data: OWNER }) : await owner.post("/api/auth/register", { data: OWNER });
  expect(r.ok(), await r.text()).toBeTruthy();
  ownerId = (await (await owner.get("/api/auth/me")).json()).user.id;
  const inv = await (await owner.post("/api/admin/invites", { data: { days: 1 } })).json();
  const g = await guest.post("/api/auth/register", { data: { ...GUEST, invite: inv.token } });
  expect(g.status(), await g.text()).toBe(201);
  guestId = (await (await guest.get("/api/auth/me")).json()).user.id;
});
test.afterAll(async () => { await db?.end(); });

test("0. semeia: anexo enviado, página com print da extensão, nota com imagem na ficha e um link comum", async () => {
  const up = await owner.post("/api/upload", { multipart: { file: { name: "relatorio.txt", mimeType: "text/plain", buffer: Buffer.from("texto do relatório ".repeat(30)) } } });
  expect(up.status(), await up.text()).toBe(201);
  const cap = await owner.post("/api/capture", { data: { url: `${FX}/tool`, title: "Página capturada", screenshot: PNG, selection: "trecho destacado" } });
  expect(cap.status(), await cap.text()).toBe(201);
  const nota = await (await owner.post("/api/items", { data: { kind: "note", title: "Nota com imagem", text: "texto da nota" } })).json();
  const noteId = nota.created[0].id as string;
  const [f] = await db`insert into files (user_id, name, mime, size, data) values (${ownerId}, 'img.png', 'image/png', 70, ${Buffer.from(PNG.split(",")[1], "base64")}) returning id::text as id`;
  await db`insert into item_images (item_id, user_id, file_id, sha256, kind, origin) values (${noteId}, ${ownerId}, ${f.id}, 'sha-backup-arquivos', 'print', 'manual')`;
  expect((await owner.post("/api/items", { data: { url: `${FX}/docs` } })).status()).toBe(201);
  fileIds = (await db`select id::text as id from files where user_id = ${ownerId}`).map((r) => r.id as string);
  expect(fileIds.length).toBe(3);
  expect(await refsOf(ownerId)).toBe(2); // anexo + print (a imagem da ficha fica em item_images)
  expect(await dangling(ownerId)).toBe(0);
});

test("1. o backup JSON não referencia nenhum arquivo: sem file_id, sem prints, sem id de arquivo no texto, com o aviso do que ficou de fora", async () => {
  backup = await exportJson();
  expect(backup.counts).toMatchObject({ items: 4, files_omitted: 3 });
  for (const i of backup.items) {
    expect(i.file_id, `file_id de ${i.title}`).toBeNull();
    const shots = ((i.details as Row)?.capture as Row | undefined)?.screenshots;
    expect(Array.isArray(shots) ? shots.length : 0).toBe(0);
  }
  expect(backup.items.filter((i) => i.files_omitted).map((i) => [i.title, i.files_omitted]).sort()).toEqual([["Nota com imagem", 1], ["Página capturada", 1], ["relatorio", 1]].sort());
  expect(backup.items.find((i) => i.url && String(i.url).endsWith("/docs"))!.files_omitted).toBeUndefined();
  for (const id of fileIds) expect(raw.includes(id), `o backup cita o arquivo ${id}`).toBe(false);
  expect(String(backup.note)).toMatch(/arquivos, prints e imagens não são incluídos/);
  // O texto e as anotações continuam.
  expect(backup.items.find((i) => i.title === "Página capturada")!.url).toBe(`${FX}/tool`);
});

test("2. restaurar em outra conta: os itens voltam sem arquivo, o aviso conta 3, e nada fica apontando para arquivo inexistente", async () => {
  const r = await restore(guest, backup, "merge");
  expect(r).toMatchObject({ items: 4, skipped: 0, semArquivos: 3 });
  expect(await refsOf(guestId)).toBe(0);
  expect(await dangling(guestId)).toBe(0);
  expect((await db`select count(*)::int as n from files where user_id = ${guestId}`)[0].n).toBe(0);
  const list = (await (await guest.get("/api/items?limit=50")).json()).items as Row[];
  expect(list.length).toBe(4);
  expect(list.every((i) => !i.file_id)).toBe(true);
  const cap = list.find((i) => i.title === "Página capturada")!;
  const detail = await (await guest.get(`/api/items/${cap.id}`)).json();
  expect(((detail.item.details as Row).capture as Row).screenshots).toEqual([]);
  // Repetir a mesclagem não acrescenta nada nem quebra nada.
  expect(await restore(guest, backup, "merge")).toMatchObject({ items: 0, skipped: 4, semArquivos: 0 });
  expect(await dangling(guestId)).toBe(0);
});

test("3. backup antigo (com file_id e prints de outra conta) é neutralizado na restauração", async () => {
  const legacy = JSON.parse(JSON.stringify(backup)) as Backup;
  const [anexo] = await db`select id::text as id from files where user_id = ${ownerId} and name = 'relatorio.txt'`;
  const [shot] = await db`select details->'capture'->'screenshots'->0->>'file_id' as id from items where user_id = ${ownerId} and details->'capture'->'screenshots'->0 is not null`;
  expect(anexo.id && shot.id).toBeTruthy();
  for (const i of legacy.items) {
    delete i.files_omitted;
    if (i.title === "relatorio") i.file_id = anexo.id;
    if (i.title === "Página capturada") (i.details as Row).capture = { ...((i.details as Row).capture as Row), screenshots: [{ file_id: shot.id, at: new Date().toISOString() }] };
  }
  legacy.history = [{ item_id: legacy.items[0].id, reason: "captura", snapshot: { title: "x", details: { capture: { screenshots: [{ file_id: shot.id }] } } }, created_at: new Date().toISOString() }];
  const r = await restore(guest, legacy, "replace");
  expect(r.semArquivos).toBe(2);
  expect(await refsOf(guestId)).toBe(0);
  expect(await dangling(guestId)).toBe(0);
  expect((await guest.get(`/api/files/${anexo.id}`)).status()).toBe(404);
  expect((await guest.get(`/api/files/${shot.id}`)).status()).toBe(404);
  const snaps = await db`select snapshot from item_history where user_id = ${guestId}`;
  expect(JSON.stringify(snaps)).not.toContain(shot.id as string);
});

test("4. substituir na própria conta: o que foi para a Lixeira leva os arquivos, os itens restaurados não dependem deles", async () => {
  const r = await restore(owner, backup, "replace");
  expect(r).toMatchObject({ items: 4, semArquivos: 3 });
  const antes = (await db`select count(*)::int as n from files where user_id = ${ownerId}`)[0].n;
  expect(antes).toBe(3); // os arquivos dos itens antigos ficam na Lixeira, até a pessoa decidir
  const p = await owner.post("/api/trash/purge", { data: { all: true, confirm: true } });
  expect(await p.json()).toMatchObject({ items: 4, files: 3 });
  expect((await db`select count(*)::int as n from files where user_id = ${ownerId}`)[0].n).toBe(0);
  expect(await dangling(ownerId)).toBe(0);
  const list = (await (await owner.get("/api/items?limit=50")).json()).items as Row[];
  expect(list.length).toBe(4);
  for (const title of ["Nota com imagem", "Página capturada", "relatorio"]) expect(list.some((i) => i.title === title), title).toBe(true);
});

test("5. tela: o aviso de Configurações diz o que o backup não inclui e o resultado avisa quantas referências voltaram sem arquivo", async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: APP, storageState: await guest.storageState(), locale: "pt-BR" });
  const page = await ctx.newPage();
  try {
    await restore(guest, { ...backup, items: [] }, "replace"); // conta de destino sem itens vivos: a mesclagem pela tela insere os 4
    await page.goto("/configuracoes#dados");
    await expect(page.getByText(/não inclui chaves de API, arquivos, prints nem imagens/)).toBeVisible();
    await page.locator('input[type="file"][accept=".json"]').setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)) });
    await expect(page.getByText(/3 referências voltaram sem o arquivo, print ou imagem original: o backup não carrega arquivos/)).toBeVisible();
    await expect(page.getByText(/Restaurado: 4 referências \(0 já existiam\)/)).toBeVisible();
    expect(await dangling(guestId)).toBe(0);
  } finally { await ctx.close(); }
});
