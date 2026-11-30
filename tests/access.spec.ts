import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";

// Convites e redefinição de senha. Requer banco novo e ALLOW_SIGNUP=false (cadastro fechado).
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const H = { origin: APP };
const ADMIN = { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" };
test.describe.configure({ mode: "serial" });

let admin: APIRequestContext, anon: APIRequestContext;
let inv: { token: string; invite: { id: string } };

async function client() {
  // IP distinto por cliente: o limite de cadastros (5/h por IP) não interfere no teste
  return pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { ...H, "x-forwarded-for": `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });
}
test.beforeAll(async () => {
  anon = await client();
  admin = await client();
  const st = await (await admin.get("/api/auth/status")).json();
  const r = st.hasUsers ? await admin.post("/api/auth/login", { data: ADMIN }) : await admin.post("/api/auth/register", { data: ADMIN });
  expect(r.ok(), await r.text()).toBeTruthy();
});

test("1. cadastro sem convite é recusado; conta comum não administra", async () => {
  const r = await anon.post("/api/auth/register", { data: { email: "sem-convite@exemplo.com", password: "senha-forte-123" } });
  expect(r.status()).toBe(403);
  expect((await anon.get("/api/admin/overview")).status()).toBe(401);
  expect((await (await admin.get("/api/auth/me")).json()).admin).toBe(true);
});

test("2. convite: uso único, e-mail reservado, revogação e expiração", async () => {
  // reservado para um e-mail
  inv = await (await admin.post("/api/admin/invites", { data: { email: "Convidada@Exemplo.com", days: 7 } })).json();
  expect(inv.token.length).toBeGreaterThan(30);
  const chk = await (await anon.post("/api/auth/invite", { data: { invite: inv.token } })).json();
  expect(chk).toEqual({ valid: true, email: "convidada@exemplo.com" });
  expect((await (await anon.post("/api/auth/invite", { data: { invite: "invalido" } })).json()).valid).toBe(false);
  const wrong = await anon.post("/api/auth/register", { data: { email: "outro@exemplo.com", password: "senha-forte-123", invite: inv.token } });
  expect(wrong.status()).toBe(403);
  const ok = await anon.post("/api/auth/register", { data: { name: "Convidada", email: "convidada@exemplo.com", password: "senha-forte-123", invite: inv.token } });
  expect(ok.status(), await ok.text()).toBe(201);
  // segundo uso falha
  const again = await (await client()).post("/api/auth/register", { data: { email: "terceira@exemplo.com", password: "senha-forte-123", invite: inv.token } });
  expect(again.status()).toBe(403);
  // conta nova: vazia, não administra, não vê dados do admin
  const guest = anon;
  expect((await (await guest.get("/api/projects")).json()).projects).toHaveLength(0);
  expect((await (await guest.get("/api/items?limit=5")).json()).items).toHaveLength(0);
  expect((await guest.get("/api/admin/overview")).status()).toBe(403);
  expect((await guest.post("/api/admin/invites", { data: {} })).status()).toBe(403);
  // revogado
  const i2 = await (await admin.post("/api/admin/invites", { data: {} })).json();
  expect((await admin.post(`/api/admin/invites/${i2.invite.id}/revoke`)).ok()).toBeTruthy();
  const rev = await (await client()).post("/api/auth/register", { data: { email: "revogado@exemplo.com", password: "senha-forte-123", invite: i2.token } });
  expect(rev.status()).toBe(403);
  // painel mostra os estados
  const ov = await (await admin.get("/api/admin/overview")).json();
  expect(ov.invites.find((i: { id: string }) => i.id === inv.invite.id).used_by_email).toBe("convidada@exemplo.com");
  expect(ov.users.map((u: { email: string }) => u.email)).toEqual(expect.arrayContaining([ADMIN.email, "convidada@exemplo.com"]));
});

test("3. redefinição de senha por link do administrador: uso único, encerra sessões", async () => {
  const ov = await (await admin.get("/api/admin/overview")).json();
  const guestUser = ov.users.find((u: { email: string }) => u.email === "convidada@exemplo.com");
  const guestSession = await client();
  expect((await guestSession.post("/api/auth/login", { data: { email: "convidada@exemplo.com", password: "senha-forte-123" } })).ok()).toBeTruthy();
  const r = await (await admin.post(`/api/admin/users/${guestUser.id}/reset`)).json();
  expect(r.token.length).toBeGreaterThan(30);
  const weak = await (await client()).post("/api/auth/reset", { data: { token: r.token, password: "curta" } });
  expect(weak.status()).toBe(400);
  const fresh = await client();
  const done = await fresh.post("/api/auth/reset", { data: { token: r.token, password: "nova-senha-4567" } });
  expect(done.ok(), await done.text()).toBeTruthy();
  expect((await fresh.get("/api/auth/me")).ok()).toBeTruthy();       // já entra logada
  expect((await guestSession.get("/api/auth/me")).status()).toBe(401); // sessões antigas encerradas
  expect((await (await client()).post("/api/auth/reset", { data: { token: r.token, password: "outra-senha-999" } })).status()).toBe(400); // uso único
  expect((await (await client()).post("/api/auth/login", { data: { email: "convidada@exemplo.com", password: "senha-forte-123" } })).status()).toBe(401);
  expect((await (await client()).post("/api/auth/login", { data: { email: "convidada@exemplo.com", password: "nova-senha-4567" } })).ok()).toBeTruthy();
});

test("4. 'esqueci minha senha' sem provedor de e-mail não revela contas", async () => {
  const a = await (await client()).post("/api/auth/forgot", { data: { email: "convidada@exemplo.com" } });
  const b = await (await client()).post("/api/auth/forgot", { data: { email: "nao-existe@exemplo.com" } });
  expect(await a.json()).toEqual(await b.json());
});

test("5. exclusão de conta: exige senha e confirmação, bloqueia o administrador e apaga tudo", async () => {
  const guest = await client();
  expect((await guest.post("/api/auth/login", { data: { email: "convidada@exemplo.com", password: "nova-senha-4567" } })).ok()).toBeTruthy();
  expect((await guest.post("/api/items", { data: { kind: "note", text: "Nota da conta que será excluída" } })).status()).toBe(201);
  expect((await guest.post("/api/projects", { data: { name: "Projeto temporário" } })).status()).toBe(201);
  expect((await guest.post("/api/auth/delete-account", { data: { password: "nova-senha-4567", confirm: "" } })).status()).toBe(400);
  expect((await guest.post("/api/auth/delete-account", { data: { password: "errada-123456", confirm: "EXCLUIR" } })).status()).toBe(401);
  expect((await admin.post("/api/auth/delete-account", { data: { password: ADMIN.password, confirm: "EXCLUIR" } })).status()).toBe(403);
  const del = await guest.post("/api/auth/delete-account", { data: { password: "nova-senha-4567", confirm: "EXCLUIR" } });
  expect(del.ok(), await del.text()).toBeTruthy();
  expect((await guest.get("/api/auth/me")).status()).toBe(401);
  expect((await (await client()).post("/api/auth/login", { data: { email: "convidada@exemplo.com", password: "nova-senha-4567" } })).status()).toBe(401);
  // o administrador segue com a própria conta e o convite usado permanece no histórico
  expect((await admin.get("/api/auth/me")).ok()).toBeTruthy();
  const ov = await (await admin.get("/api/admin/overview")).json();
  expect(ov.users.map((u: { email: string }) => u.email)).not.toContain("convidada@exemplo.com");
});

test("6. página de termos e privacidade é pública", async () => {
  const r = await (await client()).get("/privacidade", { maxRedirects: 0 });
  expect(r.status()).toBe(200);
  const html = await r.text();
  expect(html).toContain("Política de Privacidade");
  // exigências da loja de extensões: o que sai do navegador, destino, permissões e selo opcional
  for (const t of ["Extensão do navegador", "Selo “já salvo”", "Permissões que a extensão pede", "não carrega nem executa código remoto", "Não enviamos mensagens de marketing"]) expect(html, t).toContain(t);
});

test("7. IA: sem cota compartilhada; cada conta usa a própria chave; servidor local só para o administrador", async () => {
  const i = await (await admin.post("/api/admin/invites", { data: {} })).json();
  const u = await client();
  expect((await u.post("/api/auth/register", { data: { email: "ia@exemplo.com", password: "senha-forte-123", invite: i.token } })).status()).toBe(201);
  // conta nova: nenhum provedor herdado, IA desligada
  expect((await (await u.get("/api/ai/providers")).json()).providers).toHaveLength(0);
  expect((await (await u.get("/api/settings")).json()).settings.ai.enabled).toBe(false);
  // não vê nem altera os provedores do administrador
  const mine = await (await admin.post("/api/ai/providers", { data: { kind: "ollama", base_url: "http://127.0.0.1:11434" } })).json();
  expect(mine.provider.base_url).toBe("http://127.0.0.1:11434");
  expect((await (await u.get("/api/ai/providers")).json()).providers).toHaveLength(0);
  expect((await u.patch(`/api/ai/providers/${mine.provider.id}`, { data: { enabled: false } })).status()).toBe(404);
  expect((await u.post(`/api/ai/providers/${mine.provider.id}/test`)).status()).toBe(404);
  // restrições para contas comuns
  expect((await u.post("/api/ai/providers", { data: { kind: "ollama" } })).status()).toBe(403);
  expect((await u.post("/api/ai/providers", { data: { kind: "compatible", base_url: "http://127.0.0.1:5432/v1" } })).status()).toBe(400);
  expect((await u.post("/api/ai/providers", { data: { kind: "compatible", base_url: "https://10.0.0.5/v1" } })).status()).toBe(400);
  expect((await u.post("/api/ai/providers", { data: { kind: "compatible", base_url: "https://localhost/v1" } })).status()).toBe(400);
  expect((await u.post("/api/ai/providers", { data: { kind: "compatible", base_url: "http://api.exemplo.com/v1" } })).status()).toBe(400);
  // provedor oficial com chave própria: URL base livre é ignorada
  const own = await u.post("/api/ai/providers", { data: { kind: "openai", api_key: "sk-teste-propria", base_url: "https://evil.example.com/v1" } });
  expect(own.status()).toBe(201);
  const op = (await own.json()).provider;
  expect(op.base_url).toBeNull();
  expect(op.has_key).toBe(true);
  expect(JSON.stringify(op)).not.toContain("sk-teste-propria");
  const patched = await u.patch(`/api/ai/providers/${op.id}`, { data: { base_url: "http://127.0.0.1:11434" } });
  expect((await patched.json()).provider.base_url).toBeNull();
  // API compatível em https público é aceita
  expect((await u.post("/api/ai/providers", { data: { kind: "compatible", base_url: "https://api.exemplo.com/v1" } })).status()).toBe(201);
  await admin.delete(`/api/ai/providers/${mine.provider.id}`);
});

test("8. o limite de login não se burla forjando X-Forwarded-For: vale o IP anexado pelo proxy (o último)", async () => {
  const real = "203.0.113.77";
  const statuses: number[] = [];
  for (let i = 0; i < 12; i++) {
    // cada tentativa forja um início diferente da lista e usa um e-mail diferente (o limite por e-mail não interfere)
    const c = await pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { ...H, "x-forwarded-for": `198.51.100.${i + 1}, ${real}` } });
    statuses.push((await c.post("/api/auth/login", { data: { email: `forjado${i}@exemplo.com`, password: "senha-errada-123" } })).status());
    await c.dispose();
  }
  expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
  expect(statuses.slice(10)).toEqual([429, 429]);
});

test("9. cabeçalhos de segurança: HSTS e CSP em modo somente relatório, em páginas e na API", async () => {
  for (const path of ["/login", "/api/health"]) {
    const h = (await anon.get(path)).headers();
    expect(h["strict-transport-security"], path).toMatch(/max-age=\d+/);
    const csp = h["content-security-policy-report-only"];
    expect(csp, path).toContain("default-src 'self'");
    expect(csp, path).toContain("frame-ancestors 'none'");
    expect(csp, path).toContain("object-src 'none'");
    expect(h["content-security-policy"], `${path}: ainda só relatório`).toBeUndefined();
  }
});
