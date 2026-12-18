"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, bus, changed, toast, useApi } from "@/client/api";
import { idb } from "@/client/idb";
import { syncDown, flushOutbox, outboxCount, prepararSaida, sairDoAparelho } from "@/client/sync";
import { Icon } from "@/components/icons";
import { Dialog, Seg, Toggle, fmtDate } from "@/components/ui";
import { confirmDialog } from "@/components/Shell";
import { ExtensionTokens, AssistantTokenMaker } from "@/components/ExtensionTokens";
import { ConnectPanel } from "@/components/ConnectPanel";
import { Admin } from "@/components/Admin";
import { NaoAplicadas } from "@/components/NaoAplicadas";
import { PlanUsage } from "@/components/PlanUsage";
import Link from "next/link";

type Settings = {
  appearance: { theme: "dark" | "light" | "system" };
  processing: { autoAnalyze: boolean; checkIntervalDays: number; autoReanalyzeOnChange: boolean };
  ai: { enabled: boolean; useInAutoProcessing: boolean; useInAssistant: boolean; semanticSearch: boolean; allowPrivateToExternal: boolean; maxCallsPerDay: number; maxMonthlyUsd: number; maxMonthlyTokens: number; prices: Record<string, { input: number; output: number }> };
  privacy: { privateByDefaultForFiles: boolean };
  notifications: { pushOnBatchDone: boolean };
};
type Provider = { id: string; kind: string; label: string | null; base_url: string | null; model: string | null; embed_model: string | null; enabled: boolean; has_key: boolean; priority: number };

const KINDS: Record<string, string> = { openai: "OpenAI", anthropic: "Anthropic (Claude)", gemini: "Google Gemini", groq: "Groq", ollama: "Ollama (local)", compatible: "API compatível com OpenAI" };
const SECTIONS = [["aparencia", "Aparência"], ["processamento", "Processamento"], ["ia", "Inteligência artificial"], ["integracoes", "Integrações e celular"], ["dados", "Importação, exportação e backup"], ["privacidade", "Privacidade"], ["notificacoes", "Notificações"], ["plano", "Plano e uso"], ["conta", "Conta"], ["acesso", "Convites e usuários"], ["sobre", "Sincronização e sobre"]];

export default function SettingsPage() {
  const [tk, setTk] = useState(0);
  const { data: who } = useApi<{ admin: boolean }>("auth/me");
  const { data, setData } = useApi<{ settings: Settings; push: { enabled: boolean; publicKey: string | null }; github: { token: boolean } }>("settings");
  const s = data?.settings;
  const save = async (patch: Record<string, unknown>) => {
    try {
      const r = await api<{ settings: Settings }>("settings", { method: "PATCH", body: patch });
      setData({ ...data!, settings: r.settings });
      toast("Preferência salva.");
    } catch (e) { toast((e as Error).message, { error: true }); }
  };
  const setTheme = (t: Settings["appearance"]["theme"]) => {
    document.documentElement.dataset.theme = t;
    localStorage.setItem("lb.theme", t);
    save({ appearance: { theme: t } });
  };
  // Desktop: todas as seções abertas. Celular: só a primeira (ou a do endereço #seção), para a página não virar um rolo de 9.000 px.
  useLayoutEffect(() => {
    if (!s) return;
    const mobile = matchMedia("(max-width: 767px)").matches;
    const hash = decodeURIComponent(location.hash.slice(1));
    document.querySelectorAll<HTMLDetailsElement>("details[data-sec]").forEach((d, i) => { d.open = !mobile || d.id === hash || (!hash && i === 0); });
    if (hash) document.getElementById(hash)?.scrollIntoView();
    const onHash = () => { const d = document.getElementById(decodeURIComponent(location.hash.slice(1))) as HTMLDetailsElement | null; if (d?.matches("details[data-sec]")) { d.open = true; d.scrollIntoView(); } };
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, [!!s]); // eslint-disable-line react-hooks/exhaustive-deps
  const goSec = (e: React.MouseEvent, id: string) => {
    e.preventDefault();
    const d = document.getElementById(id) as HTMLDetailsElement | null;
    if (!d) return;
    d.open = true;
    history.replaceState(null, "", `#${id}`);
    d.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  };
  if (!s) return <div className="content"><div className="skeleton" style={{ height: 200 }} /></div>;
  return (
    <div className="content">
      <div className="page-head"><div><h1>Configurações</h1></div></div>
      <nav className="chips scroll settings-nav" style={{ marginBottom: 22 }} aria-label="Seções">{SECTIONS.filter(([id]) => id !== "acesso" || who?.admin).map(([id, l]) => <a key={id} className="chip" href={`#${id}`} onClick={(e) => goSec(e, id)}>{l}</a>)}</nav>
      <div className="stack-l">
        <Section id="aparencia" title="Aparência">
          <div className="setting"><div className="txt"><b>Tema</b><span>Escuro é o padrão do LinkBase. O claro mantém a mesma identidade.</span></div>
            <Seg label="Tema" value={s.appearance.theme} onChange={setTheme} options={[{ value: "dark", label: "Escuro" }, { value: "light", label: "Claro" }, { value: "system", label: "Sistema" }]} /></div>
        </Section>

        <Section id="processamento" title="Processamento automático">
          <Row title="Analisar novos links automaticamente" sub="Lê a página, metadados e APIs oficiais; classifica por regras locais (sem custo)." on={s.processing.autoAnalyze} set={(v) => save({ processing: { autoAnalyze: v } })} />
          <div className="setting"><div className="txt"><b>Verificar links a cada</b><span>Detecta links quebrados, redirecionamentos, repositórios arquivados e novas versões. Escolha "Nunca" para desativar.</span></div>
            <select className="select" aria-label="Verificar links a cada" style={{ width: "auto" }} value={s.processing.checkIntervalDays} onChange={(e) => save({ processing: { checkIntervalDays: Number(e.target.value) } })}>
              {[0, 7, 15, 30, 60, 90].map((d) => <option key={d} value={d}>{d ? `${d} dias` : "Nunca"}</option>)}
            </select></div>
          <Row title="Reanalisar quando o conteúdo mudar" sub="Desligado: apenas sinaliza na Caixa de entrada. Suas anotações e resumos anteriores nunca são substituídos sem histórico." on={s.processing.autoReanalyzeOnChange} set={(v) => save({ processing: { autoReanalyzeOnChange: v } })} />
        </Section>

        <Section id="ia" title="Inteligência artificial">
          <div className="notice" style={{ marginBottom: 8 }}><Icon name="info" /><div>O LinkBase funciona como biblioteca completa sem nenhuma chave. Com IA, os resumos ficam mais ricos, o assistente redige respostas e a busca passa a entender significado. Nenhuma chamada paga acontece sem você ativar e configurar. Não existe cota de IA compartilhada: cada conta usa a própria chave de API, e o custo é cobrado pelo provedor na conta de quem cadastrou a chave.</div></div>
          <Row title="Usar IA" sub="Interruptor geral." on={s.ai.enabled} set={(v) => save({ ai: { enabled: v } })} />
          <Row title="Na análise automática de novos links" sub="Desligado: a IA só é usada quando você pede (“Analisar com IA” na ficha)." on={s.ai.useInAutoProcessing} set={(v) => save({ ai: { useInAutoProcessing: v } })} disabled={!s.ai.enabled} />
          <Row title="No assistente" on={s.ai.useInAssistant} set={(v) => save({ ai: { useInAssistant: v } })} disabled={!s.ai.enabled} />
          <Row title="Busca semântica" sub="Requer um provedor com modelo de embeddings (OpenAI, Gemini, Ollama ou compatível)." on={s.ai.semanticSearch} set={(v) => save({ ai: { semanticSearch: v } })} disabled={!s.ai.enabled} />
          <div className="form-grid" style={{ marginTop: 10 }}>
            <Num label="Máx. de chamadas por dia" value={s.ai.maxCallsPerDay} onSave={(v) => save({ ai: { maxCallsPerDay: v } })} hint="0 bloqueia as chamadas de IA" />
            <Num label="Limite mensal estimado (US$)" value={s.ai.maxMonthlyUsd} step={0.5} onSave={(v) => save({ ai: { maxMonthlyUsd: v } })} hint="0 = sem limite por valor" />
            <Num label="Limite mensal de tokens" value={s.ai.maxMonthlyTokens} onSave={(v) => save({ ai: { maxMonthlyTokens: v } })} hint="0 = sem limite por tokens" />
          </div>
          <Usage />
          <Providers prices={s.ai.prices} onPrice={(id, p) => save({ ai: { prices: { ...s.ai.prices, [id]: p } } })} />
        </Section>

        <Section id="integracoes" title="Integrações e celular">
          <div className="setting"><div className="txt"><b>GitHub</b><span>{data?.github.token ? "Token configurado no servidor: até 5.000 consultas por hora." : "Sem token: 60 consultas por hora (suficiente para uso pessoal; importações grandes aguardam a liberação). Defina GITHUB_TOKEN no servidor para ampliar."}</span></div><span className={`seal ${data?.github.token ? "good" : ""}`}>{data?.github.token ? "Ativo" : "Público"}</span></div>
          <InstallAndShare />
          <div className="setting" style={{ flexWrap: "wrap" }}><div className="txt"><b>Extensão do navegador</b><span>Chrome e Edge no computador: salva a aba atual com texto, metadados, trechos e print, inclusive páginas com login.</span></div>
            <Link className="btn sm" href="/extensao"><Icon name="puzzle" /> Instalar e conectar</Link>
            <div style={{ width: "100%" }}><ExtensionTokens reloadKey={tk} /></div></div>
          <div className="setting" style={{ flexWrap: "wrap" }}><div className="txt"><b>Assistente externo (análises e imagens)</b><span>Token só para gravar análises e imagens nos seus registros e salvar links. Não exclui nada, não muda configurações e não enxerga outras contas. Para liberar em um token existente, use “Permitir análises” na lista acima.</span></div>
            <AssistantTokenMaker onCreated={() => setTk((x) => x + 1)} /></div>
          <div className="setting" style={{ flexWrap: "wrap" }}><div className="txt"><b>API e automações <span className="seal warn">experimental</span></b><span>Estado real de cada integração e tokens com permissões separadas (ler, salvar, buscar, exportar). Nada que exclua.</span></div>
            <ConnectPanel onCreated={() => setTk((x) => x + 1)} /></div>
        </Section>

        <Section id="dados" title="Importação, exportação e backup"><Backup /></Section>

        <Section id="privacidade" title="Privacidade">
          <Row title="Documentos enviados são privados por padrão" sub="Conteúdo privado não vai para provedores externos de IA, só para modelos locais (Ollama)." on={s.privacy.privateByDefaultForFiles} set={(v) => save({ privacy: { privateByDefaultForFiles: v } })} />
          <Row title="Permitir enviar conteúdo privado a IA externa" sub="Mantenha desligado, salvo necessidade explícita." on={s.ai.allowPrivateToExternal} set={async (v) => { if (!v || (await confirmDialog("Permitir envio de conteúdo privado a provedores externos?", { detail: "Documentos e notas marcados como privados poderão ser enviados ao provedor configurado.", confirm: "Permitir" }))) save({ ai: { allowPrivateToExternal: v } }); }} />
          <p className="label">Comandos, scripts e instaladores encontrados nos links nunca são executados. O servidor não contorna login nem bloqueios de acesso (a extensão lê, no seu navegador, as páginas que você abre, inclusive as logadas). <Link href="/privacidade">Termos e Política de Privacidade</Link>.</p>
        </Section>

        <Section id="notificacoes" title="Notificações"><Push enabled={!!data?.push.enabled} publicKey={data?.push.publicKey || null} on={s.notifications.pushOnBatchDone} set={(v) => save({ notifications: { pushOnBatchDone: v } })} /></Section>
        <Section id="plano" title="Plano e uso"><PlanUsage /></Section>
        <Section id="conta" title="Conta"><Account /></Section>
        {who?.admin && <Section id="acesso" title="Convites e usuários"><Admin /></Section>}
        <Section id="sobre" title="Sincronização e sobre"><SyncInfo /></Section>
      </div>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return <details id={id} data-sec className="panel sec"><summary><h2>{title}</h2><Icon name="chevronDown" className="sec-chev" /></summary>{children}</details>;
}
function Row({ title, sub, on, set, disabled }: { title: string; sub?: string; on: boolean; set: (v: boolean) => void; disabled?: boolean }) {
  return <div className="setting" style={disabled ? { opacity: 0.5, pointerEvents: "none" } : undefined}><div className="txt"><b>{title}</b>{sub && <span>{sub}</span>}</div><Toggle checked={on} onChange={set} label={title} /></div>;
}
function Num({ label, value, onSave, step = 1, hint }: { label: string; value: number; onSave: (v: number) => void; step?: number; hint?: string }) {
  const [v, setV] = useState(String(value));
  return <label className="field"><span>{label}</span><input className="input num" type="number" min={0} step={step} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => Number(v) !== value && onSave(Number(v) || 0)} />{hint && <span className="hint">{hint}</span>}</label>;
}

function Usage() {
  const { data } = useApi<{ month: { calls: number; cached: number; input_tokens: number; output_tokens: number; cost: number }; today: { calls: number } }>("ai/usage");
  if (!data) return null;
  return <div className="kpis" style={{ margin: "18px 0 6px" }}><div><b>{data.today.calls}</b>chamadas hoje</div><div><b>{data.month.calls}</b>no mês</div><div><b>{data.month.cached}</b>respostas do cache</div><div><b>{(data.month.input_tokens + data.month.output_tokens).toLocaleString("pt-BR")}</b>tokens no mês</div><div><b>US$ {data.month.cost.toFixed(3)}</b>custo estimado</div></div>;
}

function Providers({ prices, onPrice }: { prices: Record<string, { input: number; output: number }>; onPrice: (id: string, p: { input: number; output: number }) => void }) {
  const { data, reload } = useApi<{ providers: Provider[] }>("ai/providers");
  const { data: me } = useApi<{ admin: boolean }>("auth/me");
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [models, setModels] = useState<Record<string, string[]>>({});
  const add = async () => {
    try {
      await api("ai/providers", { body: form });
      setForm(null);
      reload();
      toast("Provedor adicionado. A chave fica cifrada no servidor.");
    } catch (e) { toast((e as Error).message, { error: true }); }
  };
  return (
    <div style={{ marginTop: 18 }}>
      <div className="section-head" style={{ flexWrap: "wrap", rowGap: 2 }}><h3 style={{ margin: 0 }}>Provedores</h3><button className="btn sm more" onClick={() => setForm({ kind: "anthropic" })}><Icon name="plus" /> Adicionar</button><span className="label" style={{ flexBasis: "100%" }}>Em ordem de prioridade; o próximo é usado se o anterior falhar.</span></div>
      {!data?.providers.length && <p className="muted">Nenhum provedor configurado.</p>}
      {data?.providers.map((p) => (
        <div key={p.id} className="setting" style={{ flexWrap: "wrap" }}>
          <div className="txt" style={{ minWidth: 220 }}><b>{p.label || KINDS[p.kind]}</b><span>{KINDS[p.kind]} · modelo {p.model || "—"}{p.embed_model ? ` · embeddings ${p.embed_model}` : ""}{p.has_key ? " · chave salva" : ""}</span></div>
          <div className="row-gap">
            <select className="select" style={{ width: 200, minHeight: 32 }} value={p.model || ""} onFocus={async () => { if (!models[p.id]) try { const r = await api<{ models: string[] }>(`ai/providers/${p.id}/models`); setModels((m) => ({ ...m, [p.id]: r.models })); } catch (e) { toast((e as Error).message, { error: true }); } }}
              onChange={async (e) => { await api(`ai/providers/${p.id}`, { method: "PATCH", body: { model: e.target.value } }); reload(); }} aria-label="Modelo">
              <option value={p.model || ""}>{p.model || "Escolher modelo…"}</option>
              {(models[p.id] || []).filter((m) => m !== p.model).map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
            <input className="input" style={{ width: 170, minHeight: 32 }} placeholder="Modelo de embeddings" defaultValue={p.embed_model || ""} onBlur={async (e) => { if (e.target.value !== (p.embed_model || "")) { await api(`ai/providers/${p.id}`, { method: "PATCH", body: { embed_model: e.target.value } }); reload(); } }} aria-label="Modelo de embeddings" />
            <label className="label row-gap" title="Preço por 1 milhão de tokens (entrada/saída) para estimar custo">US$/1M <input className="input num" style={{ width: 64, minHeight: 32 }} defaultValue={prices[p.id]?.input ?? ""} placeholder="ent." onBlur={(e) => onPrice(p.id, { input: Number(e.target.value) || 0, output: prices[p.id]?.output || 0 })} /> <input className="input num" style={{ width: 64, minHeight: 32 }} defaultValue={prices[p.id]?.output ?? ""} placeholder="saída" onBlur={(e) => onPrice(p.id, { input: prices[p.id]?.input || 0, output: Number(e.target.value) || 0 })} /></label>
            <button className="btn sm" onClick={async () => { const r = await api<{ ok: boolean; error?: string; ms?: number }>(`ai/providers/${p.id}/test`, { method: "POST" }); toast(r.ok ? `Conexão ok (${r.ms} ms).` : `Falhou: ${r.error}`, { error: !r.ok }); }}>Testar</button>
            <Toggle checked={p.enabled} label="Ativo" onChange={async (v) => { await api(`ai/providers/${p.id}`, { method: "PATCH", body: { enabled: v } }); reload(); }} />
            <button className="btn sm ghost danger" aria-label="Remover provedor" onClick={async () => { if (await confirmDialog("Remover este provedor e sua chave?", { danger: true, confirm: "Remover" })) { await api(`ai/providers/${p.id}`, { method: "DELETE" }); reload(); } }}><Icon name="trash" /></button>
          </div>
        </div>
      ))}
      {form && (
        <Dialog title="Adicionar provedor de IA" onClose={() => setForm(null)} footer={<><button className="btn" onClick={() => setForm(null)}>Cancelar</button><button className="btn primary" onClick={add}>Adicionar</button></>}>
          <div className="stack">
            <label className="field"><span>Provedor</span><select className="select" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{Object.entries(KINDS).filter(([k]) => k !== "ollama" || me?.admin).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            {form.kind !== "ollama" && <label className="field"><span>Chave de API{form.kind === "compatible" ? " (opcional)" : ""}</span><input className="input" type="password" autoComplete="off" value={form.api_key || ""} onChange={(e) => setForm({ ...form, api_key: e.target.value })} /><span className="hint">Guardada cifrada (AES-256-GCM) e nunca devolvida ao navegador.</span></label>}
            {(form.kind === "ollama" || form.kind === "compatible") && <label className="field"><span>URL base</span><input className="input" placeholder={form.kind === "ollama" ? "http://127.0.0.1:11434" : "https://…/v1"} value={form.base_url || ""} onChange={(e) => setForm({ ...form, base_url: e.target.value })} /></label>}
            <div className="form-grid">
              <label className="field"><span>Modelo</span><input className="input" placeholder={form.kind === "anthropic" ? "claude-haiku-5-5" : "Escolha após salvar (lista do provedor)"} value={form.model || ""} onChange={(e) => setForm({ ...form, model: e.target.value })} /></label>
              <label className="field"><span>Modelo de embeddings (opcional)</span><input className="input" value={form.embed_model || ""} onChange={(e) => setForm({ ...form, embed_model: e.target.value })} /></label>
            </div>
            <label className="field"><span>Nome (opcional)</span><input className="input" value={form.label || ""} onChange={(e) => setForm({ ...form, label: e.target.value })} /></label>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function InstallAndShare() {
  const [deferred, setDeferred] = useState<(Event & { prompt: () => void }) | null>(null);
  const [origin, setOrigin] = useState("");
  const [standalone, setStandalone] = useState(false);
  useEffect(() => {
    setOrigin(location.origin);
    setStandalone(matchMedia("(display-mode: standalone)").matches);
    const h = (e: Event) => { e.preventDefault(); setDeferred(e as Event & { prompt: () => void }); };
    window.addEventListener("beforeinstallprompt", h);
    return () => window.removeEventListener("beforeinstallprompt", h);
  }, []);
  const bookmarklet = `javascript:(()=>{location.href='${origin}/compartilhar?url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title)})()`;
  return (
    <>
      <div className="setting"><div className="txt"><b>Instalar como aplicativo</b><span>{standalone ? "Você já está usando a versão instalada." : "Abre em janela própria, aparece na tela inicial e funciona offline. No iPhone: Compartilhar → Adicionar à Tela de Início."}</span></div>
        {deferred ? <button className="btn primary sm" onClick={() => deferred.prompt()}><Icon name="install" /> Instalar</button> : <span className="seal">{standalone ? "Instalado" : "Pelo navegador"}</span>}</div>
      <div className="setting"><div className="txt"><b>Compartilhar do Android</b><span>Com o LinkBase instalado pela tela inicial, ele já aparece no menu Compartilhar de qualquer app: Instagram, Chrome, YouTube, WhatsApp, Threads. Nada a configurar.</span></div><span className="seal good">Automático</span></div>
      <div className="setting" style={{ flexWrap: "wrap" }}><div className="txt"><b>Compartilhar do iPhone</b><span>O Safari não oferece esse recurso a web apps. Um atalho de duas ações põe <b>Salvar no LinkBase</b> na folha de compartilhamento do iOS.</span></div>
        <Link className="btn sm" href="/atalho"><Icon name="device" /> Montar o atalho</Link></div>
      <div className="setting"><div className="txt"><b>Botão “Salvar no LinkBase” para o navegador</b><span>Arraste para a barra de favoritos do computador.</span></div>
        {/* eslint-disable-next-line react/jsx-no-script-url */}
        <a className="btn sm" href={bookmarklet} onClick={(e) => { e.preventDefault(); toast("Arraste este botão para a barra de favoritos."); }}>Salvar no LinkBase</a></div>
    </>
  );
}

function Backup() {
  const file = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const restore = async (f: File) => {
    try {
      const data = JSON.parse(await f.text());
      if (mode === "replace" && !(await confirmDialog("Substituir toda a biblioteca por este backup?", { detail: "Os registros atuais serão movidos para a lixeira (exclusão lógica).", danger: true, confirm: "Substituir" }))) return;
      const r = await api<{ items: number; skipped: number; collections: number; projects: number; prompts: number; blocked?: number; promptsIgnorados?: number; colecoesIgnoradas?: number; semArquivos?: number }>("backup/restore", { body: { data, mode } });
      // "já existiam" é só de referências; prompts e coleções com o mesmo nome têm aviso próprio.
      const pi = r.promptsIgnorados || 0, ci = r.colecoesIgnoradas || 0;
      const prompts = pi ? ` ${pi === 1 ? "1 prompt com o mesmo nome já existia e foi mantido" : `${pi} prompts com o mesmo nome já existiam e foram mantidos`} como estava, sem importar as versões do backup.` : "";
      const colecoes = ci ? ` ${ci === 1 ? "1 coleção com o mesmo nome já existia" : `${ci} coleções com o mesmo nome já existiam`}: as referências do backup foram adicionadas a ${ci === 1 ? "ela" : "elas"}.` : "";
      const sem = r.semArquivos ? ` ${r.semArquivos === 1 ? "1 referência voltou" : `${r.semArquivos} referências voltaram`} sem o arquivo, print ou imagem original: o backup não carrega arquivos.` : "";
      toast(`Restaurado: ${r.items} referências (${r.skipped} já existiam), ${r.collections} coleções, ${r.projects} projetos, ${r.prompts} prompts.${prompts}${colecoes}${sem}${r.blocked ? ` ${r.blocked} item(ns) ficaram de fora: limite do plano.` : ""}`);
      changed();
    } catch (e) { toast((e as Error).message, { error: true }); }
  };
  return (
    <>
      <div className="setting"><div className="txt"><b>Exportar biblioteca</b><span>JSON é o backup completo (inclui projetos, coleções, prompts, relações e histórico; não inclui chaves de API, arquivos, prints nem imagens: ao restaurar, essas referências voltam com o texto e as anotações, sem o arquivo original).</span></div>
        <div className="row-gap">{["json", "csv", "html", "md"].map((f) => <a key={f} className="btn sm" href={`/api/export?format=${f}`} download><Icon name="download" /> {f.toUpperCase()}</a>)}</div></div>
      <div className="setting"><div className="txt"><b>Restaurar backup</b><span>Mesclar mantém o que já existe e ignora endereços repetidos.</span></div>
        <div className="row-gap"><Seg label="Modo" value={mode} onChange={setMode} options={[{ value: "merge", label: "Mesclar" }, { value: "replace", label: "Substituir" }]} />
          <input ref={file} type="file" accept=".json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) restore(f); }} />
          <button className="btn sm" onClick={() => file.current?.click()}><Icon name="upload" /> Escolher backup</button></div></div>
      <div className="setting"><div className="txt"><b>Importar links e listas</b><span>WhatsApp, favoritos, CSV, JSON, Markdown, TXT e PDFs.</span></div><a className="btn sm" href="/importar">Abrir importação</a></div>
    </>
  );
}

function Push({ enabled, publicKey, on, set }: { enabled: boolean; publicKey: string | null; on: boolean; set: (v: boolean) => void }) {
  const subscribe = async () => {
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) return toast("Este navegador não suporta notificações push. No iPhone, instale o app na Tela de Início primeiro.", { error: true });
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return toast("Permissão de notificação negada.", { error: true });
      const reg = await navigator.serviceWorker.ready;
      const key = Uint8Array.from(atob(publicKey!.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(publicKey!.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      await api("push/subscribe", { body: sub.toJSON() });
      set(true);
      await api("push/test", { method: "POST" });
    } catch (e) { toast((e as Error).message, { error: true }); }
  };
  if (!enabled) return <p className="muted" style={{ margin: 0 }}>Notificações push não estão configuradas no servidor (variáveis VAPID). Veja a documentação.</p>;
  return <div className="setting"><div className="txt"><b>Avisar quando um lote terminar de ser processado</b><span>Opcional. Pede permissão ao navegador somente agora.</span></div>{on ? <Toggle checked={on} onChange={set} label="Notificações" /> : <button className="btn sm" onClick={subscribe}><Icon name="bell" /> Ativar</button>}</div>;
}

function Account() {
  const { data: me } = useApi<{ user: { email: string; name: string | null } }>("auth/me");
  const { data: sess, reload } = useApi<{ sessions: { id: string; user_agent: string; last_seen_at: string }[] }>("auth/sessions");
  const [pw, setPw] = useState({ current: "", next: "" });
  return (
    <>
      <div className="setting"><div className="txt"><b>{me?.user.name || "Conta"}</b><span>{me?.user.email}</span></div>
        <button className="btn sm" onClick={async () => { if (!(await prepararSaida(confirmDialog))) return; await api("auth/logout", { method: "POST" }); await sairDoAparelho(); await idb.clear("meta"); if ("caches" in window) for (const k of await caches.keys()) await caches.delete(k); location.href = "/"; }}><Icon name="logout" /> Sair</button></div>
      <div className="setting" style={{ flexWrap: "wrap" }}><div className="txt"><b>Alterar senha</b><span>Encerra as outras sessões.</span></div>
        <div className="row-gap"><input className="input" type="password" placeholder="Senha atual" autoComplete="current-password" style={{ width: 160 }} value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /><input className="input" type="password" placeholder="Nova senha (10+)" autoComplete="new-password" style={{ width: 170 }} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
          <button className="btn sm" disabled={!pw.current || pw.next.length < 10} onClick={async () => { try { await api("auth/password", { body: pw }); toast("Senha alterada."); setPw({ current: "", next: "" }); reload(); } catch (e) { toast((e as Error).message, { error: true }); } }}>Alterar</button></div></div>
      <div className="setting" style={{ display: "block" }}><div className="txt"><b>Dispositivos conectados</b></div>
        {sess?.sessions.map((x) => <div key={x.id} className="mini"><Icon name="device" size={15} /><span className="ellipsis" style={{ flex: 1 }}>{x.user_agent?.replace(/\(.*?\)/, "").slice(0, 70) || "Dispositivo"}</span><span className="muted num" style={{ fontSize: "calc(12.5 * var(--u))" }}>{fmtDate(x.last_seen_at, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span></div>)}
        <button className="btn sm" style={{ marginTop: 10 }} onClick={async () => { await api("auth/logout-others", { method: "POST" }); reload(); toast("Outras sessões encerradas."); }}>Encerrar as outras sessões</button></div>
      <DeleteAccount />
    </>
  );
}

function DeleteAccount() {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ password: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await api("auth/delete-account", { body: f });
      for (const st of ["items", "collections", "projects", "prompts", "outbox", "meta"] as const) await idb.clear(st);
      if ("caches" in window) for (const k of await caches.keys()) await caches.delete(k);
      location.href = "/login";
    } catch (e) { toast((e as Error).message, { error: true }); setBusy(false); }
  };
  return (
    <>
      <div className="setting"><div className="txt"><b>Excluir minha conta</b><span>Apaga de forma definitiva sua biblioteca, anotações, arquivos, projetos, coleções, prompts, chaves de IA e conexões. Antes, exporte seus dados em “Importação, exportação e backup”.</span></div>
        <button className="btn sm danger" onClick={() => setOpen(true)}><Icon name="trash" /> Excluir conta</button></div>
      {open && (
        <Dialog title="Excluir a conta definitivamente?" onClose={() => setOpen(false)}
          footer={<><button className="btn" onClick={() => setOpen(false)}>Cancelar</button><button className="btn danger" disabled={busy || !f.password || f.confirm !== "EXCLUIR"} onClick={run}>{busy ? <span className="spinner" /> : <Icon name="trash" />} Excluir tudo</button></>}>
          <div className="stack">
            <p className="muted" style={{ margin: 0 }}>Esta ação não pode ser desfeita. Tudo o que você guardou no LinkBase será apagado do servidor e deste dispositivo.</p>
            <label className="field"><span>Sua senha</span><input className="input" type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
            <label className="field"><span>Digite EXCLUIR para confirmar</span><input className="input" autoComplete="off" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} /></label>
          </div>
        </Dialog>
      )}
    </>
  );
}

function SyncInfo() {
  const [info, setInfo] = useState<{ last?: string; local: number; outbox: number; parcial?: boolean }>({ local: 0, outbox: 0 });
  const load = async () => setInfo({ last: await idb.meta.get<string>("lastSync"), local: (await idb.all("items")).length, outbox: await outboxCount(), parcial: !!(await idb.meta.get("cursor")) });
  useEffect(() => { load(); return bus.on("synced", load); }, []);
  return (
    <>
      <div className="setting"><div className="txt"><b>Neste dispositivo</b><span>{info.local} referências disponíveis offline · última sincronização {info.last ? fmtDate(info.last, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—"} · {info.outbox} alteração(ões) aguardando envio{info.parcial ? " · cópia incompleta: continua sozinha quando a conexão voltar" : ""}</span></div>
        <button className="btn sm" onClick={async () => { await flushOutbox(); await syncDown(); load(); toast("Sincronizado."); }}><Icon name="refresh" /> Sincronizar agora</button></div>
      <div className="setting"><div className="txt"><b>Limpar dados locais</b><span>Remove a cópia offline deste dispositivo (os dados no servidor não são afetados).</span></div>
        <button className="btn sm" onClick={async () => { await idb.clear("items"); await idb.meta.set("since", null); await idb.meta.set("cursor", null); await syncDown(); load(); toast("Cópia local recriada."); }}>Recriar cópia local</button></div>
      <NaoAplicadas />
      <p className="label">LinkBase 1.0 · PWA · Next.js + PostgreSQL. Atalhos: ⌘/Ctrl+K pesquisar, N adicionar, G+B biblioteca, ? ajuda.</p>
    </>
  );
}
