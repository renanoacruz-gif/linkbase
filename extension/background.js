import { api, buildPayload, callNo, canScript, disconnect, extract, flush, getConfig, hostOf, isBlocked, isWeb, screenshot, send, setConfig } from "./lib.js";

function setup() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "page", title: "Salvar página no LinkBase", contexts: ["page"] });
    chrome.contextMenus.create({ id: "selection", title: "Salvar página com este trecho", contexts: ["selection"] });
    chrome.contextMenus.create({ id: "link", title: "Salvar link no LinkBase", contexts: ["link"] });
    chrome.contextMenus.create({ id: "image", title: "Salvar página com esta imagem", contexts: ["image"] });
    if (chrome.sidePanel) chrome.contextMenus.create({ id: "panel", title: "Abrir biblioteca do LinkBase", contexts: ["action"] });
  });
  chrome.alarms.create("flush", { periodInMinutes: 5 });
}
chrome.runtime.onInstalled.addListener(setup);
chrome.runtime.onStartup.addListener(() => { chrome.alarms.create("flush", { periodInMinutes: 5 }); flush(); });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "flush") flush(); });

async function badge(tabId, text, color, title) {
  if (tabId == null) return;
  await chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  await chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
  await chrome.action.setBadgeTextColor?.({ tabId, color: color === "#C6FF00" ? "#070708" : "#FFFFFF" }).catch(() => {});
  if (title) await chrome.action.setTitle({ tabId, title }).catch(() => {});
  if (text !== "…") setTimeout(() => {
    chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
    chrome.action.setTitle({ tabId, title: "Salvar no LinkBase (Alt+Shift+S)" }).catch(() => {});
  }, 5000);
}

// Salvamento rápido (atalho e menu de contexto), sem abrir a janela.
async function quickCapture(tab, opts = {}) {
  const c = await getConfig();
  if (!c.token) return chrome.tabs.create({ url: `${c.server}/extensao` });
  if (!isWeb(tab.url)) return badge(tab.id, "!", "#FF5C70", "Esta página do navegador não pode ser salva.");
  if (isBlocked(tab.url, c.blocked)) return badge(tab.id, "!", "#FF5C70", `${hostOf(tab.url)} está na sua lista de exclusão.`);
  await badge(tab.id, "…", "#8A918E", "Salvando no LinkBase…");
  try {
    const [look, ex] = await Promise.all([
      api(`capture/lookup?url=${encodeURIComponent(tab.url)}`).catch(() => null),
      canScript(tab.url) ? extract(tab.id, opts).catch(() => null) : null,
    ]);
    let r;
    if (!ex || look?.rich_capture === false) {
      r = await api("capture/batch", { method: "POST", body: { tabs: [{ url: tab.url, title: tab.title }] } });
      return badge(tab.id, "✓", "#C6FF00", "Endereço salvo. O LinkBase lê a página pelo servidor.");
    }
    const unreadable = !!(look?.domain_unreadable || look?.needs_capture);
    const shot = unreadable ? await screenshot(tab.windowId).catch(() => null) : null;
    r = await send(buildPayload(tab, ex, { selection: opts.selection, screenshot: shot, private: unreadable }));
    if (r.queued) return badge(tab.id, "⏳", "#FFCA58", "Sem conexão: guardado na fila para envio automático.");
    await badge(tab.id, "✓", "#C6FF00", `${r.created ? "Salvo" : "Atualizado"} no LinkBase · ${callNo(r.item)}`);
  } catch (e) {
    await badge(tab.id, "!", "#FF5C70", e.message || "Não foi possível salvar.");
  }
}

async function saveLink(tab, url, title) {
  const c = await getConfig();
  if (!c.token) return chrome.tabs.create({ url: `${c.server}/extensao` });
  if (!isWeb(url)) return badge(tab?.id, "!", "#FF5C70", "Link sem endereço web.");
  try {
    await api("capture/batch", { method: "POST", body: { tabs: [{ url, title: title || null }] } });
    await badge(tab?.id, "✓", "#C6FF00", "Link salvo. O LinkBase lê a página pelo servidor.");
  } catch (e) {
    await badge(tab?.id, "!", "#FF5C70", e.message);
  }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "panel") return chrome.sidePanel.open({ windowId: tab.windowId });
  if (info.menuItemId === "link") return saveLink(tab, info.linkUrl, info.selectionText);
  quickCapture(tab, { selection: info.selectionText || null, pinImage: info.srcUrl || null });
});

chrome.commands.onCommand.addListener((cmd, tab) => {
  if (cmd === "save-now" && tab) quickCapture(tab);
});

// Conexão a partir da página /extensao do LinkBase (só origens listadas no manifest chegam aqui).
chrome.runtime.onMessageExternal.addListener((msg, sender, reply) => {
  (async () => {
    const origin = sender.origin || (sender.url ? new URL(sender.url).origin : "");
    const c = await getConfig();
    if (msg?.type === "linkbase:ping") {
      return reply({ ok: true, version: chrome.runtime.getManifest().version, connected: !!c.token && c.server === origin, email: c.server === origin ? c.email : null });
    }
    if (msg?.type === "linkbase:connect") {
      if (typeof msg.token !== "string" || !/^lbx_[\w-]{20,}$/.test(msg.token)) return reply({ ok: false, error: "Código de conexão inválido." });
      await setConfig({ token: msg.token, server: origin, email: null });
      try {
        const me = await api("ext/me");
        await setConfig({ email: me.user?.email || null });
        flush();
        return reply({ ok: true, email: me.user?.email || null });
      } catch (e) {
        await disconnect();
        return reply({ ok: false, error: e.message });
      }
    }
    if (msg?.type === "linkbase:disconnect" && c.server === origin) {
      await disconnect(true);
      return reply({ ok: true });
    }
    reply({ ok: false, error: "Mensagem desconhecida." });
  })();
  return true;
});

// Selo opcional "já salvo" no ícone (precisa da permissão "abas", ativada nas opções).
const seenKey = (u) => "seen:" + u.split("#")[0];
async function markSaved(tabId, url) {
  const c = await getConfig();
  if (!c.prefs.badge || !c.token || !isWeb(url) || isBlocked(url, c.blocked)) return;
  if (!(await chrome.permissions.contains({ permissions: ["tabs"] }))) return;
  const k = seenKey(url);
  let hit = (await chrome.storage.session.get(k))[k];
  if (!hit || Date.now() - hit.at > 30 * 60_000) {
    const r = await api(`capture/lookup?url=${encodeURIComponent(url)}`).catch(() => null);
    if (!r) return;
    hit = { saved: r.saved, seq: r.item?.seq, categories: r.item?.categories, at: Date.now() };
    await chrome.storage.session.set({ [k]: hit });
  }
  await chrome.action.setBadgeText({ tabId, text: hit.saved ? "✓" : "" }).catch(() => {});
  if (hit.saved) {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: "#2B302D" }).catch(() => {});
    await chrome.action.setBadgeTextColor?.({ tabId, color: "#C6FF00" }).catch(() => {});
    await chrome.action.setTitle({ tabId, title: `Já está no LinkBase · ${callNo(hit)}` }).catch(() => {});
  }
}
chrome.tabs.onUpdated.addListener((tabId, info, tab) => { if (info.status === "complete" && tab.url) markSaved(tabId, tab.url); });
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab?.url) markSaved(tabId, tab.url);
});
chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "saved" && msg.url) chrome.storage.session.remove(seenKey(msg.url));
});
