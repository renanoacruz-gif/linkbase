import { test, expect, request as pwRequest } from "@playwright/test";

// LinkBase Connect desligado (padrão de produção): nada novo responde e nenhuma permissão nova é concedida.
// Requer banco novo, ALLOW_SIGNUP=false e SEM LB_CONNECT_ENABLED.
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const V = "/api/v1";
const U = (p: string) => `https://exemplo-fechado.test${p}`;

test.describe.configure({ mode: "serial" });

test("Connect desligado: v1 responde 503 padronizado, permissões novas não são concedidas, captura legada intacta", async () => {
  const s = await pwRequest.newContext({ baseURL: APP, extraHTTPHeaders: { origin: APP } });
  const anon = await pwRequest.newContext({ baseURL: APP });
  expect((await s.post("/api/auth/register", { data: { name: "Renan", email: "renan@exemplo.com", password: "senha-forte-123" } })).status()).toBe(201);

  // só o que já existia é concedível
  for (const sc of ["links:read", "links:write", "library:search", "library:export", "categories:read", "tags:read"]) {
    const r = await s.post("/api/ext/tokens", { data: { name: "x", scopes: [sc] } });
    expect(r.status(), sc).toBe(400);
    expect((await r.json()).error).toContain("desativada");
  }
  const cap = await s.post("/api/ext/tokens", { data: { name: "extensão", scopes: ["captura"] } });
  expect(cap.status()).toBe(201);
  const tok = (await cap.json()).token as string;
  const h = { authorization: `Bearer ${tok}` };

  // sem token continua 401; com token, a v1 está desligada
  expect((await anon.get(`${V}/links`)).status()).toBe(401);
  // sem a permissão de leitura, o token de captura nem chega à rota; as que ele alcançaria encontram o gate fechado
  expect((await anon.get(`${V}/links`, { headers: h })).status()).toBe(403);
  const ig = await anon.get(`${V}/integrations`, { headers: h });
  expect(ig.status()).toBe(503);
  expect((await ig.json()).error.code).toBe("integration_disabled");
  expect((await anon.post(`${V}/links`, { headers: h, data: { url: U("/a") } })).status()).toBe(503);

  // captura da extensão e da central segue funcionando como antes
  expect((await anon.get("/api/ext/me", { headers: h })).status()).toBe(200);
  const sh = await anon.post("/api/capture/share", { headers: h, data: { url: U("/legado") } });
  expect(sh.status(), await sh.text()).toBe(201);
  expect((await s.get("/api/items?limit=5")).status()).toBe(200);

  // a tela de integrações consulta o catálogo pela sessão: informa que a API está desligada e não oferece permissões novas a conceder
  const cat = await (await s.get("/api/connect/catalog")).json();
  expect(cat.api_enabled).toBe(false);
  expect(cat.integrations.find((i: { id: string }) => i.id === "rest-api-v1")).toMatchObject({ enabled: false, state: "desativada" });
  expect((await anon.get("/api/connect/catalog")).status()).toBe(401);
});
