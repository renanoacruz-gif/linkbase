import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";
import postgres from "postgres";

// Retenção de arquivos: excluir só manda para a Lixeira; os bytes só saem do banco quando a pessoa confirma
// ("Excluir definitivamente" ou "Esvaziar Lixeira"). Prova no banco (files.data), não só na resposta da API.
// Requer banco novo, ALLOW_SIGNUP=false, DATABASE_URL (o mesmo do app), LB_UNSAFE_ALLOW_PRIVATE_NETWORK=true
// e o servidor de fixtures no ar (FIXTURE_URL, padrão http://127.0.0.1:4010). Nenhuma rede externa é usada.
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const FX = process.env.FIXTURE_URL || "http://127.0.0.1:4010";
const OWNER = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
const GUEST = { name: "Outra pessoa", email: "outra-retencao@exemplo.com", password: "senha-forte-123" };
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
test.describe.configure({ mode: "serial" });

const ip = () => `10.3.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const client = () => pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { origin: APP, "x-forwarded-for": ip() } });

type Row = Record<string, unknown>;
type Seed = { upload: string; shot: string; image: string; files: { upload: string; shot: string; image: string } };

let owner: APIRequestContext, guest: APIRequestContext;
let db: ReturnType<typeof postgres>;
let ownerId = "";
let n = 0;

const filesInDb = async () => (await db`select id::text as id, size from files where user_id = ${ownerId}`) as unknown as { id: string; size: number }[];
const hasFile = async (id: string) => (await db`select 1 from files where id = ${id}`).length === 1;
const trash = async () => (await (await owner.get("/api/trash")).json()) as { items: Row[]; total: number; files: number; bytes: number };
const purge = (req: APIRequestContext, body: unknown) => req.post("/api/trash/purge", { data: body });
const del = async (id: string) => expect((await owner.delete(`/api/items/${id}`)).status()).toBe(200);

// Três origens de arquivo: anexo enviado (items.file_id), print da extensão (details.capture.screenshots) e imagem da ficha (item_images).
async function seed(label: string): Promise<Seed> {
  n++;
  const up = await owner.post("/api/upload", { multipart: { file: { name: `${label}-${n}.txt`, mimeType: "text/plain", buffer: Buffer.from(`conteúdo do anexo ${label} ${n} `.repeat(40)) } } });
  expect(up.status(), await up.text()).toBe(201);
  const upload = (await up.json()).created[0].id as string;
  const cap = await owner.post("/api/capture", { data: { url: `${FX}/tool?r=${label}${n}`, title: `Captura ${label} ${n}`, screenshot: PNG } });
  expect(cap.status(), await cap.text()).toBe(201);
  const shot = (await cap.json()).item.id as string;
  const nota = await owner.post("/api/items", { data: { kind: "note", title: `Ficha com imagem ${label} ${n}`, text: "nota com imagem" } });
  expect(nota.status(), await nota.text()).toBe(201);
  const image = (await nota.json()).created[0].id as string;
  const [f] = await db`insert into files (user_id, name, mime, size, data) values (${ownerId}, ${`img-${label}-${n}.png`}, 'image/png', 70, ${Buffer.from(PNG.split(",")[1], "base64")}) returning id::text as id`;
  await db`insert into item_images (item_id, user_id, file_id, sha256, kind, origin) values (${image}, ${ownerId}, ${f.id}, ${`sha-${label}-${n}`}, 'print', 'manual')`;
  const [a] = await db`select file_id::text as id from items where id = ${upload}`;
  const [b] = await db`select details->'capture'->'screenshots'->0->>'file_id' as id from items where id = ${shot}`;
  expect(a.id && b.id, "o anexo e o print precisam ter virado arquivos no banco").toBeTruthy();
  return { upload, shot, image, files: { upload: a.id, shot: b.id, image: f.id } };
}

test.beforeAll(async () => {
  expect(process.env.DATABASE_URL, "defina DATABASE_URL (o mesmo do app) para provar no banco que os bytes saíram").toBeTruthy();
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
});
test.afterAll(async () => { await db?.end(); });

let s: Seed;
let live = "";

test("0. três origens de arquivo ficam gravadas no banco e abrem pela API", async () => {
  s = await seed("a");
  const files = await filesInDb();
  expect(files.map((f) => f.id).sort()).toEqual([s.files.upload, s.files.shot, s.files.image].sort());
  for (const id of Object.values(s.files)) expect((await owner.get(`/api/files/${id}`)).status()).toBe(200);
  const nl = await owner.post("/api/items", { data: { kind: "note", title: "Nota viva", text: "não pode ser tocada pela Lixeira" } });
  live = (await nl.json()).created[0].id;
});

test("1. excluir só manda para a Lixeira: os bytes continuam no banco e a Lixeira conta os arquivos", async () => {
  for (const id of [s.upload, s.shot, s.image]) await del(id);
  expect((await filesInDb()).length).toBe(3);
  const t = await trash();
  expect(t.total).toBe(3);
  expect(t.files).toBe(3);
  expect(t.bytes).toBe((await filesInDb()).reduce((a, f) => a + Number(f.size), 0));
  expect(t.items.every((i) => Number(i.files) === 1)).toBe(true);
});

test("2. sem confirmação explícita nada é apagado (nem com formato parecido)", async () => {
  for (const body of [{ all: true }, { ids: [s.upload] }, { ids: [s.upload], confirm: "true" }, { ids: [s.upload], confirm: 1 }, { ids: [s.upload], confirm: false }, { confirm: true }, { ids: [], confirm: true }, { all: "true", confirm: true }]) {
    const r = await purge(owner, body);
    expect(r.status(), JSON.stringify(body)).toBe(400);
  }
  expect((await filesInDb()).length).toBe(3);
  expect((await trash()).total).toBe(3);
});

test("3. a Lixeira só remove o que já está nela, e só do dono", async () => {
  const r1 = await purge(owner, { ids: [live], confirm: true });
  expect(r1.status()).toBe(200);
  expect(await r1.json()).toEqual({ items: 0, files: 0, bytes: 0 });
  expect((await (await owner.get(`/api/items/${live}`)).json()).item.title).toBe("Nota viva");
  const r2 = await purge(guest, { ids: [s.upload, s.shot, s.image], confirm: true });
  expect(r2.status()).toBe(200);
  expect(await r2.json()).toEqual({ items: 0, files: 0, bytes: 0 });
  expect((await purge(guest, { all: true, confirm: true })).status()).toBe(200);
  expect((await filesInDb()).length).toBe(3);
  expect((await trash()).total).toBe(3);
});

test("4. excluir definitivamente um item apaga o item e só os arquivos dele", async () => {
  const before = (await filesInDb()).find((f) => f.id === s.files.upload)!;
  const r = await purge(owner, { ids: [s.upload], confirm: true });
  expect(r.status(), await r.text()).toBe(200);
  expect(await r.json()).toEqual({ items: 1, files: 1, bytes: Number(before.size) });
  expect(await hasFile(s.files.upload)).toBe(false);
  expect((await owner.get(`/api/files/${s.files.upload}`)).status()).toBe(404);
  expect(await hasFile(s.files.shot)).toBe(true);
  expect(await hasFile(s.files.image)).toBe(true);
  expect((await trash()).total).toBe(2);
});

test("5. um arquivo ainda usado por outro item vivo não é apagado", async () => {
  await db`update items set file_id = ${s.files.shot} where id = ${live}`;
  const r = await purge(owner, { ids: [s.shot], confirm: true });
  expect(await r.json()).toMatchObject({ items: 1, files: 0 });
  expect(await hasFile(s.files.shot)).toBe(true);
  expect((await owner.get(`/api/files/${s.files.shot}`)).status()).toBe(200);
  await db`update items set file_id = null where id = ${live}`;
  await db`delete from files where id = ${s.files.shot}`;
});

test("6. esvaziar a Lixeira apaga tudo o que restou (inclusive a imagem da ficha) e preserva os itens vivos", async () => {
  const r = await purge(owner, { all: true, confirm: true });
  expect(await r.json()).toMatchObject({ items: 1, files: 1 });
  expect(await hasFile(s.files.image)).toBe(false);
  expect((await trash()).total).toBe(0);
  expect((await filesInDb()).length).toBe(0);
  expect((await owner.get(`/api/items/${live}`)).status()).toBe(200);
});

test("7. restaurar tira da Lixeira: o que foi restaurado não é removido depois", async () => {
  const x = await seed("r");
  await del(x.upload);
  expect((await owner.post(`/api/items/${x.upload}/restore`)).status()).toBe(200);
  const r = await purge(owner, { all: true, confirm: true });
  expect(r.status()).toBe(200);
  expect(await r.json()).toMatchObject({ items: 0 });
  expect(await hasFile(x.files.upload)).toBe(true);
  for (const id of [x.upload, x.shot, x.image]) await del(id);
  expect(await (await purge(owner, { all: true, confirm: true })).json()).toMatchObject({ items: 3, files: 3 });
  expect((await filesInDb()).length).toBe(0);
});

test("8. tela: cancelar não apaga; confirmar apaga o item e os arquivos; esvaziar pede confirmação", async ({ browser }) => {
  const x = await seed("ui1");
  const y = await seed("ui2");
  for (const id of [x.upload, x.shot, x.image, y.upload, y.shot, y.image]) await del(id);
  const ctx = await browser.newContext({ baseURL: APP, storageState: await owner.storageState(), locale: "pt-BR" });
  const page = await ctx.newPage();
  try {
    await page.goto("/lixeira");
    await expect(page.getByRole("heading", { name: "Lixeira" })).toBeVisible();
    await expect(page.getByText(/O LinkBase não apaga nada da Lixeira sozinho/)).toBeVisible();
    const row = page.locator(".irow", { hasText: `Captura ui1 ${n - 1}` });
    await expect(row.getByText(/1 arquivo, print ou imagem/)).toBeVisible();

    // Cancelar: nada sai do banco.
    await row.getByRole("button", { name: "Excluir definitivamente" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByText(/Não dá para desfazer/)).toBeVisible();
    await dlg.getByRole("button", { name: "Cancelar" }).click();
    await expect(dlg).toBeHidden();
    expect(await hasFile(x.files.shot)).toBe(true);
    await expect(row).toBeVisible();

    // Confirmar: some o item e os bytes dele; o outro item da Lixeira e seus arquivos continuam.
    await row.getByRole("button", { name: "Excluir definitivamente" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Excluir definitivamente" }).click();
    await expect(row).toBeHidden();
    await expect.poll(() => hasFile(x.files.shot)).toBe(false);
    expect(await hasFile(y.files.shot)).toBe(true);

    // Esvaziar: cancelar mantém, confirmar apaga o resto.
    await page.getByRole("button", { name: "Esvaziar Lixeira" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Cancelar" }).click();
    expect(await hasFile(y.files.upload)).toBe(true);
    await page.getByRole("button", { name: "Esvaziar Lixeira" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Esvaziar Lixeira" }).click();
    await expect(page.getByText("A Lixeira está vazia.")).toBeVisible();
    await expect.poll(async () => (await filesInDb()).length).toBe(0);

    // O texto de privacidade descreve o que acontece.
    await page.goto("/privacidade");
    await expect(page.getByText(/nada é apagado automaticamente/)).toBeVisible();
  } finally { await ctx.close(); }
});

// Histórico: a mesclagem guarda o item inteiro em item_history (to_jsonb(items): file_id e details.capture.screenshots), e um print
// trocado por nova captura só sobrevive ali. Arquivo citado pelo histórico de um item que fica não pode ser apagado pela purga.
const SNAPSHOT = "to_jsonb(items) - 'embedding' - 'search_doc' - 'content_text'"; // igual ao de POST /api/duplicates/merge

test("9. arquivo citado só pelo histórico de um item vivo (anexo e print trocado) não é apagado na purga; o resto é", async () => {
  const x = await seed("h");
  const nl = await owner.post("/api/items", { data: { kind: "note", title: "Nota viva com histórico", text: "guarda o histórico" } });
  const keeper = (await nl.json()).created[0].id as string;
  // Mesmo formato da mesclagem: o snapshot do item (com file_id e prints) preso ao histórico de outro item, que continua vivo.
  await db.unsafe(`insert into item_history (item_id, user_id, reason, snapshot) select $1::uuid, user_id, 'mesclado_em:teste', ${SNAPSHOT} from items where id = any($2::uuid[])`, [keeper, [x.upload, x.shot]]);
  const hist = (await db`select snapshot::text as s from item_history where item_id = ${keeper}`).map((r) => r.s as string).join("|");
  expect(hist).toContain(x.files.upload); // anexo: file_id no snapshot
  expect(hist).toContain(x.files.shot); // print: details.capture.screenshots no snapshot
  for (const id of [x.upload, x.shot, x.image]) await del(id);
  const r = await purge(owner, { all: true, confirm: true });
  expect(r.status(), await r.text()).toBe(200);
  expect(await r.json()).toMatchObject({ items: 3, files: 1 }); // só a imagem da ficha, que nenhum histórico cita
  expect(await hasFile(x.files.upload)).toBe(true);
  expect(await hasFile(x.files.shot)).toBe(true);
  expect(await hasFile(x.files.image)).toBe(false);
  expect((await owner.get(`/api/files/${x.files.upload}`)).status()).toBe(200);
  expect((await owner.get(`/api/files/${x.files.shot}`)).status()).toBe(200);
  // Sem a menção no histórico, os mesmos arquivos deixam de ter dono e a purga seguinte não é bloqueada por eles: limpeza do teste.
  await db`delete from item_history where item_id = ${keeper}`;
  await db`delete from files where id = any(${[x.files.upload, x.files.shot]})`;
  await del(keeper);
  expect((await purge(owner, { all: true, confirm: true })).status()).toBe(200);
  expect((await filesInDb()).length).toBe(0);
});

test("10. o histórico do próprio item removido (mesclagem real) não protege o arquivo dele: sai junto com o item", async () => {
  const x = await seed("m");
  const nl = await owner.post("/api/items", { data: { kind: "note", title: "Item que fica na mesclagem", text: "keep" } });
  const keep = (await nl.json()).created[0].id as string;
  const m = await owner.post("/api/duplicates/merge", { data: { keep, remove: x.shot } });
  expect(m.status(), await m.text()).toBe(200);
  const hist = (await db`select snapshot::text as s from item_history where item_id = ${x.shot}`).map((r) => r.s as string).join("|");
  expect(hist).toContain(x.files.shot); // a mesclagem de verdade guardou o print no histórico do item mesclado
  for (const id of [x.upload, x.image]) await del(id);
  const r = await purge(owner, { all: true, confirm: true });
  expect(await r.json()).toMatchObject({ items: 3, files: 3 }); // o item mesclado já estava na Lixeira; histórico e arquivo saem com ele
  expect(await hasFile(x.files.shot)).toBe(false);
  await del(keep);
  await purge(owner, { all: true, confirm: true });
  expect((await filesInDb()).length).toBe(0);
});

test("11. print que sai dos 3 mais recentes por nova captura: apagado se ninguém o cita; mantido se um snapshot do histórico o cita", async () => {
  const shotsOf = async (id: string) => (await db`select s.v->>'file_id' as id from items i, jsonb_array_elements(i.details->'capture'->'screenshots') with ordinality s(v, o) where i.id = ${id} order by s.o`).map((r) => r.id as string);
  const capture = async (url: string) => {
    const r = await owner.post("/api/capture", { data: { url, title: "Prints trocados", screenshot: PNG } });
    expect(r.status(), await r.text()).toBe(201);
    return (await r.json()).item.id as string;
  };
  const rodada = async (label: string, citar: boolean) => {
    n++;
    const url = `${FX}/tool?r=${label}${n}`;
    let id = "";
    for (let i = 0; i < 3; i++) id = await capture(url);
    const antes = await shotsOf(id);
    expect(antes.length).toBe(3);
    const velho = antes[2]; // o mais antigo: o próximo print o empurra para fora dos 3 mais recentes
    if (citar) await db.unsafe(`insert into item_history (item_id, user_id, reason, snapshot) select id, user_id, 'mesclado_em:teste', ${SNAPSHOT} from items where id = $1::uuid`, [id]);
    await capture(url);
    const depois = await shotsOf(id);
    expect(depois.length).toBe(3); // a regra dos 3 mais recentes não mudou
    expect(depois).not.toContain(velho);
    expect(depois).toEqual([depois[0], antes[0], antes[1]]);
    return { id, velho };
  };
  const solto = await rodada("sem-historico", false);
  expect(await hasFile(solto.velho), "print substituído e sem citação deve continuar sendo apagado").toBe(false);
  const citado = await rodada("com-historico", true);
  expect(await hasFile(citado.velho), "print substituído mas citado num snapshot não pode ser apagado").toBe(true);
  expect((await owner.get(`/api/files/${citado.velho}`)).status()).toBe(200);
  // Limpeza: sem o snapshot, o print citado é um arquivo solto; os itens vão para a Lixeira e saem pela purga.
  await db`delete from item_history where item_id = any(${[solto.id, citado.id]})`;
  await db`delete from files where id = ${citado.velho}`;
  await del(solto.id);
  await del(citado.id);
  expect((await purge(owner, { all: true, confirm: true })).status()).toBe(200);
  expect((await filesInDb()).length).toBe(0);
});

// Print que só o histórico do próprio item cita (trocado por nova captura e preservado pelo snapshot da mesclagem): ao purgar o item,
// ele não pode ficar órfão em files (continuaria contando na cota até a conta ser excluída).
async function printSoNoHistorico(label: string) {
  n++;
  const url = `${FX}/tool?r=${label}${n}`;
  const capture = async () => {
    const r = await owner.post("/api/capture", { data: { url, title: `Print só no histórico ${label} ${n}`, screenshot: PNG } });
    expect(r.status(), await r.text()).toBe(201);
    return (await r.json()).item.id as string;
  };
  let id = "";
  for (let i = 0; i < 3; i++) id = await capture();
  const shots = async () => (await db`select s.v->>'file_id' as id from items i, jsonb_array_elements(i.details->'capture'->'screenshots') with ordinality s(v, o) where i.id = ${id} order by s.o`).map((r) => r.id as string);
  const velho = (await shots())[2];
  await db.unsafe(`insert into item_history (item_id, user_id, reason, snapshot) select id, user_id, 'mesclado_em:teste', ${SNAPSHOT} from items where id = $1::uuid`, [id]);
  await capture(); // o 4º print empurra o mais antigo para fora dos 3 recentes; o snapshot ainda o cita
  expect(await shots()).not.toContain(velho);
  expect(await hasFile(velho), "o print citado pelo histórico sobrevive à troca (ECC-F3-019)").toBe(true);
  return { id, velho };
}

test("12. excluir definitivamente um item leva o print que só o histórico dele cita: sai do banco e /api/files responde 404", async () => {
  const a = await printSoNoHistorico("solto-a");
  const b = await printSoNoHistorico("solto-b"); // outro item na Lixeira, que não deve ser tocado por esta purga
  await del(a.id);
  await del(b.id);
  const r = await purge(owner, { ids: [a.id], confirm: true });
  expect(r.status(), await r.text()).toBe(200);
  expect(await hasFile(a.velho), "print órfão depois da purga do item").toBe(false);
  expect((await owner.get(`/api/files/${a.velho}`)).status()).toBe(404);
  expect(await hasFile(b.velho)).toBe(true); // o item b segue na Lixeira com o histórico dele
  expect((await purge(owner, { all: true, confirm: true })).status()).toBe(200);
  expect(await hasFile(b.velho)).toBe(false);
  expect((await filesInDb()).length).toBe(0);
});

test("13. esvaziar a Lixeira leva os prints que só o histórico dos itens cita", async () => {
  const a = await printSoNoHistorico("vazia-a");
  const b = await printSoNoHistorico("vazia-b");
  await del(a.id);
  await del(b.id);
  const t = await trash();
  const r = await purge(owner, { all: true, confirm: true });
  expect(r.status(), await r.text()).toBe(200);
  for (const x of [a, b]) {
    expect(await hasFile(x.velho), "print órfão depois de esvaziar a Lixeira").toBe(false);
    expect((await owner.get(`/api/files/${x.velho}`)).status()).toBe(404);
  }
  expect(t.files, "a tela de confirmação já conta os arquivos que só o histórico cita").toBeGreaterThanOrEqual(8); // 3 prints + 1 do histórico, por item
  expect((await filesInDb()).length).toBe(0);
  expect((await db`select count(*)::int as n from item_history where user_id = ${ownerId}`)[0].n).toBe(0);
});

test("14. o histórico de um item que fica continua protegendo o print mesmo se o item purgado também o citava", async () => {
  const a = await printSoNoHistorico("protegido");
  // Um item vivo cita o mesmo print no próprio histórico: o print não pode sair com a purga do item a.
  const nl = await owner.post("/api/items", { data: { kind: "note", title: "Nota viva que cita o print", text: "histórico alheio" } });
  const keeper = (await nl.json()).created[0].id as string;
  await db`insert into item_history (item_id, user_id, reason, snapshot) values (${keeper}, ${ownerId}, 'mesclado_em:teste', ${db.json({ details: { capture: { screenshots: [{ file_id: a.velho }] } } })})`;
  await del(a.id);
  expect((await purge(owner, { all: true, confirm: true })).status()).toBe(200);
  expect(await hasFile(a.velho)).toBe(true);
  expect((await owner.get(`/api/files/${a.velho}`)).status()).toBe(200);
  // Limpeza do teste.
  await db`delete from item_history where item_id = ${keeper}`;
  await db`delete from files where id = ${a.velho}`;
  await del(keeper);
  expect((await purge(owner, { all: true, confirm: true })).status()).toBe(200);
  expect((await filesInDb()).length).toBe(0);
});
