/* LinkBase service worker — versão __VERSION__ */
const VERSION = "__VERSION__";
const SHELL = `lb-shell-${VERSION}`;
const STATIC = "lb-static-v1";
const FONTS = "lb-fonts-v1";
const SHARE = "lb-share-v1";
const SHARE_SLOT = "/__compartilhado";
const ROUTES = ["/", "/biblioteca", "/buscar", "/entrada", "/colecoes", "/projetos", "/prompts", "/assistente", "/mapa", "/importar", "/configuracoes", "/ficha", "/compartilhar", "/atalho"];
const ASSETS = ["/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/favicon.svg"];

async function precache() {
  const shell = await caches.open(SHELL);
  const stat = await caches.open(STATIC);
  await shell.addAll(ASSETS).catch(() => {});
  const assets = new Set();
  await Promise.all(
    ROUTES.map(async (path) => {
      try {
        const res = await fetch(path, { credentials: "same-origin", cache: "no-store" });
        // x-lb-public marca a página de apresentação servida em "/" a visitantes: guardá-la quebraria o app de quem está logado.
        if (!res.ok || res.redirected || res.headers.get("x-lb-public")) return;
        const html = await res.clone().text();
        for (const m of html.matchAll(/\/_next\/static\/[^"'\s)]+/g)) assets.add(m[0].replace(/\\u0026/g, "&"));
        await shell.put(path, res);
      } catch (_) {}
    }),
  );
  await Promise.all([...assets].map((a) => stat.match(a).then((hit) => hit || stat.add(a).catch(() => {}))));
}

self.addEventListener("install", (e) => e.waitUntil(precache()));
self.addEventListener("message", (e) => {
  if (e.data?.type === "SKIP_WAITING") self.skipWaiting();
  if (e.data?.type === "PRECACHE") e.waitUntil(precache());
});
self.addEventListener("activate", (e) =>
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (k.startsWith("lb-shell-") && k !== SHELL) await caches.delete(k);
      await self.clients.claim();
    })(),
  ),
);

function timeout(ms) {
  return new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms));
}

// O Web Share Target do Android entrega por POST. O service worker recebe esse POST
// mesmo com o app fechado, guarda o conteúdo num cache próprio e redireciona com 303
// para a tela de captura. Assim o endereço compartilhado não passa pela barra de
// endereços: não entra no histórico, no log do servidor nem no cabeçalho Referer.
async function guardarCompartilhado(req) {
  try {
    const f = await req.formData();
    const dados = {
      url: f.get("url") || "",
      text: f.get("text") || "",
      title: f.get("title") || "",
      received_at: new Date().toISOString(),
    };
    const c = await caches.open(SHARE);
    await c.put(SHARE_SLOT, new Response(JSON.stringify(dados), { headers: { "content-type": "application/json" } }));
    return Response.redirect("/compartilhar?sw=1", 303);
  } catch {
    // Sem o conteúdo não há o que pré-preencher: a tela abre no estado vazio e explica.
    return Response.redirect("/compartilhar?sw=erro", 303);
  }
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const alvo = new URL(req.url);
  if (req.method === "POST" && alvo.origin === self.location.origin && alvo.pathname === "/compartilhar") {
    e.respondWith(guardarCompartilhado(req));
    return;
  }
  if (req.method !== "GET") return;
  const url = alvo;
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    e.respondWith(
      caches.open(FONTS).then(async (c) => {
        const hit = await c.match(req);
        const net = fetch(req).then((r) => (r.ok && c.put(req, r.clone()), r)).catch(() => hit);
        return hit || net;
      }),
    );
    return;
  }
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // dados: sempre do servidor; o app usa IndexedDB quando offline
  if (url.pathname.startsWith("/_next/static/")) {
    e.respondWith(caches.open(STATIC).then(async (c) => (await c.match(req)) || fetch(req).then((r) => (r.ok && c.put(req, r.clone()), r))));
    return;
  }
  if (req.mode === "navigate") {
    const key = url.pathname;
    e.respondWith(
      (async () => {
        const c = await caches.open(SHELL);
        try {
          const res = await Promise.race([fetch(req), timeout(5000)]);
          if (res.ok && !res.redirected && !res.headers.get("x-lb-public") && ROUTES.includes(key)) c.put(key, res.clone());
          return res;
        } catch (_) {
          return (await c.match(key)) || (await c.match("/")) || new Response("<h1>Sem conexão</h1><p>Abra o LinkBase com internet uma vez para habilitar o modo offline.</p>", { headers: { "content-type": "text/html; charset=utf-8" } });
        }
      })(),
    );
    return;
  }
  if (url.pathname.startsWith("/icons/") || url.pathname === "/manifest.webmanifest") {
    e.respondWith(caches.open(SHELL).then(async (c) => (await c.match(req)) || fetch(req)));
  }
});

self.addEventListener("push", (e) => {
  let d = { title: "LinkBase", body: "", url: "/" };
  try { d = { ...d, ...e.data.json() }; } catch (_) {}
  e.waitUntil(self.registration.showNotification(d.title, { body: d.body, icon: "/icons/icon-192.png", badge: "/icons/icon-192.png", data: { url: d.url } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const target = e.notification.data?.url || "/";
  e.waitUntil(
    self.clients.matchAll({ type: "window" }).then((list) => {
      for (const c of list) if ("focus" in c) { c.navigate(target); return c.focus(); }
      return self.clients.openWindow(target);
    }),
  );
});
