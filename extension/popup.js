import { api, ApiError, buildPayload, callNo, canScript, extract, flush, framesText, getConfig, hostOf, isBlocked, isWeb, lists, queueCount, screenshot, send } from "./lib.js";

const view = document.getElementById("view");
const ICON = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  warn: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17.5v.01"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  plug: '<path d="M9 7V3M15 7V3M7 7h10v4a5 5 0 0 1-10 0zM12 16v5"/>',
};

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
const svg = (name) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.innerHTML = ICON[name]; return s; };
const show = (...nodes) => view.replaceChildren(...nodes);
const fmtK = (n) => (n >= 1000 ? `${(n / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : String(n));
const fmtDate = (d) => new Date(d).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" });

function state(icon, tone, title, text, ...actions) {
  return h("div", { class: "state" }, h("div", { class: `ic ${tone || ""}` }, svg(icon)), h("h1", {}, title), text ? h("p", {}, text) : null, actions.length ? h("div", { class: "actions", style: "justify-content:center" }, ...actions) : null);
}

let cfg, tab;

document.getElementById("opts").onclick = () => chrome.runtime.openOptionsPage();
document.getElementById("panel").hidden = !chrome.sidePanel;
document.getElementById("panel").onclick = async () => {
  await chrome.sidePanel.open({ windowId: tab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT });
  window.close();
};

async function init() {
  cfg = await getConfig();
  const forced = Number(new URLSearchParams(location.search).get("tab"));
  [tab] = forced ? [await chrome.tabs.get(forced)] : await chrome.tabs.query({ active: true, currentWindow: true });
  document.getElementById("who").textContent = cfg.email || "";
  if (!cfg.token) return connectView();
  flush();
  if (!isWeb(tab?.url)) return show(state("warn", "warn", "Página do navegador", "Páginas internas (configurações, nova aba, extensões) não podem ser salvas."), footer());
  if (isBlocked(tab.url, cfg.blocked)) return show(state("warn", "warn", "Domínio excluído", `${hostOf(tab.url)} está na sua lista de exclusão. Nada desta página é lido.`, h("button", { class: "btn", onclick: () => saveUrlOnly() }, "Salvar só o endereço")), footer());
  formView();
}

function connectView() {
  show(state("plug", "", "Conecte ao seu LinkBase", "Entre no LinkBase e autorize esta extensão. Leva poucos segundos e não pede sua senha aqui.",
    h("button", { class: "btn primary", onclick: () => { chrome.tabs.create({ url: `${cfg.server}/extensao` }); window.close(); } }, "Conectar")));
}

async function saveUrlOnly() {
  show(h("div", { class: "state" }, h("div", { class: "spin", style: "margin:20px auto" }), h("p", {}, "Salvando endereço…")));
  try {
    await api("capture/batch", { method: "POST", body: { tabs: [{ url: tab.url, title: tab.title }] } });
    show(state("check", "", "Endereço salvo", "O LinkBase lê a página pelo servidor e completa a ficha em instantes.", h("button", { class: "btn", onclick: () => window.close() }, "Fechar")));
  } catch (e) {
    errorView(e);
  }
}

function errorView(e) {
  if (e instanceof ApiError && e.status === 401) return connectView();
  show(state("warn", "bad", e instanceof ApiError && e.status === 402 ? "Limite do plano" : "Não foi possível salvar", e.message, h("button", { class: "btn", onclick: () => formView() }, "Tentar de novo")));
}

async function formView() {
  show(h("div", {}, h("div", { class: "skeleton", style: "height:62px;border-radius:14px" }), h("div", { class: "skeleton", style: "margin-top:14px;width:70%" }), h("div", { class: "skeleton", style: "margin-top:10px" })));
  const [look, ex, ls] = await Promise.all([
    api(`capture/lookup?url=${encodeURIComponent(tab.url)}`).catch((e) => (e instanceof ApiError && e.status === 401 ? "auth" : null)),
    canScript(tab.url) ? extract(tab.id).catch(() => null) : null,
    lists().catch(() => null),
  ]);
  if (look === "auth") return connectView();
  if (look && look.rich_capture === false) {
    return show(state("link", "", look.rich_left === 0 ? "Capturas completas do mês acabaram" : "Plano Grátis: salva o endereço", "O LinkBase lê a página pelo servidor. Leitura pelo navegador, print e destaques são do plano Pro (o Grátis tem algumas capturas completas por mês).",
      h("button", { class: "btn primary", onclick: () => saveUrlOnly() }, look.saved ? "Já salvo · abrir de novo" : "Salvar endereço")), footer());
  }
  if (!ex) {
    return show(state("link", "", "Esta página não pode ser lida aqui", "Visualizador de PDF, loja de extensões ou página protegida pelo navegador. Salve o endereço: o LinkBase tenta ler pelo servidor.",
      h("button", { class: "btn primary", onclick: () => saveUrlOnly() }, "Salvar endereço")), footer());
  }
  const unreadable = !!(look?.domain_unreadable || look?.needs_capture);
  let extraFrames = [];

  const title = h("textarea", { class: "title-input", rows: 1, "aria-label": "Título", maxlength: 300 });
  title.value = ex.readable?.title || tab.title || "";
  const initialTitle = title.value.trim();
  const grow = () => { title.style.height = "auto"; title.style.height = title.scrollHeight + "px"; };
  title.addEventListener("input", grow);

  const seals = h("span", { class: "domain" }, hostOf(tab.url));
  if (look?.saved) seals.append(h("span", { class: "seal lime", title: `Salvo em ${fmtDate(look.item.added_at)}` }, `Já salvo · ${callNo(look.item)}`));
  if (unreadable) seals.append(h("span", { class: "seal warn", title: "O servidor não consegue ler este domínio; a leitura do navegador completa a ficha." }, "Só pelo navegador"));

  const fav = h("img", { class: "fav", alt: "", src: /^(https?|data):/.test(tab.favIconUrl || "") ? tab.favIconUrl : "icons/32.png" });
  fav.onerror = () => (fav.src = "icons/32.png");

  const textLen = ex.readable?.text?.length || 0;
  const chip = (on, label) => h("span", { class: `chip ${on ? "" : "off"}` }, h("i"), label);
  const chips = h("div", { class: "chips" },
    chip(textLen > 0, textLen ? `Texto · ${fmtK(textLen)} car.` : "Sem texto legível"),
    chip(ex.meta || ex.jsonld?.length, ex.jsonldTypes?.length ? `Dados: ${ex.jsonldTypes.slice(0, 2).join(", ")}` : "Metadados"),
    ex.images?.length ? chip(true, `${ex.images.length} ${ex.images.length === 1 ? "imagem" : "imagens"}`) : null,
    ex.videos?.length ? chip(true, `${ex.videos.length} ${ex.videos.length === 1 ? "vídeo" : "vídeos"}`) : null,
    ex.code?.length ? chip(true, `${ex.code.length} ${ex.code.length === 1 ? "bloco" : "blocos"} de código`) : null,
  );
  const crossFrames = (ex.frames || []).filter((f) => !f.same);
  if (crossFrames.length) {
    const origins = [...new Set(crossFrames.map((f) => f.origin + "/*"))];
    const btn = h("button", { class: "chip off", title: `Pede permissão para ler: ${origins.map((o) => o.replace("/*", "")).join(", ")}` }, h("i"), `Ler ${crossFrames.length} ${crossFrames.length === 1 ? "conteúdo incorporado" : "conteúdos incorporados"}`);
    btn.onclick = async () => {
      if (!(await chrome.permissions.request({ origins }))) return;
      btn.disabled = true;
      btn.lastChild.textContent = "Lendo…";
      extraFrames = await framesText(tab.id).catch(() => []);
      const n = extraFrames.reduce((a, f) => a + f.text.length, 0);
      btn.className = n ? "chip" : "chip off";
      btn.lastChild.textContent = n ? `Incorporado · ${fmtK(n)} car.` : "Incorporado sem texto";
    };
    chips.append(btn);
  }

  const quote = ex.selection ? h("blockquote", { class: "quote" }, ex.selection) : null;
  const tags = h("input", { class: "input", placeholder: "tags, separadas por vírgula", "aria-label": "Tags", autocomplete: "off" });
  const col = h("select", { class: "select", "aria-label": "Coleção" }, h("option", { value: "" }, "Sem coleção"), ...(ls?.collections || []).map((c) => h("option", { value: c.id }, c.name)));
  const prj = h("select", { class: "select", "aria-label": "Projeto" }, h("option", { value: "" }, "Sem projeto"), ...(ls?.projects || []).map((p) => h("option", { value: p.id }, p.name)));
  const note = h("textarea", { class: "textarea", placeholder: "Anotação (opcional)", "aria-label": "Anotação", rows: 2 });
  const shot = h("input", { type: "checkbox", class: "switch", checked: unreadable });
  const priv = h("input", { type: "checkbox", class: "switch", checked: unreadable });
  const toggle = (input, label, sub) => h("label", { class: "toggle" }, h("span", { class: "txt" }, label, h("span", {}, sub)), input);
  const save = h("button", { class: "btn primary block" }, look?.saved ? "Atualizar no LinkBase" : "Salvar no LinkBase");

  const submit = async () => {
    save.disabled = true;
    save.replaceChildren(h("span", { class: "spin" }), "Salvando…");
    try {
      const shotData = shot.checked ? await screenshot(tab.windowId).catch(() => null) : null;
      const p = buildPayload(tab, ex, {
        title: title.value,
        titleEdited: title.value.trim() !== initialTitle,
        tags: tags.value.split(",").map((t) => t.trim()).filter(Boolean),
        note: note.value.trim() || null,
        collection_id: col.value || null,
        project_id: prj.value || null,
        private: priv.checked,
        screenshot: shotData,
        framesText: extraFrames,
      });
      const r = await send(p);
      chrome.runtime.sendMessage({ type: "saved", url: tab.url }).catch(() => {});
      if (r.queued) return show(state("clock", "warn", "Guardado na fila", "Sem conexão com o LinkBase agora. A página foi lida e será enviada automaticamente.", h("button", { class: "btn", onclick: () => window.close() }, "Fechar")));
      doneView(r);
    } catch (e) {
      errorView(e);
    }
  };
  save.onclick = submit;
  document.addEventListener("keydown", (e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !save.disabled) submit(); });

  show(
    h("div", { class: "card" }, fav, title, seals),
    h("span", { class: "label" }, "O que foi lido nesta aba"),
    chips,
    quote,
    unreadable ? h("div", { class: "notice" }, "Este site bloqueia a leitura pelo servidor. Print e modo privado vêm ligados: o conteúdo fica só no seu LinkBase e não vai para IA externa.") : null,
    h("span", { class: "label" }, "Organizar"),
    h("div", { style: "display:grid;gap:8px" }, tags, h("div", { class: "grid2" }, col, prj), note),
    h("div", { style: "margin-top:6px" }, toggle(shot, "Incluir print da tela", "Guarda a área visível como imagem."), toggle(priv, "Privado", "Não é enviado a provedores de IA externos.")),
    h("div", { class: "actions" }, save),
    h("div", { class: "hint" }, navigator.platform.includes("Mac") ? "⌘ + Enter para salvar" : "Ctrl + Enter para salvar"),
    footer(),
  );
  grow();
  title.focus();
  title.setSelectionRange(title.value.length, title.value.length);
}

function doneView(r) {
  const it = r.item || {};
  const open = h("button", { class: "btn primary" }, "Abrir ficha");
  open.onclick = () => { chrome.tabs.create({ url: `${cfg.server}/ficha?id=${it.id}` }); window.close(); };
  const actions = [open];
  if (r.created) {
    const undo = h("button", { class: "btn" }, "Desfazer");
    undo.onclick = async () => {
      undo.disabled = true;
      try {
        await api("capture/undo", { method: "POST", body: { id: it.id } });
        chrome.runtime.sendMessage({ type: "saved", url: tab.url }).catch(() => {});
        show(state("check", "", "Removido", "A página saiu do seu LinkBase.", h("button", { class: "btn", onclick: () => window.close() }, "Fechar")));
      } catch (e) {
        errorView(e);
      }
    };
    actions.push(undo);
  }
  const el = state("check", "", r.created ? "Salvo no LinkBase" : "Atualizado no LinkBase", `${callNo(it)} · ${it.title || hostOf(tab.url)}`, ...actions);
  if (it.summary) el.insertBefore(h("div", { class: "sum" }, it.summary), el.lastChild);
  show(el, footer());
}

function footer() {
  const f = h("div", { class: "foot" });
  const all = h("button", { class: "btn ghost sm" }, "Salvar todas as abas desta janela");
  all.onclick = async () => {
    if (!(await chrome.permissions.request({ permissions: ["tabs"] }))) return;
    const tabs = (await chrome.tabs.query({ currentWindow: true })).filter((t) => isWeb(t.url) && !isBlocked(t.url, cfg.blocked));
    if (!tabs.length) return;
    const ok = h("button", { class: "btn primary sm" }, `Salvar ${tabs.length}`);
    const no = h("button", { class: "btn ghost sm" }, "Cancelar");
    f.replaceChildren(h("span", { class: "muted", style: "font-size:12.5px;align-self:center" }, `${tabs.length} abas com endereço web. Só endereço e título; o servidor lê cada uma.`), h("span", { style: "display:flex;gap:6px" }, no, ok));
    no.onclick = () => f.replaceWith(footer());
    ok.onclick = async () => {
      ok.disabled = true;
      try {
        const r = await api("capture/batch", { method: "POST", body: { tabs: tabs.map((t) => ({ url: t.url, title: t.title })) } });
        const n = r.created?.length ?? tabs.length;
        f.replaceChildren(h("span", { class: "muted", style: "font-size:12.5px" }, `${n} ${n === 1 ? "aba salva" : "abas salvas"}${r.duplicates?.length ? ` · ${r.duplicates.length} já estavam no LinkBase` : ""}.`));
      } catch (e) {
        f.replaceChildren(h("span", { class: "muted", style: "font-size:12.5px;color:var(--bad)" }, e.message));
      }
    };
  };
  f.append(all);
  queueCount().then((n) => {
    if (!n) return;
    const q = h("button", { class: "btn ghost sm", title: "Enviar agora" }, `${n} na fila`);
    q.onclick = async () => { q.disabled = true; const r = await flush(); q.textContent = r.left ? `${r.left} na fila` : "Fila enviada"; };
    f.append(q);
  });
  return f;
}

init().catch(errorView);
