import { test, expect } from "@playwright/test";
import { clientIp } from "../src/lib/client-ip";

// SEC-H1: comportamento esperado atrás da Cloudflare, conforme a documentação dela:
// sem X-Forwarded-For do cliente, a Cloudflare o define igual a CF-Connecting-IP; com um forjado, anexa o IP real ao final.
const h = (o: Record<string, string>) => new Headers(o);

test("sem XFF do cliente: usa o IP definido pela Cloudflare", () => {
  expect(clientIp(h({ "x-forwarded-for": "203.0.113.7" }), {})).toBe("203.0.113.7");
});

test("XFF forjado pelo cliente: vale o último item, anexado pela Cloudflare", () => {
  expect(clientIp(h({ "x-forwarded-for": "1.2.3.4, 9.9.9.9, 203.0.113.7" }), {})).toBe("203.0.113.7");
});

test("IPs diferentes geram chaves diferentes (sem bloqueio coletivo)", () => {
  expect(clientIp(h({ "x-forwarded-for": "203.0.113.7" }), {})).not.toBe(clientIp(h({ "x-forwarded-for": "198.51.100.9" }), {}));
});

test("sem cabeçalho nenhum cai no valor de reserva (só ocorre fora de proxy)", () => {
  expect(clientIp(h({}), {})).toBe("local");
});
