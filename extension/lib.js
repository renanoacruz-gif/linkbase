// Funções compartilhadas por popup, painel lateral, opções e service worker.
import { CODES } from "./codes.js";
export const DEFAULT_SERVER = "https://getlinkbase.app";
const LEGACY_SERVER = "https://linkbaseapp.netlify.app"; // endereco antigo (Netlify): migra quem ja tinha salvo
const store = chrome.storage.local;

export async function getConfig() {
  const c = await store.get(["token", "server", "email", "blocked", "prefs"]);
  if (c.server === LEGACY_SERVER) { c.server = DEFAULT_SERVER; store.set({ server: DEFAULT_SERVER }); }
  return { server: c.server || DEFAULT_SERVER, token: c.token || null, email: c.email || null, blocked: c.blocked || [], prefs: { badge: false, ...(c.prefs || {}) } };
}
export const setConfig = (patch) => store.set(patch);
// Em 401 (token expirado) a fila é mantida para reenvio; na desconexão pedida pelo usuário ela é apagada,
// porque guarda páginas capturadas e não pode seguir para outra conta.
export const disconnect = (clearQueue = false) => store.remove(clearQueue ? ["token", "email", "lists", "queue"] : ["token", "email", "lists"]);

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export class NetError extends Error {}

export async function api(path, { method = "GET", body, timeout = 45000 } = {}) {
  const c = await getConfig();
  if (!c.token) throw new ApiError(401, "Extensão desconectada.");
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  let res;
  try {
    res = await fetch(`${c.server}/api/${path}`, {
      method,
      credentials: "omit",
      signal: ctl.signal,
      headers: { authorization: `Bearer ${c.token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new NetError(ctl.signal.aborted ? "O LinkBase demorou a responder." : "Sem conexão com o LinkBase.");
  } finally {
    clearTimeout(t);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) await disconnect();
    throw new ApiError(res.status, data.error || `Erro ${res.status}.`);
  }
  return data;
}

const STORE_PAGES = /^https:\/\/(chrome\.google\.com\/webstore|chromewebstore\.google\.com|microsoftedge\.microsoft\.com\/addons)/i;
export const isWeb = (u) => /^https?:\/\//i.test(u || "");
export const canScript = (u) => isWeb(u) && !STORE_PAGES.test(u);
export const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
export const isBlocked = (u, list) => { const h = hostOf(u); return !!h && list.some((d) => h === d || h.endsWith("." + d)); };
export const callNo = (it) => `${CODES[it?.categories?.[0]] || "LB"}·${String(it?.seq ?? "").padStart(4, "0")}`;

export function browserName() {
  const b = navigator.userAgentData?.brands?.map((x) => x.brand) || [];
  return b.find((x) => /Edge/i.test(x)) ? "Edge" : b.find((x) => /Opera|Brave|Vivaldi/i.test(x)) || (b.find((x) => /Chrome/i.test(x)) ? "Chrome" : "Navegador");
}

export async function extract(tabId, opts = {}) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["vendor/Readability.js", "extract.js"] });
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: (o) => globalThis.__linkbaseExtract(o), args: [opts] });
  return r?.result || null;
}

// Texto de conteúdo incorporado (iframes de outra origem). Só lê frames cuja origem o usuário autorizou.
export async function framesText(tabId) {
  const res = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: () => (window === top ? null : { url: location.href, title: document.title, text: (document.body?.innerText || "").trim().slice(0, 60000) }),
  });
  return res.map((r) => r.result).filter((x) => x && x.text && x.text.length > 40);
}

async function toDataUrl(blob) {
  const u8 = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return `data:${blob.type};base64,${btoa(s)}`;
}

// Print da área visível, reduzido para até 1280 px e ~650 KB.
export async function screenshot(windowId) {
  const raw = await chrome.tabs.captureVisibleTab(windowId, { format: "jpeg", quality: 85 });
  const bmp = await createImageBitmap(await (await fetch(raw)).blob());
  const k = Math.min(1, 1280 / bmp.width);
  const cv = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
  cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
  for (const quality of [0.72, 0.6, 0.48, 0.36]) {
    const out = await cv.convertToBlob({ type: "image/jpeg", quality });
    if (out.size <= 650_000) return toDataUrl(out);
  }
  return null;
}

export function buildPayload(tab, ex, extra = {}) {
  const extraText = (extra.framesText || []).map((f) => `\n\n— Conteúdo incorporado (${hostOf(f.url)}) —\n${f.text}`).join("");
  const readable = ex?.readable ? { ...ex.readable, text: ((ex.readable.text || "") + extraText).slice(0, 200_000) } : extraText ? { text: extraText.trim() } : null;
  return {
    url: tab.url,
    title: (extra.title || ex?.readable?.title || tab.title || "").trim().slice(0, 300) || null,
    title_edited: !!extra.titleEdited,
    html: ex?.html || null,
    readable,
    selection: extra.selection || ex?.selection || null,
    jsonld: ex?.jsonld || [],
    images: ex?.images || [],
    videos: ex?.videos || [],
    code: ex?.code || [],
    frames: ex?.frames || [],
    lang: ex?.lang || null,
    screenshot: extra.screenshot || null,
    tags: extra.tags || [],
    note: extra.note || null,
    private: !!extra.private,
    collection_id: extra.collection_id || null,
    project_id: extra.project_id || null,
    browser: browserName(),
    client_id: crypto.randomUUID(),
  };
}

// Fila offline: páginas que não puderam ser enviadas seguem guardadas e são reenviadas depois.
export async function queueAdd(p) {
  const { queue = [] } = await store.get("queue");
  queue.push({ p, at: Date.now() });
  try {
    await store.set({ queue: queue.slice(-25) });
  } catch {
    await store.set({ queue: queue.slice(-25).map((q) => ({ ...q, p: { ...q.p, screenshot: null } })) });
  }
  await badgeQueue();
}
export async function queueCount() {
  const { queue = [] } = await store.get("queue");
  return queue.length;
}
let flushing = false;
export async function flush() {
  if (flushing) return { sent: 0 };
  flushing = true;
  try {
    const { queue = [] } = await store.get("queue");
    const rest = [];
    let sent = 0, failed = 0;
    for (const q of queue) {
      try {
        await api("capture", { method: "POST", body: q.p, timeout: 55000 });
        sent++;
      } catch (e) {
        if (e instanceof NetError || e.status === 401 || e.status === 429 || e.status >= 500) rest.push(q);
        else failed++;
      }
    }
    await store.set({ queue: rest });
    await badgeQueue();
    return { sent, failed, left: rest.length };
  } finally {
    flushing = false;
  }
}
async function badgeQueue() {
  const n = await queueCount();
  await chrome.action.setBadgeText({ text: n ? String(n) : "" });
  if (n) await chrome.action.setBadgeBackgroundColor({ color: "#FFCA58" });
}

export async function send(p) {
  try {
    return { ok: true, ...(await api("capture", { method: "POST", body: p, timeout: 55000 })) };
  } catch (e) {
    if (e instanceof NetError) {
      await queueAdd(p);
      return { ok: false, queued: true, error: e.message };
    }
    throw e;
  }
}

// Coleções e projetos: mostra o que está guardado e atualiza em segundo plano.
export async function lists(refresh = false) {
  const { lists: cached } = await store.get("lists");
  if (cached && !refresh && Date.now() - cached.at < 10 * 60_000) return cached;
  const [c, p] = await Promise.all([api("collections"), api("projects")]);
  const out = {
    at: Date.now(),
    collections: (c.collections || []).map((x) => ({ id: x.id, name: x.name })),
    projects: (p.projects || []).filter((x) => x.status !== "concluido").map((x) => ({ id: x.id, name: x.name })),
  };
  await store.set({ lists: out });
  return out;
}
