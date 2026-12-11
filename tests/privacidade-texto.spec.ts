import { test, expect } from "@playwright/test";

// Texto público de privacidade: o servidor não contorna login, e a extensão lê no navegador (inclusive páginas logadas)
// e envia o texto e o print ao servidor. Páginas públicas: não precisam de conta nem de banco.
const APP = process.env.BASE_URL || "http://127.0.0.1:3000";
const OLD = /não contorna login, bloqueios( anti-robô)? ou páginas privadas/;

for (const path of ["/conheca", "/privacidade"]) {
  test(`${path}: diz que o servidor não contorna login e que a extensão lê páginas logadas e envia texto e print`, async ({ request }) => {
    const r = await request.get(`${APP}${path}`);
    expect(r.status()).toBe(200);
    const html = (await r.text()).replace(/<[^>]+>/g, " ").replace(/&[a-z]+;|&#\d+;/g, " ").replace(/\s+/g, " ");
    expect(html).not.toMatch(OLD);
    expect(html).toMatch(/[Oo] servidor[^.]*não contorna login/);
    expect(html).toMatch(/extensão[^.]*lê,? no seu navegador/);
    expect(html).toMatch(/inclusive (as que exigem login|páginas em que você está logado)/);
    expect(html).toMatch(/envia o texto[^.]*print/);
  });
}

test("/privacidade: cita a hospedagem atual e os dois lembretes do convite, sem marketing", async ({ request }) => {
  const r = await request.get(`${APP}/privacidade`);
  expect(r.status()).toBe(200);
  const html = (await r.text()).replace(/<[^>]+>/g, " ").replace(/&[a-z]+;|&#\d+;/g, " ").replace(/\s+/g, " ");
  expect(html).toMatch(/Cloudflare \(aplicação\)/);
  expect(html).not.toMatch(/Netlify/);
  expect(html).toMatch(/no máximo dois lembretes/);
  expect(html).toMatch(/Não enviamos mensagens de marketing/);
});

// Blindagem LGPD (11/12/2026): controlador, bases legais, idade mínima, transferência, incidentes e fila offline no aparelho.
test("/privacidade: controlador, bases legais, idade mínima, transferência internacional, incidentes e ANPD", async ({ request }) => {
  const r = await request.get(`${APP}/privacidade`);
  expect(r.status()).toBe(200);
  const html = (await r.text()).replace(/<[^>]+>/g, " ").replace(/&[a-z]+;|&#\d+;/g, " ").replace(/\s+/g, " ");
  expect(html).toMatch(/Quem é o responsável pelos dados/);
  expect(html).toMatch(/O controlador[^.]*é [^.]+\./);
  expect(html).toMatch(/Bases legais/);
  expect(html).toMatch(/execução do contrato/);
  expect(html).toMatch(/consentimento/);
  expect(html).toMatch(/legítimo interesse/);
  expect(html).toMatch(/maiores de 18 anos/);
  expect(html).toMatch(/Transferência internacional/);
  expect(html).toMatch(/Incidentes de segurança/);
  expect(html).toMatch(/Autoridade Nacional de Proteção de Dados/);
  expect(html).toMatch(/Reclamar à ANPD/);
  expect(html).toMatch(/por até 14 dias/);
  expect(html).toMatch(/Versão de 11\/12\/2026/);
});
