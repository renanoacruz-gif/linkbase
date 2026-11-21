import { api, ApiError, callNo, getConfig } from "./lib.js";

const list = document.getElementById("list");
const q = document.getElementById("q");
let cfg, timer, seq = 0;

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

function row(it) {
  const a = el("a", "res");
  a.href = `${cfg.server}/ficha?id=${it.id}`;
  a.target = "_blank";
  a.rel = "noopener";
  const img = el("img");
  img.alt = "";
  img.src = it.meta?.favicon && /^https:\/\//.test(it.meta.favicon) ? it.meta.favicon : "icons/32.png";
  img.referrerPolicy = "no-referrer";
  img.onerror = () => (img.src = "icons/32.png");
  a.append(img, el("span", "t", it.title || it.url || "Sem título"), el("span", "m", `${callNo(it)} · ${it.domain || it.kind || ""}`));
  if (it.summary) a.append(el("span", "s", it.summary));
  return a;
}

async function load() {
  const term = q.value.trim();
  const my = ++seq;
  list.replaceChildren(...[0, 1, 2].map(() => { const s = el("div", "skeleton"); s.style.cssText = "height:48px;margin:10px 6px"; return s; }));
  try {
    const r = await api(term ? `items?q=${encodeURIComponent(term)}&limit=40` : "items?limit=40&sort=recent");
    if (my !== seq) return;
    const items = r.items || [];
    if (!items.length) return list.replaceChildren(el("div", "state", term ? `Nada encontrado para “${term}”.` : "Sua biblioteca está vazia. Salve a primeira página pelo ícone do LinkBase."));
    list.replaceChildren(el("div", "section-title", term ? `${items.length} resultado${items.length > 1 ? "s" : ""}` : "Salvos recentemente"), ...items.map(row));
  } catch (e) {
    if (my !== seq) return;
    const msg = el("div", "state");
    msg.append(el("p", "", e instanceof ApiError && e.status === 401 ? "Extensão desconectada." : e.message));
    if (e instanceof ApiError && e.status === 401) {
      const b = el("button", "btn primary", "Conectar");
      b.style.marginTop = "12px";
      b.onclick = () => chrome.tabs.create({ url: `${cfg.server}/extensao` });
      msg.append(b);
    }
    list.replaceChildren(msg);
  }
}

(async () => {
  cfg = await getConfig();
  document.getElementById("openApp").href = cfg.server;
  q.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(load, 300); });
  if (!cfg.token) {
    const b = el("button", "btn primary", "Conectar ao LinkBase");
    b.onclick = () => chrome.tabs.create({ url: `${cfg.server}/extensao` });
    const s = el("div", "state");
    s.append(el("p", "", "Conecte a extensão para buscar na sua biblioteca."), b);
    return list.replaceChildren(s);
  }
  q.focus();
  load();
})();
