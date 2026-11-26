import { api, disconnect, flush, getConfig, hostOf, queueCount, setConfig } from "./lib.js";

const $ = (id) => document.getElementById(id);

async function render() {
  const c = await getConfig();
  $("acc").textContent = c.token ? c.email || "Conectado" : "Não conectado";
  $("srv").textContent = hostOf(c.server);
  $("conn").textContent = c.token ? "Desconectar" : "Conectar";
  $("conn").onclick = async () => {
    if (c.token) { await disconnect(true); render(); } else chrome.tabs.create({ url: `${c.server}/extensao` });
  };
  $("blocked").value = c.blocked.join("\n");
  $("badge").checked = c.prefs.badge && (await chrome.permissions.contains({ permissions: ["tabs"] }));
  const n = await queueCount();
  $("queue").textContent = n ? `${n} ${n === 1 ? "página" : "páginas"} na fila` : "Fila vazia";
}

$("useCode").onclick = async () => {
  const code = $("code").value.trim();
  $("codeMsg").textContent = "";
  if (!/^lbx_[\w-]{20,}$/.test(code)) return ($("codeMsg").textContent = "Código inválido. Ele começa com lbx_.");
  await setConfig({ token: code });
  try {
    const me = await api("ext/me");
    await setConfig({ email: me.user?.email || null });
    $("code").value = "";
    $("codeMsg").textContent = "Conectado.";
    render();
  } catch (e) {
    await disconnect();
    $("codeMsg").textContent = e.message;
  }
};

$("saveBlocked").onclick = async () => {
  const list = [...new Set($("blocked").value.split(/\s+/).map((d) => d.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "")).filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)))];
  await setConfig({ blocked: list });
  $("blocked").value = list.join("\n");
  $("blockedMsg").textContent = `${list.length} ${list.length === 1 ? "domínio" : "domínios"} na lista.`;
};

$("badge").onchange = async (e) => {
  const c = await getConfig();
  let on = e.target.checked;
  if (on) on = await chrome.permissions.request({ permissions: ["tabs"] });
  else await chrome.permissions.remove({ permissions: ["tabs"] }).catch(() => {});
  e.target.checked = on;
  await setConfig({ prefs: { ...c.prefs, badge: on } });
};

$("flush").onclick = async () => { $("flush").disabled = true; await flush(); $("flush").disabled = false; render(); };
$("shortcuts").onclick = () => chrome.tabs.create({ url: navigator.userAgentData?.brands?.some((b) => /Edge/.test(b.brand)) ? "edge://extensions/shortcuts" : "chrome://extensions/shortcuts" });

chrome.storage.onChanged.addListener(render);
render();
