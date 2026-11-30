import { test, expect } from "@playwright/test";
import { isPushEndpoint } from "../src/lib/push-endpoint";
import { clientIp } from "../src/lib/client-ip";
import { isWeakSecret } from "../src/lib/app-secret";
import { appBaseUrl } from "../src/lib/app-url";
import { unsafeNetwork } from "../src/lib/unsafe-network";

// Funções puras da auditoria de segurança (lote 2). Não precisam de servidor nem de banco.

test("push: só os serviços de push dos navegadores são aceitos como endpoint", () => {
  for (const ok of [
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
    "https://web.push.apple.com/abc",
    "https://fcm.googleapis.com:443/wp/abc",
  ]) expect(isPushEndpoint(ok), ok).toBe(true);
  for (const bad of [
    "http://fcm.googleapis.com/x", // sem TLS
    "https://127.0.0.1/x",
    "https://localhost/x",
    "https://10.0.0.5:8443/x",
    "https://169.254.169.254/latest/meta-data",
    "https://servidor-interno/x",
    "https://fcm.googleapis.com.evil.com/x", // prefixo, não sufixo
    "https://evilfcm.googleapis.com.evil.com/x",
    "https://notfcm.googleapis.com@evil.com/x",
    "https://fcm.googleapis.com@127.0.0.1/x", // credenciais na URL: o host real é 127.0.0.1
    "https://usuario:senha@fcm.googleapis.com/x",
    "https://fcm.googleapis.com:8443/x", // porta diferente da padrão
    "https://fcm.googleapis.com./x", // ponto final: fora da lista, recusado por precaução
    "https://[::1]/x",
    "javascript:alert(1)",
    "isto não é uma URL",
    "",
  ]) expect(isPushEndpoint(bad), bad).toBe(false);
});

test("IP do cliente: vale o IP anexado pelo proxy, não o início forjável de X-Forwarded-For", () => {
  const h = (o: Record<string, string>) => new Headers(o);
  // o cliente forja o início da lista; o proxy acrescenta o IP real no fim
  expect(clientIp(h({ "x-forwarded-for": "1.1.1.1, 2.2.2.2, 203.0.113.9" }), {})).toBe("203.0.113.9");
  expect(clientIp(h({ "x-forwarded-for": "203.0.113.9" }), {})).toBe("203.0.113.9");
  // dois proxies de confiança à frente do app
  expect(clientIp(h({ "x-forwarded-for": "9.9.9.9, 203.0.113.9, 10.0.0.2" }), { TRUSTED_PROXY_HOPS: "2" })).toBe("203.0.113.9");
  // lista menor que o número de saltos: não estoura, usa o primeiro
  expect(clientIp(h({ "x-forwarded-for": "203.0.113.9" }), { TRUSTED_PROXY_HOPS: "3" })).toBe("203.0.113.9");
  // valor inválido volta ao padrão
  expect(clientIp(h({ "x-forwarded-for": "1.1.1.1, 203.0.113.9" }), { TRUSTED_PROXY_HOPS: "abc" })).toBe("203.0.113.9");
  // sem cabeçalho
  expect(clientIp(h({}), {})).toBe("local");
  expect(clientIp(h({}), {}, "desconhecido")).toBe("desconhecido");
  expect(clientIp(h({ "x-real-ip": "198.51.100.4" }), {})).toBe("198.51.100.4");
  // cabeçalhos de plataforma só valem na plataforma; fora dela o cliente poderia forjá-los
  expect(clientIp(h({ "x-nf-client-connection-ip": "6.6.6.6", "x-forwarded-for": "203.0.113.9" }), {})).toBe("203.0.113.9");
  expect(clientIp(h({ "x-nf-client-connection-ip": "198.51.100.8", "x-forwarded-for": "1.1.1.1" }), { NETLIFY: "true" })).toBe("198.51.100.8");
  expect(clientIp(h({ "x-vercel-forwarded-for": "6.6.6.6", "x-forwarded-for": "203.0.113.9" }), {})).toBe("203.0.113.9");
  expect(clientIp(h({ "x-vercel-forwarded-for": "198.51.100.9", "x-forwarded-for": "1.1.1.1" }), { VERCEL: "1" })).toBe("198.51.100.9");
  // plataforma sem o cabeçalho dela: cai no X-Forwarded-For
  expect(clientIp(h({ "x-forwarded-for": "1.1.1.1, 203.0.113.9" }), { NETLIFY: "true" })).toBe("203.0.113.9");
});

test("APP_SECRET: curto ou o valor de exemplo é fraco; 32 caracteres aleatórios não", () => {
  expect(isWeakSecret("curto")).toBe(true);
  expect(isWeakSecret("a".repeat(31))).toBe(true);
  expect(isWeakSecret("troque-por-uma-string-aleatoria-de-64-caracteres")).toBe(true); // o exemplo do .env.example tem mais de 32
  expect(isWeakSecret("TROQUE-" + "x".repeat(60))).toBe(true);
  expect(isWeakSecret("k3J9xQ2vL8mZ4wP7nR1tY6uB5cD0eF3g")).toBe(false);
  expect(isWeakSecret("a".repeat(64))).toBe(false);
});

test("link de e-mail: APP_URL, depois o endereço da plataforma, por último a origem da requisição", () => {
  const origin = "http://host-forjado.exemplo";
  expect(appBaseUrl({ APP_URL: "https://app.exemplo.com/" }, origin)).toBe("https://app.exemplo.com"); // sem barra final
  expect(appBaseUrl({ APP_URL: "https://app.exemplo.com", NETLIFY: "true", URL: "https://outro.netlify.app" }, origin)).toBe("https://app.exemplo.com");
  expect(appBaseUrl({ NETLIFY: "true", URL: "https://linkbaseapp.netlify.app" }, origin)).toBe("https://linkbaseapp.netlify.app");
  expect(appBaseUrl({ URL: "https://nao-e-netlify.exemplo" }, origin)).toBe(origin); // URL genérica só vale na Netlify
  expect(appBaseUrl({ VERCEL: "1", VERCEL_PROJECT_PRODUCTION_URL: "meuapp.vercel.app" }, origin)).toBe("https://meuapp.vercel.app");
  expect(appBaseUrl({ APP_URL: "javascript:alert(1)" }, origin)).toBe(origin); // só http(s)
  expect(appBaseUrl({ APP_URL: "   " }, origin)).toBe(origin);
  expect(appBaseUrl({}, origin)).toBe(origin);
});

test("flag de rede privada: só vale com banco local; fora disso é ignorada e a proteção continua ligada", () => {
  const on = (db?: string, flag = "true") => unsafeNetwork({ LB_UNSAFE_ALLOW_PRIVATE_NETWORK: flag, DATABASE_URL: db });
  expect(on("postgres://u:p@127.0.0.1:5433/lb").on).toBe(true);
  expect(on("postgres://u:p@localhost/lb").on).toBe(true);
  expect(on("postgres://u:p@[::1]:5432/lb").on).toBe(true);
  const remoto = on("postgres://u:p@ep-abc.neon.tech/lb");
  expect(remoto.on).toBe(false);
  expect(remoto.msg).toContain("IGNORADA");
  expect(on("postgres://u:p@db:5432/lb").on).toBe(false); // docker-compose: host "db"
  expect(on(undefined).on).toBe(false);
  expect(on("não é url").on).toBe(false);
  expect(on("postgres://u:p@127.0.0.1/lb", "false")).toEqual({ on: false });
  expect(unsafeNetwork({}).on).toBe(false);
});
