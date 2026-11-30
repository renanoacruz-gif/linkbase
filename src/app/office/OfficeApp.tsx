"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, bus, HttpError, toast } from "@/client/api";
import { Icon, Logo } from "@/components/icons";
import { Dialog, Seg, fmtDate } from "@/components/ui";

// ---------- Tipos e rótulos ----------
type St = "backlog" | "planejada" | "autorizada" | "em_execucao" | "em_validacao" | "concluida" | "bloqueada" | "cancelada" | "falha";
type Task = { id: string; code: string; department_id: string; department: string; title: string; description: string | null; objective: string | null; priority: string; level: number; status: St; resume_status: St | null; due_at: string | null; next_action: string | null; updated_at: string; evidence_count: number; open_deps: number };
type Dept = { id: string; ord: number; name: string; agent_name: string; agent_role: string; wave: number; open: number; blocked: number; overdue: number; awaiting: number };
type DeptFull = Dept & { mission: string; responsibilities: string[]; indicators: string[]; limits: string; sources_note: string };
type Log = { id: string; at: string; actor_kind: string; action: string; tool?: string | null; target: string | null; result: string; evidence?: string | null; detail: Record<string, unknown> };
type Metric = { department_id: string; tool_id: string; key: string; label: string; indicator: string | null; value: number | null; text_value: string | null; unit: string | null; kind: "real" | "estimativa" | "hipotese"; source: string; period_start: string | null; period_end: string | null; collected_at: string; prev_value: number | null; prev_at: string | null };
type ToolInfo = { id: string; name: string; source: string; integration: string; connected: boolean; needs: string };
type Run = { id: string; tool_id: string; trigger: string; status: "ok" | "erro"; finished_at: string; duration_ms: number; error: string | null; metrics_count: number };
type Integration = { id: string; name: string; connected: boolean; needs: string };
type Finding = { id: string; kind: string; severity: "info" | "atencao" | "critico"; department_id: string | null; task_id: string | null; title: string; detail: string; first_seen_at: string };
type Cycle = { id: string; window_key: string; trigger: "manual" | "agendado"; status: "em_andamento" | "completo" | "parcial"; started_at: string; finished_at: string | null; ok: number; erro: number; negado: number; sem_fonte: number; pendentes: number };
type Step = { id: string; department: string; tool_id: string; status: string; attempts: number; run_after: string; last_error: string | null };
type Overview = { departments: Dept[]; totals: Record<string, number>; desk: Record<"approvals" | "validations" | "blocked" | "overdue" | "failed", Task[]>; activity: Log[]; headline: Metric[]; integrations: Integration[]; findings: Finding[] };
type Status = { mfa: "ausente" | "pendente" | "ativa"; elevated: boolean; expires_at: string | null; session_minutes: number };
type Detail = { task: Task; deps: Pick<Task, "id" | "code" | "title" | "status">[]; dependents: Pick<Task, "id" | "code" | "title" | "status">[]; evidence: { id: string; kind: string; ref: string; note: string | null; created_at: string }[]; history: Log[]; allowed: St[] };

const FLOW: St[] = ["backlog", "planejada", "autorizada", "em_execucao", "em_validacao", "concluida"];
const SIDE: St[] = ["bloqueada", "falha", "cancelada"];
const ST: Record<St, string> = { backlog: "Backlog", planejada: "Planejada", autorizada: "Autorizada", em_execucao: "Em execução", em_validacao: "Em validação", concluida: "Concluída", bloqueada: "Bloqueada", cancelada: "Cancelada", falha: "Falha" };
const ST_TONE: Record<St, string> = { backlog: "", planejada: "", autorizada: "lime", em_execucao: "lime", em_validacao: "warn", concluida: "good", bloqueada: "bad", cancelada: "", falha: "bad" };
const PRIO: Record<string, string> = { critica: "Crítica", alta: "Alta", media: "Média", baixa: "Baixa" };
const LEVEL: Record<number, string> = { 1: "Nível 1 · autônomo", 2: "Nível 2 · aprovação", 3: "Nível 3 · crítico" };
const ACTION: Record<string, string> = {
  "tarefa.criar": "Tarefa criada", "tarefa.transicao": "Mudança de estado", "tarefa.autorizar": "Autorização do CEO", "tarefa.rejeitar": "Rejeição do CEO", "tarefa.editar": "Edição",
  "tarefa.responsavel": "Mudança de responsável", "tarefa.evidencia": "Evidência anexada", "tarefa.dependencia": "Dependência criada", "tarefa.dependencia.remover": "Dependência removida",
  "mfa.configurar": "Segundo fator: configuração iniciada", "mfa.ativar": "Segundo fator ativado", "mfa.codigo": "Código do segundo fator recusado", "office.entrar": "Entrada no Office", "office.bloquear": "Office bloqueado", "coleta.executar": "Coleta de dados",
  "ciclo.abrir": "Ciclo aberto", "ciclo.concluir": "Ciclo concluído", "reuniao.abrir": "Prestação de contas aberta", "reuniao.consolidar": "Prestação de contas consolidada", "relatorio.gerar": "Relatório gerado",
  "reuniao.configurar": "Ciclo de prestação de contas reconfigurado", "reuniao.nota": "Encaminhamento registrado", "acesso.negado": "Outra conta tentou abrir o Office", "achado.abrir": "Cobrança do orquestrador", "achado.resolver": "Achado resolvido", "tarefa.liberada": "Liberada: dependência concluída",
  "financeiro.lancar": "Lançamento financeiro", "financeiro.anular": "Lançamento anulado", "roadmap.criar": "Item de roadmap criado", "roadmap.atualizar": "Roadmap atualizado", "seguranca.atestar": "Status de segurança atestado",
};
const VIEWS: { id: string; label: string; long: string; icon: string; group?: string }[] = [
  { id: "recepcao", label: "Recepção", long: "Recepção", icon: "home" },
  { id: "diretoria", label: "Diretoria", long: "Sala da Diretoria", icon: "star" },
  { id: "inteligencia", label: "Inteligência", long: "Inteligência", icon: "sparkles" },
  { id: "reunioes", label: "Reuniões", long: "Sala de Reuniões", icon: "clock" },
  { id: "salas", label: "Salas", long: "Departamentos", icon: "grid" },
  { id: "operacoes", label: "Operações", long: "Centro de Operações", icon: "list" },
  { id: "financeiro", label: "Financeiro", long: "Centro Financeiro", icon: "table", group: "Centros" },
  { id: "roadmap", label: "Desenvolvimento", long: "Sala de Desenvolvimento", icon: "map" },
  { id: "seguranca", label: "Segurança", long: "Centro de Segurança", icon: "lock" },
  { id: "arquivo", label: "Arquivo", long: "Arquivo Corporativo", icon: "folder" },
];
// No celular a barra inferior tem cinco lugares. A Inteligência abre pela pergunta no topo da Recepção; os centros e o Arquivo, pelos atalhos logo abaixo do título dela e pela sala do departamento.
const TABS = VIEWS.filter((x) => ["recepcao", "diretoria", "reunioes", "salas", "operacoes"].includes(x.id));
const CENTER: Record<string, [string, string]> = { financeiro: ["#financeiro", "Centro Financeiro"], engenharia: ["#roadmap", "Sala de Desenvolvimento"], seguranca: ["#seguranca", "Centro de Segurança"] };
const WHEN: Intl.DateTimeFormatOptions = { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" };
const overdue = (t: Task) => !!t.due_at && !["concluida", "cancelada"].includes(t.status) && new Date(t.due_at) < new Date();

function logText(l: Log) {
  const d = l.detail || {};
  const parts: string[] = [];
  if (d.de && d.para) parts.push(`${ST[d.de as St] || d.de} → ${ST[d.para as St] || d.para}`);
  if (d.depende_de) parts.push(`depende de ${d.depende_de}`);
  if (d.dependia_de) parts.push(`dependia de ${d.dependia_de}`);
  if (Array.isArray(d.campos)) parts.push(`campos: ${d.campos.join(", ")}`);
  if (d.tipo) parts.push(String(d.tipo));
  if (d.observacao) parts.push(`"${d.observacao}"`);
  if (d.titulo) parts.push(String(d.titulo));
  if (d.concluida) parts.push(`${d.concluida} concluída`);
  if (d.estado) parts.push(`${d.estado}: ${d.ok ?? 0} ok, ${d.erro ?? 0} com erro, ${d.sem_fonte ?? 0} sem fonte`);
  if (l.action === "coleta.executar") parts.push([l.tool, d.metricas !== undefined ? `${d.metricas} métricas` : "", d.erro || d.motivo || ""].filter(Boolean).join(" · "));
  return parts.join(" · ");
}

// Sessão do Office expirada no meio do uso: volta para a portaria.
async function call<T = Record<string, unknown>>(path: string, opts?: Parameters<typeof api>[1]) {
  try {
    return await api<T>(path, opts);
  } catch (e) {
    if (e instanceof HttpError && e.status === 403 && (e.data as { codigo?: string } | undefined)?.codigo === "MFA_NECESSARIA") bus.emit("office-locked");
    throw e;
  }
}
const fail = (e: unknown) => toast((e as Error).message || "Não foi possível concluir.", { error: true });

function useLoad<T>(path: string | null, rev: number) {
  const [data, setData] = useState<T | null>(null);
  useEffect(() => {
    if (!path) return;
    let live = true;
    call<T>(path).then((d) => { if (live) { setData(d); bus.emit("office-load", { path, ok: true }); } }, (e) => { if (live) bus.emit("office-load", { path, ok: false }); fail(e); });
    return () => { live = false; bus.emit("office-load", { path, ok: true }); };
  }, [path, rev]);
  return data;
}

function useHash() {
  const [h, setH] = useState("");
  useEffect(() => {
    const read = () => setH(location.hash.slice(1));
    read();
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);
  return h;
}

const Seal = ({ tone, children }: { tone?: string; children: ReactNode }) => <span className={`seal ${tone || ""}`}>{children}</span>;

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
function fmtVal(v: number | null, text: string | null, unit: string | null) {
  if (v === null || v === undefined) {
    if (!text) return "—";
    if (/^\d{4}-\d\d-\d\dT/.test(text)) return fmtDate(text, WHEN);
    return /^[0-9a-f]{40}$/.test(text) ? text.slice(0, 7) : text;
  }
  if (unit === "bytes" && v === 0) return "0 MB";
  if (unit === "bytes") return v >= 1024 ** 3 ? `${(v / 1024 ** 3).toFixed(2)} GB` : `${(v / 1024 ** 2).toFixed(1)} MB`;
  if (unit === "USD") return `US$ ${v.toFixed(2)}`;
  if (unit === "BRL") return brl(v);
  return `${v.toLocaleString("pt-BR")}${unit ? ` ${unit}` : ""}`;
}
const KIND: Record<string, string> = { estimativa: "Estimativa", hipotese: "Hipótese" };
function change(m: Metric) {
  if (m.value === null || m.prev_value === null || m.prev_value === m.value) return "";
  const pct = m.prev_value ? ` (${m.value > m.prev_value ? "+" : ""}${(((m.value - m.prev_value) / Math.abs(m.prev_value)) * 100).toFixed(0)}%)` : "";
  return ` · antes ${fmtVal(m.prev_value, null, m.unit)}${pct}`;
}
const period = (m: Metric) => (m.period_start && m.period_end ? ` · período ${fmtDate(m.period_start, { day: "2-digit", month: "short" })} a ${fmtDate(m.period_end, { day: "2-digit", month: "short" })}` : "");

function MetricRow({ m }: { m: Metric }) {
  return (
    <div className="of-metric">
      <span>{m.label}{m.kind !== "real" && <> <Seal tone="warn">{KIND[m.kind]}</Seal></>}</span>
      <b className="num">{fmtVal(m.value, m.text_value, m.unit)}</b>
      <small>{m.source}{period(m)} · coletado {fmtDate(m.collected_at, WHEN)}{change(m)}</small>
    </div>
  );
}

function useCollect(mutated: () => void) {
  const [busy, setBusy] = useState(false);
  const run = async (department_id?: string) => {
    setBusy(true);
    try {
      const { results } = await call<{ results: { status: string }[] }>("office/collect", { body: department_id ? { department_id } : {} });
      const ok = results.filter((r) => r.status === "ok").length, err = results.filter((r) => r.status === "erro").length, off = results.filter((r) => r.status === "nao_conectado").length;
      toast(`${ok} ${ok === 1 ? "coleta concluída" : "coletas concluídas"}${err ? `, ${err} com erro` : ""}${off ? `, ${off} sem fonte conectada` : ""}.`, { error: err > 0 });
      mutated();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return { busy, run };
}

// ---------- Página ----------
export default function OfficeApp() {
  const [st, setSt] = useState<Status | null>(null);
  const [denied, setDenied] = useState<string | null>(null);
  const [toasts, setToasts] = useState<{ id: number; msg: string; error?: boolean }[]>([]);
  // 404 aqui significa sessão encerrada ou conta sem acesso: recarrega uma vez (o servidor manda para o login ou responde 404) e, se persistir, não mostra nada do Office.
  const refresh = useCallback(() => api<Status>("office/status").then((d) => { try { sessionStorage.removeItem("office.reload"); } catch { /* sem armazenamento */ } setSt(d); }, (e) => {
    let again = false;
    try { again = e instanceof HttpError && e.status === 404 && !sessionStorage.getItem("office.reload"); if (again) sessionStorage.setItem("office.reload", "1"); } catch { /* sem armazenamento */ }
    if (again) location.reload(); else setDenied("Página não disponível.");
  }), []);
  useEffect(() => {
    refresh();
    const off = [
      bus.on("office-locked", () => refresh()),
      bus.on("toast", (t) => {
        const tt = t as { id: number; msg: string; error?: boolean };
        setToasts((l) => [...l.slice(-2), tt]);
        setTimeout(() => setToasts((l) => l.filter((x) => x.id !== tt.id)), 5200);
      }),
    ];
    return () => off.forEach((f) => f());
  }, [refresh]);

  return (
    <div className="office">
      {denied ? (
        <div className="of-gate"><div className="card"><Logo size={32} /><h1>LinkBase Office</h1><p>{denied}</p><a className="btn" href="/">Voltar ao LinkBase</a></div></div>
      ) : !st ? (
        <div className="of-gate"><span className="spinner" aria-label="Carregando" /></div>
      ) : !st.elevated ? (
        <Gate st={st} onDone={refresh} />
      ) : (
        <Office st={st} onLock={() => api("office/lock", { method: "POST" }).then(refresh, fail)} onExpire={refresh} />
      )}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast${t.error ? " err" : ""}`}><Icon name={t.error ? "warning" : "check"} size={18} /><span>{t.msg}</span></div>
        ))}
      </div>
    </div>
  );
}

// ---------- Portaria: segundo fator ----------
function Gate({ st, onDone }: { st: Status; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const enroll = st.mfa !== "ativa";
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); } catch (e) { fail(e); setCode(""); } finally { setBusy(false); }
  };
  const start = () => run(async () => setSetup(await api<{ secret: string; uri: string }>("office/mfa/setup", { body: { password } })));
  const enter = () => run(async () => { await api(enroll ? "office/mfa/confirm" : "office/mfa/verify", { body: { code } }); onDone(); });
  const codeField = (
    <label className="field">
      <span>Código de 6 dígitos do aplicativo autenticador</span>
      <input id="office-code" className="input of-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000" value={code} autoFocus
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} onKeyDown={(e) => e.key === "Enter" && code.length === 6 && enter()} />
    </label>
  );
  return (
    <div className="of-gate">
      <div className="card">
        <div className="row-gap"><Logo size={30} /><Seal tone="lime">Office</Seal></div>
        {!enroll ? (
          <>
            <h1>Confirme que é você</h1>
            <p>O escritório guarda decisões e informações estratégicas. A entrada pede o segundo fator e vale por {st.session_minutes} minutos.</p>
            {codeField}
            <button className="btn primary block" disabled={busy || code.length !== 6} onClick={enter}>Entrar no Office</button>
          </>
        ) : !setup ? (
          <>
            <h1>Ative o segundo fator</h1>
            <p>Antes da primeira entrada, vincule um aplicativo autenticador (Google Authenticator, 1Password, Authy). Confirme sua senha para começar.</p>
            <label className="field"><span>Sua senha do LinkBase</span>
              <input id="office-password" className="input" type="password" autoComplete="current-password" value={password} autoFocus onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === "Enter" && password && start()} />
            </label>
            <button className="btn primary block" disabled={busy || !password} onClick={start}>Gerar chave</button>
          </>
        ) : (
          <>
            <h1>Cadastre a chave no aplicativo</h1>
            <p>No autenticador, escolha inserir chave manualmente (tipo: baseada em tempo) e digite:</p>
            <div className="of-secret" aria-label="Chave do segundo fator">{setup.secret.match(/.{1,4}/g)?.join(" ")}</div>
            <div className="row-gap">
              <button className="btn sm" onClick={() => navigator.clipboard.writeText(setup.secret).then(() => toast("Chave copiada."), () => toast("Não foi possível copiar. Selecione e copie.", { error: true }))}><Icon name="copy" /> Copiar chave</button>
              <a className="btn sm" href={setup.uri}><Icon name="external" /> Abrir no autenticador</a>
            </div>
            <p className="muted">A chave aparece só agora. Depois de confirmar, ela não é exibida de novo.</p>
            {codeField}
            <button className="btn primary block" disabled={busy || code.length !== 6} onClick={enter}>Confirmar e entrar</button>
          </>
        )}
        <a className="btn ghost sm" href="/">Voltar ao LinkBase</a>
      </div>
    </div>
  );
}

// ---------- Escritório ----------
function Office({ st, onLock, onExpire }: { st: Status; onLock: () => void; onExpire: () => void }) {
  const hash = useHash();
  const view = hash.startsWith("sala-") ? "salas" : hash.startsWith("reuniao-") ? "reunioes" : VIEWS.some((x) => x.id === hash) ? hash : "recepcao";
  const [rev, setRev] = useState(0);
  const mutated = useCallback(() => setRev((n) => n + 1), []);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState<string | null>(null); // departamento pré-selecionado ("" = nenhum)
  const ov = useLoad<Overview>("office/overview", rev);

  // Cargas que falharam: aviso fixo com "Tentar de novo" (o toast some em segundos e a sala ficaria em esqueleto).
  const [failed, setFailed] = useState<string[]>([]);
  useEffect(() => bus.on("office-load", (m) => {
    const { path, ok } = m as { path: string; ok: boolean };
    setFailed((l) => (ok ? (l.includes(path) ? l.filter((x) => x !== path) : l) : l.includes(path) ? l : [...l, path]));
  }), []);
  const [left, setLeft] = useState("");
  useEffect(() => {
    const tick = () => {
      const ms = new Date(st.expires_at || 0).getTime() - Date.now();
      if (ms <= 0) return onExpire();
      setLeft(`${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [st.expires_at, onExpire]);

  const ctx = { rev, mutated, openTask: setOpen, newTask: setCreating };
  return (
    <div className="app">
      <aside className="side">
        <a className="brand" href="#recepcao"><span className="mark"><Logo size={28} /></span><span>LinkBase<small>Office</small></span></a>
        <nav className="nav" aria-label="Salas do escritório">
          {VIEWS.map((x) => (
            <span key={x.id} style={{ display: "contents" }}>
              {x.group && <div className="nav-group">{x.group}</div>}
              <a href={`#${x.id}`} aria-current={view === x.id ? "page" : undefined}>
                <Icon name={x.icon} /><span className="txt">{x.long}</span>
                {x.id === "diretoria" && ov && ov.desk.approvals.length + ov.desk.validations.length > 0 && <span className="count alert">{ov.desk.approvals.length + ov.desk.validations.length}</span>}
              </a>
            </span>
          ))}
        </nav>
        <div className="side-foot nav">
          <a href="/"><Icon name="chevronLeft" /><span className="txt">Voltar ao LinkBase</span></a>
        </div>
      </aside>
      <div className="main">
        <div className="of-top">
          <Icon name="lock" size={15} /><span><span className="hide-m">Sessão do Office expira em </span><b aria-label="Tempo restante da sessão do Office">{left}</b></span>
          <span className="spacer" />
          <a className="btn ghost sm m-only" href="/">LinkBase</a>
          <button className="btn sm" onClick={onLock}><Icon name="lock" /> Bloquear</button>
        </div>
        <main className="content">
          {failed.length > 0 && <div className="notice bad" role="alert"><Icon name="warning" /><span><b>Não foi possível carregar.</b> Verifique a conexão e tente de novo.</span> <button className="btn sm" onClick={() => { setFailed([]); mutated(); }}>Tentar de novo</button></div>}
          {!ov ? <div className="skeleton" style={{ height: 120 }} /> : view === "recepcao" ? <Reception ov={ov} {...ctx} /> : view === "diretoria" ? <Board ov={ov} {...ctx} />
            : view === "salas" ? (hash.startsWith("sala-") ? <Room id={hash.slice(5)} {...ctx} /> : <Rooms ov={ov} />) : view === "operacoes" ? <Operations ov={ov} {...ctx} />
            : view === "inteligencia" ? <Intelligence ov={ov} {...ctx} />
            : view === "financeiro" ? <Finance {...ctx} /> : view === "roadmap" ? <Roadmap {...ctx} /> : view === "seguranca" ? <Security ov={ov} {...ctx} />
            : view === "reunioes" ? (hash.startsWith("reuniao-") ? <Meeting id={hash.slice(8)} ov={ov} {...ctx} /> : <Meetings {...ctx} />) : <Archive rev={rev} />}
        </main>
      </div>
      <nav className="tabbar" aria-label="Salas do escritório">
        {TABS.map((x) => <a key={x.id} href={`#${x.id}`} aria-current={view === x.id ? "page" : undefined}><Icon name={x.icon} /><span>{x.label}</span></a>)}
      </nav>
      {open && <TaskDialog id={open} rev={rev} mutated={mutated} openTask={setOpen} onClose={() => setOpen(null)} />}
      {creating !== null && ov && <NewTask depts={ov.departments} preset={creating} onClose={() => setCreating(null)} onCreated={(id) => { setCreating(null); mutated(); setOpen(id); }} />}
    </div>
  );
}
type Ctx = { rev: number; mutated: () => void; openTask: (id: string) => void; newTask: (dept: string) => void };

function TaskList({ tasks, openTask, empty }: { tasks: Task[]; openTask: (id: string) => void; empty: string }) {
  if (!tasks.length) return <div className="of-none">{empty}</div>;
  return (
    <div className="of-tasks">
      {tasks.map((t) => (
        <button key={t.id} className="of-task" onClick={() => openTask(t.id)}>
          <span className="code">{t.code}</span>
          <span className="ttl">{t.title}</span>
          <span className="sub">{t.department}{t.next_action ? ` · Próxima ação: ${t.next_action}` : ""}</span>
          <span className="meta">
            {overdue(t) && <Seal tone="bad">Atrasada</Seal>}
            {t.due_at && !overdue(t) && <span className="muted num" style={{ fontSize: 12 }}>até {fmtDate(t.due_at, { day: "2-digit", month: "short" })}</span>}
            {t.open_deps > 0 && !["concluida", "cancelada"].includes(t.status) && <Seal>Aguarda dependência</Seal>}
            {t.level > 1 && <Seal tone={t.level === 3 ? "bad" : "warn"}>N{t.level}</Seal>}
            <Seal tone={ST_TONE[t.status]}>{ST[t.status]}</Seal>
          </span>
        </button>
      ))}
    </div>
  );
}
const Sec = ({ title, n, children }: { title: string; n?: number; children: ReactNode }) => (
  <section><div className="of-sec"><h2>{title}</h2>{n !== undefined && <span className="count">{n}</span>}</div>{children}</section>
);
const openCount = (ov: Overview) => ov.departments.reduce((a, d) => a + d.open, 0);

function FindingList({ findings, openTask }: { findings: Finding[]; openTask: (id: string) => void }) {
  if (!findings.length) return <div className="of-none">Nada pede sua atenção agora.</div>;
  return (
    <div className="stack">{findings.map((f) => (
      <a key={f.id} className={`notice ${f.severity === "info" ? "" : f.severity === "critico" ? "bad" : "warn"}`} href={f.task_id ? "#operacoes" : f.department_id ? `#sala-${f.department_id}` : "#operacoes"} onClick={(e) => { if (f.task_id) { e.preventDefault(); openTask(f.task_id); } }}>
        <Icon name={f.severity === "info" ? "info" : "warning"} /><span><b>{f.title}</b><small className="of-needs">{f.detail} Desde {fmtDate(f.first_seen_at, WHEN)}.</small></span>
      </a>
    ))}</div>
  );
}

function Reception({ ov, mutated, openTask }: { ov: Overview } & Ctx) {
  const col = useCollect(mutated);
  const waiting = ov.desk.approvals.length + ov.desk.validations.length;
  const [checking, setChecking] = useState(false);
  const [ask, setAsk] = useState("");
  const recheck = () => { setChecking(true); call("office/findings/evaluate", { method: "POST" }).then(mutated, fail).finally(() => setChecking(false)); };
  const ceo = ov.departments.find((d) => d.id === "diretoria");
  const orq = ov.departments.find((d) => d.id === "orquestracao");
  const rest = ov.departments.filter((d) => d.id !== "diretoria" && d.id !== "orquestracao");
  const dot = (d: Dept) => (d.blocked || d.overdue ? "err" : d.awaiting ? "wait" : d.open ? "ok" : "");
  return (
    <div className="stack-l">
      <div className="page-head"><div><h1>Recepção</h1><p className="sub">Situação do escritório agora. Os números vêm das tarefas registradas aqui.</p></div></div>
      <nav className="of-short m-only" aria-label="Centros e arquivo">
        {VIEWS.filter((x) => !TABS.includes(x) && x.id !== "inteligencia").map((x) => <a key={x.id} className="btn" href={`#${x.id}`}><Icon name={x.icon} /> {x.long}</a>)}
      </nav>
      <form className="of-ask" onSubmit={(e) => { e.preventDefault(); pendingAsk = ask.trim(); location.hash = "inteligencia"; }}>
        <input id="office-ask-home" className="input" value={ask} onChange={(e) => setAsk(e.target.value)} maxLength={300} placeholder="Pergunte: o que priorizar nos próximos três dias?" aria-label="Pergunta para a Inteligência do LinkBase" />
        <button className="btn"><Icon name="sparkles" /> Perguntar</button>
      </form>
      <div className="of-kpis">
        <a className="of-kpi" href="#operacoes"><b>{openCount(ov)}</b>Tarefas abertas</a>
        <a className={`of-kpi${waiting ? " warn" : ""}`} href="#diretoria"><b>{waiting}</b>Aguardando você</a>
        <a className={`of-kpi${ov.desk.blocked.length ? " bad" : ""}`} href="#diretoria"><b>{ov.desk.blocked.length}</b>Bloqueadas</a>
        <a className={`of-kpi${ov.desk.overdue.length ? " bad" : ""}`} href="#diretoria"><b>{ov.desk.overdue.length}</b>Atrasadas</a>
      </div>
      <section>
        <div className="of-sec"><h2>Alertas</h2><span className="count">{ov.findings.length}</span><span className="spacer" /><button className="btn sm" disabled={checking} onClick={recheck}><Icon name="refresh" /> Reavaliar</button></div>
        <FindingList findings={ov.findings} openTask={openTask} />
      </section>
      <section>
        <div className="of-sec"><h2>Indicadores</h2><span className="spacer" /><button className="btn sm" disabled={col.busy} onClick={() => col.run()}><Icon name="refresh" /> {col.busy ? "Coletando" : "Coletar agora"}</button></div>
        {ov.headline.length ? <div className="of-metrics panel">{ov.headline.map((m) => <MetricRow key={m.department_id + m.key} m={m} />)}</div>
          : <div className="notice"><Icon name="info" /><span><b>Sem dados.</b> Nenhuma coleta foi feita ainda. Os agentes só consultam números agregados; nada é estimado quando falta fonte.</span></div>}
      </section>
      <Sec title="Fontes de dados" n={ov.integrations.filter((i) => i.connected).length}>
        <div className="panel">{ov.integrations.map((i) => (
          <div key={i.id} className="of-ind"><span>{i.name}{!i.connected && <small className="of-needs">{i.needs}</small>}</span><Seal tone={i.connected ? "good" : ""}>{i.connected ? "Conectado" : "Não conectado"}</Seal></div>
        ))}</div>
      </Sec>
      <Sec title="Organograma">
        <div className="of-org">
          <a className="node ceo" href="#sala-diretoria">CEO<small>{ceo?.name}</small></a>
          <span className="stem" />
          <a className="node" href="#sala-orquestracao">{orq?.agent_name}<small>{orq?.name}</small></a>
          <span className="stem" />
          <div className="branch">
            {rest.map((d) => <a key={d.id} className="node" href={`#sala-${d.id}`} title={d.name}>{dot(d) && <span className={`statusdot dot ${dot(d)}`} />}{d.agent_name}<small>{d.name}</small></a>)}
          </div>
        </div>
      </Sec>
      <Sec title="Atividade recente"><Timeline rows={ov.activity} empty="Nenhuma atividade registrada." /></Sec>
    </div>
  );
}

function Timeline({ rows, empty }: { rows: Log[]; empty: string }) {
  if (!rows.length) return <div className="of-none">{empty}</div>;
  return (
    <ol className="of-time">
      {rows.map((l) => (
        <li key={l.id} className={l.result}>
          <div><b>{ACTION[l.action] || l.action}</b>{l.target ? ` · ${l.target}` : ""}<span>{fmtDate(l.at, WHEN)}{logText(l) ? ` · ${logText(l)}` : ""}</span></div>
        </li>
      ))}
    </ol>
  );
}

function Board({ ov, openTask }: { ov: Overview } & Ctx) {
  return (
    <div className="stack-l">
      <div className="page-head"><div><h1>Mesa do CEO</h1><p className="sub">O que depende de você. Autorizar tarefa de nível 2 ou 3 pede um código novo do segundo fator.</p></div></div>
      <Sec title="Aguardando sua autorização" n={ov.desk.approvals.length}><TaskList tasks={ov.desk.approvals} openTask={openTask} empty="Nenhuma decisão pendente." /></Sec>
      <Sec title="Aguardando validação" n={ov.desk.validations.length}><TaskList tasks={ov.desk.validations} openTask={openTask} empty="Nenhuma entrega esperando validação." /></Sec>
      <Sec title="Bloqueadas" n={ov.desk.blocked.length}><TaskList tasks={ov.desk.blocked} openTask={openTask} empty="Nenhuma tarefa bloqueada." /></Sec>
      <Sec title="Atrasadas" n={ov.desk.overdue.length}><TaskList tasks={ov.desk.overdue} openTask={openTask} empty="Nenhuma tarefa atrasada." /></Sec>
      <Sec title="Com falha" n={ov.desk.failed.length}><TaskList tasks={ov.desk.failed} openTask={openTask} empty="Nenhuma falha registrada." /></Sec>
      <Sec title="Resumo da empresa">
        <div className="notice"><Icon name="info" /><span>Os números coletados estão na Recepção e em cada sala. Metas, comparação entre ciclos e relatório consolidado dependem do ciclo de 72 h (Fase 5). Receita: sem fonte, a cobrança não está integrada.</span></div>
      </Sec>
    </div>
  );
}

function Rooms({ ov }: { ov: Overview }) {
  return (
    <div className="stack-l">
      <div className="page-head"><div><h1>Departamentos</h1><p className="sub">Doze salas, cada uma com um agente responsável, limites de autonomia e tarefas.</p></div></div>
      <div className="of-rooms">
        {ov.departments.map((d) => (
          <a key={d.id} className="of-room" href={`#sala-${d.id}`}>
            <span className="n">{String(d.ord).padStart(2, "0")}</span>
            <span className="t">{d.name}</span>
            <span className="s">{d.agent_name} · {d.agent_role}</span>
            <footer>
              <Seal>{d.open} {d.open === 1 ? "aberta" : "abertas"}</Seal>
              {d.awaiting > 0 && <Seal tone="warn">{d.awaiting} com você</Seal>}
              {d.blocked > 0 && <Seal tone="bad">{d.blocked} bloqueada{d.blocked > 1 ? "s" : ""}</Seal>}
              {d.overdue > 0 && <Seal tone="bad">{d.overdue} atrasada{d.overdue > 1 ? "s" : ""}</Seal>}
              {d.wave === 1 && <Seal tone="lime">1ª onda</Seal>}
            </footer>
          </a>
        ))}
      </div>
    </div>
  );
}

function Room({ id, rev, mutated, openTask, newTask }: { id: string } & Ctx) {
  const data = useLoad<{ department: DeptFull; tasks: Task[]; tools: ToolInfo[]; metrics: Metric[]; runs: Run[] }>(`office/departments/${encodeURIComponent(id)}`, rev);
  const col = useCollect(mutated);
  if (!data) return <div className="skeleton" style={{ height: 120 }} />;
  const d = data.department;
  const live = data.tools.some((t) => t.connected);
  const extra = data.metrics.filter((m) => !m.indicator || !d.indicators.includes(m.indicator));
  const toolName = (tid: string) => data.tools.find((t) => t.id === tid)?.name || tid;
  return (
    <div className="stack-l">
      <div className="page-head">
        <div>
          <a className="btn ghost sm" href="#salas" style={{ marginLeft: -10, marginBottom: 6 }}><Icon name="chevronLeft" /> Departamentos</a>
          <h1>{d.name}</h1>
          <p className="sub">{d.mission}</p>
        </div>
        <div className="actions">
          {CENTER[d.id] && <a className="btn" href={CENTER[d.id][0]}><Icon name="external" /> {CENTER[d.id][1]}</a>}
          {live && <button className="btn" disabled={col.busy} onClick={() => col.run(d.id)}><Icon name="refresh" /> {col.busy ? "Coletando" : "Coletar agora"}</button>}
          <button className="btn primary" onClick={() => newTask(d.id)}><Icon name="plus" /> Nova tarefa</button>
        </div>
      </div>
      <div className="grid2">
        <div className="panel stack">
          <header><h2 style={{ fontSize: 17 }}>{d.agent_name}</h2><span className="muted">{d.agent_role}</span><span className="spacer" />{live ? <Seal tone="lime">Só consulta</Seal> : <Seal tone="warn">Execução não disponível</Seal>}</header>
          <p className="muted" style={{ fontSize: 13.5 }}>{live ? "O agente só consulta: coleta números agregados com as ferramentas abaixo e não altera nada. As tarefas da sala são movidas por você." : data.tools.length ? "As ferramentas deste agente dependem de fontes ainda não conectadas. As tarefas da sala são movidas por você." : "Este agente ainda não tem ferramentas. As tarefas desta sala são movidas por você."}</p>
          {data.tools.length > 0 && <div><div className="label">Ferramentas autorizadas</div><div style={{ marginTop: 4 }}>{data.tools.map((t) => (
            <div key={t.id} className="of-ind"><span>{t.name}<small className="of-needs">{t.connected ? t.source : t.needs}</small></span><Seal tone={t.connected ? "good" : ""}>{t.connected ? "Conectado" : "Não conectado"}</Seal></div>
          ))}</div></div>}
          <div><div className="label">Responsabilidades</div><ul className="of-list" style={{ marginTop: 6 }}>{d.responsibilities.map((r) => <li key={r}>{r}</li>)}</ul></div>
          <div><div className="label">Limites de autonomia</div><p style={{ margin: "6px 0 0", fontSize: 14 }}>{d.limits}</p></div>
        </div>
        <div className="panel stack">
          <header><h2 style={{ fontSize: 17 }}>Indicadores</h2></header>
          <div>{d.indicators.map((i) => {
            const ms = data.metrics.filter((m) => m.indicator === i);
            return ms.length ? <div key={i} className="of-group"><div className="label">{i}</div>{ms.map((m) => <MetricRow key={m.key} m={m} />)}</div> : <div key={i} className="of-ind"><span>{i}</span><Seal>Sem dados</Seal></div>;
          })}</div>
          {extra.length > 0 && <div className="of-group"><div className="label">Outros</div>{extra.map((m) => <MetricRow key={m.key} m={m} />)}</div>}
          <div><div className="label">Fontes de dados</div><p style={{ margin: "6px 0 0", fontSize: 14 }}>{d.sources_note}</p></div>
        </div>
      </div>
      {data.tools.length > 0 && (
        <Sec title="Últimas coletas" n={data.runs.length}>
          {data.runs.length ? <div className="panel">{data.runs.map((r) => (
            <div key={r.id} className="of-ind"><span>{toolName(r.tool_id)}<small className="of-needs">{fmtDate(r.finished_at, WHEN)} · {r.duration_ms} ms · {r.status === "ok" ? `${r.metrics_count} métricas` : r.error}</small></span><Seal tone={r.status === "ok" ? "good" : "bad"}>{r.status}</Seal></div>
          ))}</div> : <div className="of-none">Nenhuma coleta feita nesta sala.</div>}
        </Sec>
      )}
      <Sec title="Tarefas da sala" n={data.tasks.length}><TaskList tasks={data.tasks} openTask={openTask} empty="Nenhuma tarefa nesta sala." /></Sec>
    </div>
  );
}

function Operations({ ov, rev, mutated, openTask, newTask }: { ov: Overview } & Ctx) {
  const [tab, setTab] = useState<"tarefas" | "ciclos">("tarefas");
  const [status, setStatus] = useState<St | "">("");
  const [dept, setDept] = useState("");
  const [chain, setChain] = useState(false);
  const q = new URLSearchParams();
  if (status) q.set("status", status);
  if (dept) q.set("dept", dept);
  const data = useLoad<{ tasks: Task[] }>(tab === "tarefas" ? `office/tasks?${q}` : null, rev);
  const step = (s: St) => <button key={s} aria-pressed={status === s} onClick={() => setStatus(status === s ? "" : s)}><b>{ov.totals[s] || 0}</b>{ST[s]}</button>;
  return (
    <div className="stack-l">
      <div className="page-head">
        <div><h1>Centro de Operações</h1><p className="sub">Tarefas no fluxo de estados e ciclos de coleta dos agentes. Uma tarefa só é concluída com evidência verificável.</p></div>
        <div className="actions">
          <Seg label="Visão" value={tab} onChange={setTab} options={[{ value: "tarefas", label: "Tarefas" }, { value: "ciclos", label: "Ciclos" }]} />
          {tab === "tarefas" && <><button className="btn" onClick={() => setChain(true)}><Icon name="merge" /> Novo encadeamento</button><button className="btn primary" onClick={() => newTask("")}><Icon name="plus" /> Nova tarefa</button></>}
        </div>
      </div>
      {tab === "ciclos" ? <Cycles rev={rev} mutated={mutated} /> : (
        <>
          <div className="of-pipe" role="group" aria-label="Filtrar por estado">{FLOW.map(step)}<span className="sep" />{SIDE.map(step)}</div>
          <div className="row-gap">
            <select id="office-filter-dept" className="select" aria-label="Departamento" style={{ maxWidth: 320 }} value={dept} onChange={(e) => setDept(e.target.value)}>
              <option value="">Todos os departamentos</option>
              {ov.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            {(status || dept) && <button className="btn ghost sm" onClick={() => { setStatus(""); setDept(""); }}>Limpar filtros</button>}
          </div>
          {data ? <TaskList tasks={data.tasks} openTask={openTask} empty={status || dept ? "Nenhuma tarefa com esses filtros." : "Nenhuma tarefa registrada. Crie a primeira em Nova tarefa."} /> : <div className="skeleton" style={{ height: 80 }} />}
        </>
      )}
      {chain && <NewChain depts={ov.departments} onClose={() => setChain(false)} onCreated={() => { setChain(false); mutated(); }} />}
    </div>
  );
}

const CYCLE: Record<string, [string, string]> = { completo: ["Completo", "good"], parcial: ["Parcial", "bad"], em_andamento: ["Em andamento", "warn"] };
const STEP: Record<string, [string, string]> = { ok: ["ok", "good"], erro: ["erro", "bad"], negado: ["barrada", "bad"], nao_conectado: ["sem fonte", ""], pendente: ["pendente", "warn"], executando: ["executando", "lime"] };

function Cycles({ rev, mutated }: { rev: number; mutated: () => void }) {
  const data = useLoad<{ cycles: Cycle[]; interval_hours: number }>("office/cycles", rev);
  const [open, setOpen] = useState<string | null>(null);
  const detail = useLoad<{ steps: Step[] }>(open ? `office/cycles/${open}` : null, rev);
  const [busy, setBusy] = useState(false);
  const run = (path: string, ok: string) => { setBusy(true); call(path, { method: "POST" }).then(() => { toast(ok); mutated(); }, fail).finally(() => setBusy(false)); };
  if (!data) return <div className="skeleton" style={{ height: 80 }} />;
  const pending = data.cycles.some((c) => c.pendentes > 0);
  return (
    <div className="stack">
      <div className="row-gap">
        <span className="muted" style={{ fontSize: 13.5 }}>O agendador abre um ciclo a cada {data.interval_hours} h. Etapa com erro tenta de novo até 3 vezes; etapa interrompida é retomada.</span>
        <span className="spacer" style={{ flex: 1 }} />
        {pending && <button className="btn" disabled={busy} onClick={() => run("office/cycles/resume", "Etapas pendentes processadas.")}>Retomar pendentes</button>}
        <button className="btn primary" disabled={busy} onClick={() => run("office/cycles", "Ciclo executado.")}><Icon name="refresh" /> Executar ciclo agora</button>
      </div>
      {!data.cycles.length ? <div className="of-none">Nenhum ciclo executado. O primeiro abre na próxima execução do agendador, ou agora pelo botão.</div> : (
        <div className="of-tasks">
          {data.cycles.map((c) => (
            <div key={c.id}>
              <button className="of-task" aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? null : c.id)}>
                <span className="code">{c.trigger === "agendado" ? "Agendado" : "Manual"}</span>
                <span className="ttl">{fmtDate(c.started_at, WHEN)}</span>
                <span className="sub">{c.ok} ok · {c.erro} com erro · {c.sem_fonte} sem fonte{c.negado ? ` · ${c.negado} barrada` : ""}{c.pendentes ? ` · ${c.pendentes} pendente` : ""}</span>
                <span className="meta"><Seal tone={CYCLE[c.status][1]}>{CYCLE[c.status][0]}</Seal></span>
              </button>
              {open === c.id && detail && <div className="of-steps">{detail.steps.map((st) => (
                <div key={st.id} className="of-ind"><span>{st.department} · {st.tool_id}<small className="of-needs">{st.attempts} {st.attempts === 1 ? "tentativa" : "tentativas"}{st.last_error ? ` · ${st.last_error}` : ""}{st.status === "pendente" ? ` · nova tentativa a partir de ${fmtDate(st.run_after, WHEN)}` : ""}</small></span><Seal tone={STEP[st.status]?.[1]}>{STEP[st.status]?.[0] || st.status}</Seal></div>
              ))}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function NewChain({ depts, onClose, onCreated }: { depts: Dept[]; onClose: () => void; onCreated: () => void }) {
  const [title, setTitle] = useState("");
  const [level, setLevel] = useState("1");
  const [steps, setSteps] = useState([{ department_id: "", title: "" }, { department_id: "", title: "" }]);
  const [busy, setBusy] = useState(false);
  const edit = (i: number, k: "department_id" | "title", val: string) => setSteps(steps.map((s, n) => (n === i ? { ...s, [k]: val } : s)));
  const ready = title.trim() && steps.every((s) => s.department_id && s.title.trim());
  const save = async () => {
    setBusy(true);
    try {
      const { tasks } = await call<{ tasks: { code: string }[] }>("office/chains", { body: { title, level: Number(level), steps } });
      toast(`Encadeamento criado: ${tasks.map((t) => t.code).join(" → ")}.`);
      onCreated();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <Dialog title="Novo encadeamento" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy || !ready} onClick={save}>Criar tarefas encadeadas</button></>}>
      <div className="stack">
        <p className="muted" style={{ fontSize: 13.5, margin: 0 }}>Cada etapa vira uma tarefa no backlog da sala escolhida e só pode começar depois que a anterior for concluída.</p>
        <label className="field"><span>Assunto</span><input id="office-chain-title" className="input" value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="field"><span>Nível de autonomia das etapas</span><select id="office-chain-level" className="select" value={level} onChange={(e) => setLevel(e.target.value)}><option value="1">1 · baixo risco</option><option value="2">2 · aprovação</option><option value="3">3 · crítico</option></select></label>
        {steps.map((s, i) => (
          <div key={i} className="form-grid" style={{ alignItems: "end" }}>
            <label className="field"><span>Etapa {i + 1}: sala</span><select id={`office-chain-dept-${i}`} className="select" value={s.department_id} onChange={(e) => edit(i, "department_id", e.target.value)}><option value="">Escolha</option>{depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
            <label className="field"><span>O que essa sala faz</span><input id={`office-chain-step-${i}`} className="input" value={s.title} onChange={(e) => edit(i, "title", e.target.value)} /></label>
          </div>
        ))}
        <div className="row-gap">
          {steps.length < 8 && <button className="btn sm" onClick={() => setSteps([...steps, { department_id: "", title: "" }])}><Icon name="plus" /> Etapa</button>}
          {steps.length > 2 && <button className="btn ghost sm" onClick={() => setSteps(steps.slice(0, -1))}>Remover última</button>}
        </div>
      </div>
    </Dialog>
  );
}

function Archive({ rev }: { rev: number }) {
  const [rows, setRows] = useState<Log[] | null>(null);
  const [total, setTotal] = useState(0);
  const [check, setCheck] = useState<{ ok: boolean; checked: number; broken_at: number | null } | null>(null);
  const load = useCallback((before?: string) => call<{ rows: Log[]; total: number }>(`office/audit?limit=50${before ? `&before=${before}` : ""}`).then((d) => { setRows((l) => (before && l ? [...l, ...d.rows] : d.rows)); setTotal(d.total); }, fail), []);
  useEffect(() => { load(); }, [load, rev]);
  return (
    <div className="stack-l">
      <div className="page-head">
        <div><h1>Arquivo Corporativo</h1><p className="sub">Registro de atividades. Cada linha é gravada uma única vez e assina a anterior: alteração ou exclusão quebra a cadeia.</p></div>
        <div className="actions">
          {check && <Seal tone={check.ok ? "good" : "bad"}>{check.ok ? `Íntegro · ${check.checked} registros` : `Cadeia quebrada no registro ${check.broken_at}`}</Seal>}
          <button className="btn" onClick={() => call<NonNullable<typeof check>>("office/audit/verify").then(setCheck, fail)}><Icon name="check" /> Verificar integridade</button>
        </div>
      </div>
      {!rows ? <div className="skeleton" style={{ height: 80 }} /> : !rows.length ? <div className="of-none">Nenhum registro.</div> : (
        <div className="table-wrap of-wide">
          <table className="of-table">
            <thead><tr><th>Quando</th><th>Quem</th><th>Ação</th><th>Alvo</th><th>Resultado</th><th>Detalhe</th></tr></thead>
            <tbody>
              {rows.map((l) => (
                <tr key={l.id}>
                  <td className="when">{fmtDate(l.at, { ...WHEN, second: "2-digit" })}</td>
                  <td>{l.actor_kind === "ceo" ? "CEO" : l.actor_kind === "agente" ? "Agente" : "Sistema"}</td>
                  <td>{ACTION[l.action] || l.action}</td>
                  <td>{l.target || "—"}</td>
                  <td><Seal tone={l.result === "ok" ? "good" : "bad"}>{l.result}</Seal></td>
                  <td className="muted">{logText(l)}{l.evidence ? `${logText(l) ? " · " : ""}${l.evidence}` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows && rows.length > 0 && <div className="of-narrow"><Timeline rows={rows} empty="" /></div>}
      {rows && rows.length < total && <button className="btn" onClick={() => load(rows[rows.length - 1].id)}>Carregar mais ({total - rows.length})</button>}
      <div className="notice"><Icon name="info" /><span>Relatórios de departamento e decisões de ciclo passam a ser arquivados aqui na Fase 5.</span></div>
    </div>
  );
}

// ---------- Sala de Reuniões: prestação de contas ----------
type MeetingRow = { id: string; trigger: "manual" | "agendado"; status: "em_andamento" | "completo" | "parcial"; started_at: string; period_start: string; period_end: string; pendentes: number; erro: number; summary: { completos: string[]; parciais: string[]; sem_dados: string[]; nao_gerados: string[] } | null };
type RInd = { indicator: string | null; key: string; label: string; value: number | null; text: string | null; unit: string | null; kind: string; source: string; collected_at: string; prev_value: number | null; change_pct: number | null; in_period: boolean };
type RTask = { code: string; title: string; status?: St; priority?: string; due_at?: string | null; overdue?: boolean; reason?: string | null; concluded_at?: string; evidence?: string[]; objective?: string | null; action?: string; owner?: string; level?: number; kind?: string; why?: string | null };
type RContent = {
  department: { id: string; name: string; agent_name: string; agent_role: string }; period: { start: string; end: string }; summary: string;
  quality: { indicators_total: number; indicators_with_data: number; stale: number; tools_total: number; tools_connected: number; tools_failing: number; tools_silent: number };
  operations: { id: number; at: string; who: string; action: string; target: string; result: string; evidence: string | null; detail: Record<string, unknown> }[];
  collections: { tool: string; name: string; ok: number; erro: number; evidence: string | null }[];
  indicators: RInd[]; missing_indicators: string[]; deliveries: RTask[]; pending: RTask[]; opportunities: RTask[]; plan: RTask[]; decisions: RTask[];
  risks: { severity: string; title: string; detail: string; since: string }[];
  scorecard: { delivered: number; on_time: number; late: number; findings_opened: number; findings_resolved: number } | null;
  sources: { tool: string; name: string; source: string; connected: boolean; needs: string | null; runs_ok: number; runs_erro: number }[]; audit: { first: number; last: number; count: number } | null;
};
type Rep = { id: string; department_id: string; status: "completo" | "parcial" | "sem_dados"; generated_at: string; content: RContent };
const REP: Record<string, [string, string]> = { completo: ["Completo", "good"], parcial: ["Parcial", "warn"], sem_dados: ["Sem dados", ""], em_andamento: ["Em andamento", "warn"] };
const DAY: Intl.DateTimeFormatOptions = { day: "2-digit", month: "short" };
const span = (a: string, b: string) => `${fmtDate(a, WHEN)} a ${fmtDate(b, WHEN)}`;
const None = ({ children }: { children: ReactNode }) => <div className="of-none">{children}</div>;

function RIndRow({ i }: { i: RInd }) {
  return (
    <div className="of-metric">
      <span>{i.label}{i.kind !== "real" && <> <Seal tone="warn">{KIND[i.kind]}</Seal></>}{!i.in_period && <> <Seal>Sem coleta no período</Seal></>}</span>
      <b className="num">{fmtVal(i.value, i.text, i.unit)}</b>
      <small>{i.source} · coletado {fmtDate(i.collected_at, WHEN)}{i.prev_value !== null && i.prev_value !== i.value ? ` · ciclo anterior ${fmtVal(i.prev_value, null, i.unit)}${i.change_pct !== null ? ` (${i.change_pct > 0 ? "+" : ""}${i.change_pct}%)` : ""}` : i.prev_value !== null ? " · igual ao ciclo anterior" : ""}</small>
    </div>
  );
}
const RTaskRow = ({ t, right, sub }: { t: RTask; right?: ReactNode; sub?: ReactNode }) => (
  <div className="of-ind"><span><span className="muted" style={{ font: "12px ui-monospace, Menlo, monospace" }}>{t.code}</span> {t.action || t.title}{sub && <small className="of-needs">{sub}</small>}</span>{right}</div>
);

function Meetings({ rev, mutated }: Ctx) {
  const data = useLoad<{ meetings: MeetingRow[]; settings: { anchor: string; hours: number; reports_months: number; metrics_months: number }; next_due: string }>("office/meetings", rev);
  const [busy, setBusy] = useState(false);
  const [cfg, setCfg] = useState<{ anchor: string; hours: string } | null>(null);
  if (!data) return <div className="skeleton" style={{ height: 120 }} />;
  const run = () => { setBusy(true); call<{ meeting: MeetingRow }>("office/meetings", { method: "POST" }).then((r) => { toast("Prestação de contas gerada."); mutated(); location.hash = `reuniao-${r.meeting.id}`; }, fail).finally(() => setBusy(false)); };
  const save = () => { if (!cfg) return; setBusy(true); call("office/meetings/settings", { method: "PUT", body: { anchor: new Date(cfg.anchor).toISOString(), hours: Number(cfg.hours) } }).then(() => { toast("Ciclo reconfigurado."); setCfg(null); mutated(); }, fail).finally(() => setBusy(false)); };
  const local = (iso: string) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
  return (
    <div className="stack-l">
      <div className="page-head">
        <div><h1>Sala de Reuniões</h1><p className="sub">Prestação de contas a cada {data.settings.hours} horas. Próxima: a partir de {fmtDate(data.next_due, WHEN)}, na primeira execução do agendador depois desse horário.</p></div>
        <div className="actions">
          <button className="btn" onClick={() => setCfg(cfg ? null : { anchor: local(data.settings.anchor), hours: String(data.settings.hours) })}><Icon name="settings" /> Configurar ciclo</button>
          <button className="btn primary" disabled={busy} onClick={run}><Icon name="refresh" /> {busy ? "Gerando" : "Gerar agora"}</button>
        </div>
      </div>
      {cfg && (
        <div className="of-act">
          <div className="form-grid">
            <label className="field"><span>Início da contagem</span><input id="office-cycle-anchor" className="input" type="datetime-local" value={cfg.anchor} onChange={(e) => setCfg({ ...cfg, anchor: e.target.value })} /></label>
            <label className="field"><span>Intervalo em horas (6 a 720)</span><input id="office-cycle-hours" className="input" inputMode="numeric" value={cfg.hours} onChange={(e) => setCfg({ ...cfg, hours: e.target.value.replace(/\D/g, "") })} /></label>
          </div>
          <span className="muted" style={{ fontSize: 13 }}>Retenção: relatórios por {data.settings.reports_months} meses; retratos de métricas e coletas por {data.settings.metrics_months} meses. O registro de atividades não é apagado.</span>
          <div className="row-gap"><button className="btn primary" disabled={busy || !cfg.anchor || !cfg.hours} onClick={save}>Salvar</button><button className="btn ghost" onClick={() => setCfg(null)}>Desistir</button></div>
        </div>
      )}
      <div className="notice"><Icon name="info" /><span>Gerar a prestação de contas só consolida registros. Não autoriza nem executa nenhuma tarefa: o que depende de você continua esperando na Mesa do CEO.</span></div>
      <Sec title="Reuniões" n={data.meetings.length}>
        {data.meetings.length ? <div className="of-tasks">{data.meetings.map((m) => (
          <a key={m.id} className="of-task" href={`#reuniao-${m.id}`}>
            <span className="code">{m.trigger === "agendado" ? "Agendada" : "Manual"}</span>
            <span className="ttl">{span(m.period_start, m.period_end)}</span>
            <span className="sub">{m.summary ? `${m.summary.completos.length} completos · ${m.summary.parciais.length} parciais · ${m.summary.sem_dados.length} sem dados${m.summary.nao_gerados.length ? ` · ${m.summary.nao_gerados.length} não gerados` : ""}` : `${m.pendentes} relatórios pendentes`}</span>
            <span className="meta"><Seal tone={REP[m.status][1]}>{m.status === "completo" ? "Completa" : m.status === "parcial" ? "Parcial" : "Em andamento"}</Seal></span>
          </a>
        ))}</div> : <None>Nenhuma prestação de contas gerada ainda.</None>}
      </Sec>
      <a className="btn m-only" href="#arquivo"><Icon name="folder" /> Abrir o Arquivo Corporativo</a>
    </div>
  );
}

function Block({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return <section className="of-block"><div className="of-sec"><span className="of-num">{String(n).padStart(2, "0")}</span><h2>{title}</h2></div>{children}</section>;
}

function Meeting({ id, ov, rev, mutated, openTask }: { id: string; ov: Overview } & Ctx) {
  const data = useLoad<{ cycle: MeetingRow; reports: Rep[]; notes: { id: string; department_id: string | null; body: string; created_at: string }[]; decisions: Task[]; steps: { department_id: string; status: string; attempts: number; last_error: string | null }[] }>(`office/meetings/${id}`, rev);
  const [rep, setRep] = useState<Rep | null>(null);
  const [note, setNote] = useState({ body: "", department_id: "" });
  const [busy, setBusy] = useState(false);
  if (!data) return <div className="skeleton" style={{ height: 120 }} />;
  const { cycle: c, reports } = data;
  const by = (d: string) => reports.find((r) => r.department_id === d)?.content;
  const all = <T,>(f: (r: RContent) => T[]) => reports.flatMap((r) => f(r.content).map((x) => ({ ...x, dept: r.content.department.name })));
  const deliveries = all((r) => r.deliveries), plan = all((r) => r.plan), changed = all((r) => r.indicators.filter((i) => i.prev_value !== null && i.prev_value !== i.value));
  const critical = [...all((r) => r.pending.filter((p) => p.overdue || p.status === "bloqueada" || p.status === "falha")).map((p) => ({ key: p.code, text: `${p.code} ${p.title}`, sub: `${p.dept} · ${ST[p.status as St]}${p.overdue ? " · em atraso" : ""}${p.reason ? ` · ${p.reason}` : ""}` })),
    ...all((r) => r.risks.filter((k) => k.severity === "critico")).map((k) => ({ key: k.title, text: k.title, sub: `${k.dept} · ${k.detail}` }))];
  const tech = [...(by("engenharia")?.risks || []), ...(by("operacoes")?.risks || []), ...(by("orquestracao")?.risks || [])];
  const failed = all((r) => r.collections.filter((x) => x.erro > 0));
  const rank: Record<string, number> = { critica: 0, alta: 1, media: 2, baixa: 3 };
  const inds = (d: string, keep?: (i: RInd) => boolean) => (by(d)?.indicators || []).filter((i) => !keep || keep(i));
  const list = (items: RInd[], empty: string) => (items.length ? <div className="panel of-metrics">{items.map((i) => <RIndRow key={i.key} i={i} />)}</div> : <None>{empty}</None>);
  const addNote = () => { setBusy(true); call(`office/meetings/${c.id}/notes`, { body: note }).then(() => { setNote({ body: "", department_id: "" }); mutated(); }, fail).finally(() => setBusy(false)); };
  return (
    <div className="stack-l">
      <div className="page-head">
        <div>
          <a className="btn ghost sm" href="#reunioes" style={{ marginLeft: -10, marginBottom: 6 }}><Icon name="chevronLeft" /> Sala de Reuniões</a>
          <h1>Reunião de Diretoria</h1>
          <p className="sub">Período: {span(c.period_start, c.period_end)}. {c.trigger === "agendado" ? "Gerada pelo agendador" : "Gerada por você"} em {fmtDate(c.started_at, WHEN)}.</p>
        </div>
        <div className="actions"><Seal tone={REP[c.status][1]}>{c.status === "completo" ? "Prestação completa" : c.status === "parcial" ? "Prestação parcial" : "Em andamento"}</Seal></div>
      </div>
      {data.steps.length > 0 && <div className="notice warn"><Icon name="warning" /><span>{data.steps.length} relatório(s) não gerado(s) ainda: {data.steps.map((x) => `${x.department_id} (${x.status}, ${x.attempts} tentativa${x.attempts === 1 ? "" : "s"}${x.last_error ? `: ${x.last_error}` : ""})`).join("; ")}. Use Centro de Operações → Ciclos → Retomar pendentes.</span></div>}

      <Block n={1} title="Resumo geral do LinkBase">
        {c.summary && <p className="muted" style={{ margin: "0 0 10px", fontSize: 14 }}>Relatórios: {c.summary.completos.length} {c.summary.completos.length === 1 ? "completo" : "completos"}, {c.summary.parciais.length} {c.summary.parciais.length === 1 ? "parcial" : "parciais"}, {c.summary.sem_dados.length} sem dados.{c.summary.sem_dados.length ? ` Não forneceram dados: ${c.summary.sem_dados.join(", ")}.` : ""}</p>}
        <div className="of-rooms">{reports.map((r) => (
          <button key={r.id} className="of-room" style={{ minHeight: 0 }} onClick={() => setRep(r)}>
            <span className="t" style={{ fontSize: 15 }}>{r.content.department.name}</span>
            <span className="s">{r.content.summary}</span>
            <footer><Seal tone={REP[r.status][1]}>{REP[r.status][0]}</Seal><Seal>{r.content.quality.indicators_with_data}/{r.content.quality.indicators_total} indicadores</Seal></footer>
          </button>
        ))}</div>
      </Block>
      <Block n={2} title="Principais entregas do ciclo">
        {deliveries.length ? <div className="panel">{deliveries.map((d) => <RTaskRow key={d.code} t={d} sub={`${d.dept} · concluída ${fmtDate(d.concluded_at, WHEN)} · evidência: ${(d.evidence || []).join("; ")}`} right={<Seal tone="good">Concluída</Seal>} />)}</div> : <None>Nenhuma entrega concluída no período.</None>}
      </Block>
      <Block n={3} title="Evolução dos indicadores">{list(changed, "Nenhum indicador mudou em relação ao ciclo anterior, ou este é o primeiro ciclo.")}</Block>
      <Block n={4} title="Situação financeira">
        {inds("financeiro").length ? list(inds("financeiro"), "") : <div className="notice"><Icon name="info" /><span><b>Sem dados.</b> Não há cobrança integrada nem lançamentos: receita, despesa e caixa não têm fonte.</span></div>}
      </Block>
      <Block n={5} title="Custos operacionais">{list(inds("finops"), "Sem coleta de custos no período.")}</Block>
      <Block n={6} title="Crescimento do produto">{list(inds("diretoria", (i) => /^(contas|lista_espera)/.test(i.key)), "Sem coleta de contas no período.")}<p className="muted" style={{ fontSize: 13, margin: "8px 0 0" }}>Uso do produto e visitas: sem fonte conectada.</p></Block>
      <Block n={7} title="Problemas técnicos">
        {tech.length || failed.length ? <div className="panel">{tech.map((k) => <div key={k.title} className="of-ind"><span>{k.title}<small className="of-needs">{k.detail}</small></span><Seal tone={k.severity === "info" ? "" : "bad"}>{k.severity}</Seal></div>)}
          {failed.map((f) => <div key={f.dept + f.tool} className="of-ind"><span>{f.name}<small className="of-needs">{f.dept} · {f.erro} coleta(s) com erro</small></span><Seal tone="bad">erro</Seal></div>)}</div> : <None>Nenhum problema técnico registrado no período.</None>}
      </Block>
      <Block n={8} title="Situação da segurança">
        {list(inds("seguranca"), "Sem registro no período.")}
        {(by("seguranca")?.risks || []).map((k) => <div key={k.title} className="notice bad" style={{ marginTop: 8 }}><Icon name="warning" /><span><b>{k.title}</b><small className="of-needs">{k.detail}</small></span></div>)}
        <p className="muted" style={{ fontSize: 13, margin: "8px 0 0" }}>Auditoria de segurança: não conectada. O registro dela é isolado por decisão sua; esta sala mostra só o que o próprio Office registrou.</p>
      </Block>
      <Block n={9} title="Pendências críticas">
        {critical.length ? <div className="panel">{critical.map((x) => <div key={x.key} className="of-ind"><span>{x.text}<small className="of-needs">{x.sub}</small></span><Seal tone="bad">Crítica</Seal></div>)}</div> : <None>Nenhuma pendência crítica no fechamento do período.</None>}
      </Block>
      <Block n={10} title="Decisões que exigem sua aprovação">
        <TaskList tasks={data.decisions} openTask={openTask} empty="Nenhuma decisão pendente agora." />
        <p className="muted" style={{ fontSize: 13, margin: "8px 0 0" }}>Lista ao vivo. No fechamento do período havia {all((r) => r.decisions).length}. Abrir a tarefa para autorizar pede um código novo do segundo fator.</p>
      </Block>
      <Block n={11} title="Plano dos próximos três dias">
        {plan.length ? <div className="panel">{plan.sort((a, b) => rank[a.priority || "media"] - rank[b.priority || "media"]).map((t) => <RTaskRow key={t.code} t={t} sub={`${t.dept} · responsável: ${t.owner} · ${t.due_at ? `prazo ${fmtDate(t.due_at, DAY)}` : "sem prazo"}`} right={<Seal tone={t.priority === "critica" ? "bad" : t.priority === "alta" ? "warn" : ""}>{PRIO[t.priority || "media"]}</Seal>} />)}</div> : <None>Nenhuma ação planejada. Crie tarefas nas salas ou no Centro de Operações.</None>}
      </Block>

      <Sec title="Perguntas e encaminhamentos" n={data.notes.length}>
        {data.notes.length > 0 && <div className="panel" style={{ marginBottom: 10 }}>{data.notes.map((x) => <div key={x.id} className="of-ind"><span>{x.body}<small className="of-needs">{fmtDate(x.created_at, WHEN)}{x.department_id ? ` · ${ov.departments.find((d) => d.id === x.department_id)?.name}` : ""}</small></span></div>)}</div>}
        <div className="of-act">
          <label className="field"><span>Pergunta, cobrança ou decisão para registrar</span><textarea id="office-note-body" className="textarea" style={{ minHeight: 64 }} value={note.body} onChange={(e) => setNote({ ...note, body: e.target.value })} /></label>
          <div className="row-gap">
            <select id="office-note-dept" className="select" aria-label="Departamento" style={{ maxWidth: 300 }} value={note.department_id} onChange={(e) => setNote({ ...note, department_id: e.target.value })}><option value="">Toda a diretoria</option>{ov.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
            <button className="btn primary" disabled={busy || !note.body.trim()} onClick={addNote}>Registrar</button>
          </div>
          <span className="muted" style={{ fontSize: 13 }}>O registro fica nesta reunião. Para virar trabalho com responsável e prazo, crie uma tarefa na sala.</span>
        </div>
      </Sec>
      {rep && <ReportDialog rep={rep} onClose={() => setRep(null)} />}
    </div>
  );
}

function ReportDialog({ rep, onClose }: { rep: Rep; onClose: () => void }) {
  const r = rep.content, q = r.quality;
  const H = ({ n, t }: { n: number; t: string }) => <div className="of-sec" style={{ marginTop: 4 }}><span className="of-num">{n}</span><h2 style={{ fontSize: 15 }}>{t}</h2></div>;
  return (
    <Dialog wide onClose={onClose} label={`Relatório de ${r.department.name}`} title={`Relatório de departamento: ${r.department.name}`}>
      <div className="stack">
        <dl className="kv">
          <dt>Agente responsável</dt><dd>{r.department.agent_name} · {r.department.agent_role}</dd>
          <dt>Período analisado</dt><dd>{span(r.period.start, r.period.end)}</dd>
          <dt>Status do relatório</dt><dd><Seal tone={REP[rep.status][1]}>{REP[rep.status][0]}</Seal></dd>
          <dt>Qualidade dos dados</dt><dd>{q.indicators_with_data} de {q.indicators_total} indicadores com dados · {q.tools_connected} de {q.tools_total} ferramentas conectadas{q.tools_failing ? ` · ${q.tools_failing} com falha` : ""}{q.tools_silent ? ` · ${q.tools_silent} sem coleta no período` : ""}{q.stale ? ` · ${q.stale} indicadores sem coleta no período` : ""}</dd>
        </dl>
        <H n={1} t="Resumo executivo" /><p style={{ margin: 0, fontSize: 14 }}>{r.summary}</p>
        <H n={2} t="Operações realizadas" />
        {r.collections.length || r.operations.length ? <div>
          {r.collections.map((c) => <div key={c.tool} className="of-ind"><span>{c.name}: {c.ok} coleta(s) concluída(s){c.erro ? `, ${c.erro} com erro` : ""}<small className="of-needs">Responsável: {r.department.agent_name} · evidência: {c.evidence}</small></span></div>)}
          {r.operations.map((o) => <div key={o.id} className="of-ind"><span>{ACTION[o.action] || o.action} · {o.target}<small className="of-needs">{fmtDate(o.at, WHEN)} · {o.who} · registro nº {o.id}{o.evidence ? ` · ${o.evidence}` : ""}{logText({ ...o, id: String(o.id), actor_kind: "", detail: o.detail }) ? ` · ${logText({ ...o, id: String(o.id), actor_kind: "", detail: o.detail })}` : ""}</small></span></div>)}
        </div> : <None>Nenhuma operação registrada no período.</None>}
        <H n={3} t="Indicadores" />
        {r.indicators.length ? <div>{r.indicators.map((i) => <RIndRow key={i.key} i={i} />)}</div> : <None>Nenhum indicador com dados.</None>}
        {r.missing_indicators.length > 0 && <div>{r.missing_indicators.map((m) => <div key={m} className="of-ind"><span>{m}</span><Seal>Sem dados</Seal></div>)}</div>}
        <H n={4} t="Entregas concluídas" />
        {r.deliveries.length ? <div>{r.deliveries.map((d) => <RTaskRow key={d.code} t={d} sub={`concluída ${fmtDate(d.concluded_at, WHEN)} · evidência: ${(d.evidence || []).join("; ")}`} />)}</div> : <None>Nenhuma entrega concluída no período.</None>}
        {r.scorecard ? <p className="muted" style={{ fontSize: 13, margin: 0 }}>Placar do período: {r.scorecard.delivered} entrega(s), {r.scorecard.on_time} no prazo, {r.scorecard.late} fora do prazo; {r.scorecard.findings_opened} achado(s) aberto(s), {r.scorecard.findings_resolved} resolvido(s).</p> : <p className="muted" style={{ fontSize: 13, margin: 0 }}>Placar: sem dados para avaliação.</p>}
        <H n={5} t="Pendências" />
        {r.pending.length ? <div>{r.pending.map((p) => <RTaskRow key={p.code} t={p} sub={`${ST[p.status as St]}${p.due_at ? ` · prazo ${fmtDate(p.due_at, DAY)}` : ""}${p.reason ? ` · motivo: ${p.reason}` : ""}`} right={p.overdue ? <Seal tone="bad">Atrasada</Seal> : undefined} />)}</div> : <None>Nenhuma pendência.</None>}
        <H n={6} t="Riscos" />
        {r.risks.length ? <div>{r.risks.map((k) => <div key={k.title} className="of-ind"><span>{k.title}<small className="of-needs">{k.detail} Desde {fmtDate(k.since, WHEN)}.</small></span><Seal tone={k.severity === "info" ? "" : "bad"}>{k.severity}</Seal></div>)}</div> : <None>Nenhum risco aberto.</None>}
        <H n={7} t="Oportunidades" />
        {r.opportunities.length ? <div>{r.opportunities.map((o) => <RTaskRow key={o.code} t={o} sub={o.objective || "Sem objetivo descrito"} />)}</div> : <None>Nenhuma oportunidade registrada no backlog da sala.</None>}
        <H n={8} t="Plano dos próximos três dias" />
        {r.plan.length ? <div>{r.plan.map((t) => <RTaskRow key={t.code} t={t} sub={`responsável: ${t.owner} · ${t.due_at ? `prazo ${fmtDate(t.due_at, DAY)}` : "sem prazo"}`} right={<Seal>{PRIO[t.priority || "media"]}</Seal>} />)}</div> : <None>Nenhuma ação planejada.</None>}
        <H n={9} t="Decisões para o CEO" />
        {r.decisions.length ? <div>{r.decisions.map((d) => <RTaskRow key={d.code} t={d} sub={`${d.kind === "validacao" ? "aguarda validação" : `aguarda autorização (nível ${d.level})`}${d.why ? ` · motivo: ${d.why}` : ""}`} />)}</div> : <None>Nada dependia da sua decisão no fechamento do período.</None>}
        <H n={10} t="Fontes e evidências" />
        {r.sources.length ? <div>{r.sources.map((x) => <div key={x.tool} className="of-ind"><span>{x.name}<small className="of-needs">{x.connected ? `${x.source} · ${x.runs_ok} coleta(s) no período${x.runs_erro ? `, ${x.runs_erro} com erro` : ""}` : x.needs}</small></span><Seal tone={x.connected ? "good" : ""}>{x.connected ? "Conectado" : "Não conectado"}</Seal></div>)}</div> : <None>Este departamento não tem ferramenta de coleta.</None>}
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>{r.audit ? `Registro de atividades: nº ${r.audit.first} a ${r.audit.last} (${r.audit.count} registros de tarefas desta sala).` : "Sem registros de tarefas desta sala no período."} Gerado em {fmtDate(rep.generated_at, WHEN)}.</p>
      </div>
    </Dialog>
  );
}

// ---------- Tarefa ----------
// ---------- Inteligência do LinkBase (Fase 6) ----------
type Fact = { label: string; value?: number | null; text?: string | null; note?: string | null; unit?: string | null; source: string; at?: string | null; at_label?: string; kind?: string; task_id?: string | null; tone?: "bad" | "warn" | "good" };
type Answer = { id: string; question: string; status: "respondida" | "parcial" | "sem_dados"; summary: string; facts: Fact[]; lists: { title: string; items: string[] }[]; unavailable: { what: string; why: string; kind: string }[]; links: { label: string; href: string }[]; as_of: string };
type Trend = { key: string; label: string; unit: string | null; source: string; points: number; first: number; last: number; first_at: string; last_at: string; delta: number; change_pct: number | null; direction: "subindo" | "caindo" | "estavel" | null; series: number[] };
type IntelPanel = { questions: { id: string; question: string }[]; agents: { id: string; name: string; agent_name: string }[]; trends: Trend[]; collections: { total: number; since: string | null } };
type AskBody = { q?: string; dept?: string; text?: string };
const ANS: Record<string, [string, string]> = { respondida: ["Respondida", "good"], parcial: ["Parcial", "warn"], sem_dados: ["Sem dados", ""] };
const GAP: Record<string, string> = { nao_conectado: "Não conectado", sem_coleta: "Sem coleta", sem_fonte: "Sem fonte" };
const DIR: Record<string, string> = { subindo: "Subindo", caindo: "Caindo", estavel: "Estável" };
const DOT: Record<string, string> = { bad: "err", warn: "wait", good: "ok" };
let pendingAsk = ""; // pergunta digitada na Recepção, respondida ao abrir a Inteligência

function Spark({ v }: { v: number[] }) {
  if (v.length < 2) return null;
  const min = Math.min(...v), max = Math.max(...v), w = 96, h = 24;
  const pts = v.map((y, i) => `${((i / (v.length - 1)) * w).toFixed(1)},${(max === min ? h / 2 : h - 2 - ((y - min) / (max - min)) * (h - 4)).toFixed(1)}`).join(" ");
  return <svg className="of-spark" viewBox={`0 0 ${w} ${h}`} aria-hidden="true"><polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" /></svg>;
}

function FactRow({ f, openTask }: { f: Fact; openTask: (id: string) => void }) {
  const body = (
    <>
      <span>{f.tone && <span className={`statusdot ${DOT[f.tone]}`} style={{ display: "inline-block", marginRight: 8, verticalAlign: "middle" }} />}{f.label}{f.kind && KIND[f.kind] && <> <Seal tone="warn">{KIND[f.kind]}</Seal></>}</span>
      <b className="num">{f.value !== null && f.value !== undefined || f.text ? fmtVal(f.value ?? null, f.text ?? null, f.unit ?? null) : ""}</b>
      <small>{f.note ? `${f.note} · ` : ""}{f.source}{f.at ? ` · ${f.at_label || "em"} ${fmtDate(f.at, WHEN)}` : ""}</small>
    </>
  );
  return f.task_id ? <button className="of-metric of-fact" onClick={() => openTask(f.task_id!)}>{body}</button> : <div className="of-metric">{body}</div>;
}

function AnswerCard({ a, openTask }: { a: Answer; openTask: (id: string) => void }) {
  return (
    <section className="panel of-answer" aria-live="polite" data-answer={a.id} data-status={a.status}>
      <header><h2>{a.question}</h2><Seal tone={ANS[a.status][1]}>{ANS[a.status][0]}</Seal></header>
      <p className="of-lead">{a.summary}</p>
      {a.facts.length > 0 && <div className="of-metrics">{a.facts.map((f, i) => <FactRow key={i} f={f} openTask={openTask} />)}</div>}
      {a.lists.map((l) => <div key={l.title} className="of-group"><b>{l.title}</b><ul className="of-list" style={{ marginTop: 8 }}>{l.items.map((x, i) => <li key={i}>{x}</li>)}</ul></div>)}
      {a.unavailable.length > 0 && (
        <div className="of-group"><b>Informações indisponíveis</b>
          {a.unavailable.map((u, i) => <div key={i} className="of-ind"><span>{u.what}<small className="of-needs">{u.why}</small></span><Seal>{GAP[u.kind] || "Sem dados"}</Seal></div>)}
        </div>
      )}
      {a.links.length > 0 && <div className="row-gap" style={{ marginTop: 12 }}>{a.links.map((l) => <a key={l.href + l.label} className="btn sm" href={l.href}>{l.label}</a>)}</div>}
      <small className="muted" style={{ display: "block", marginTop: 12 }}>Montada em {fmtDate(a.as_of, WHEN)} com os registros existentes. Só leitura: perguntar não autoriza nem executa nada.</small>
    </section>
  );
}

function Intelligence({ ov, rev, openTask }: { ov: Overview } & Ctx) {
  const data = useLoad<IntelPanel>("office/intel", rev);
  const [ans, setAns] = useState<Answer | null>(null);
  const [miss, setMiss] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const last = useRef<AskBody>({ q: "hoje" });
  const ask = useCallback((body: AskBody) => {
    last.current = body;
    setBusy(true);
    call<{ answer: Answer | null }>("office/intel/ask", { method: "POST", body }).then((r) => { setAns(r.answer); setMiss(r.answer ? "" : body.text || ""); }, fail).finally(() => setBusy(false));
  }, []);
  // Ao abrir: responde a pergunta trazida da Recepção, ou "Como está a empresa hoje?". Depois de qualquer mudança, refaz a pergunta atual.
  useEffect(() => {
    if (pendingAsk) { last.current = { text: pendingAsk }; setText(pendingAsk); pendingAsk = ""; }
    ask(last.current);
  }, [ask, rev]);
  if (!data) return <div className="skeleton" style={{ height: 120 }} />;
  const blind = ov.integrations.filter((i) => !i.connected);
  const moving = data.trends.filter((t) => t.direction);
  return (
    <div className="stack-l">
      <div className="page-head"><div><h1>Inteligência do LinkBase</h1><p className="sub">Respostas montadas só com registros do Office: métricas coletadas, tarefas, alertas e relatórios. Não usa modelo de linguagem, não tem custo por pergunta e não completa lacunas: o que falta aparece como indisponível.</p></div></div>
      <div className="stack">
        <form className="of-ask" onSubmit={(e) => { e.preventDefault(); if (text.trim().length >= 3) ask({ text: text.trim() }); }}>
          <input id="office-ask" className="input" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder="Pergunte: quanto estamos gastando?" aria-label="Pergunta" />
          <button className="btn primary" disabled={busy || text.trim().length < 3}><Icon name="search" /> Perguntar</button>
        </form>
        <div className="chips of-qs" role="group" aria-label="Perguntas prontas">
          {data.questions.map((q) => <button key={q.id} className={`chip${ans?.id === q.id ? " on" : ""}`} onClick={() => { setText(""); ask({ q: q.id }); }}>{q.question}</button>)}
        </div>
      </div>
      {miss && <div className="notice warn"><Icon name="info" /><span><b>Sem correspondência.</b> A busca é por palavras-chave e não encontrou pergunta nem agente para "{miss}". Escolha uma das perguntas prontas ou um agente.</span></div>}
      {ans ? <AnswerCard a={ans} openTask={openTask} /> : !miss && <div className="skeleton" style={{ height: 160 }} />}
      <Sec title="Perguntar a um agente" n={data.agents.length}>
        <div className="chips of-qs" role="group" aria-label="Agentes">
          {data.agents.map((a) => <button key={a.id} className={`chip${ans?.id === `agente:${a.id}` ? " on" : ""}`} title={a.name} onClick={() => { setText(""); ask({ dept: a.id }); }}>{a.agent_name}</button>)}
        </div>
      </Sec>
      <Sec title="Tendências em 30 dias" n={moving.length}>
        {moving.length ? <div className="panel">{moving.map((t) => (
          <div key={t.key} className="of-ind of-trend">
            <span>{t.label}<small className="of-needs">{t.source} · {t.points} coletas, de {fmtDate(t.first_at, WHEN)} a {fmtDate(t.last_at, WHEN)}</small></span>
            <Spark v={t.series} /><b className="num">{fmtVal(t.first, null, t.unit)} → {fmtVal(t.last, null, t.unit)}</b><Seal>{DIR[t.direction!]}{t.change_pct ? ` ${t.change_pct > 0 ? "+" : ""}${t.change_pct}%` : ""}</Seal>
          </div>
        ))}</div> : <None>Sem dados para avaliação.</None>}
        <small className="of-needs" style={{ marginTop: 8 }}>{data.trends.length - moving.length > 0 ? `${data.trends.length - moving.length} ${data.trends.length - moving.length === 1 ? "métrica coletada ainda não tem" : "métricas coletadas ainda não têm"} histórico suficiente. ` : ""}Tendência só aparece com três coletas ou mais, em pelo menos um dia de intervalo. Não há projeção: o Office compara o que foi medido.</small>
      </Sec>
      <Sec title="Riscos abertos" n={ov.findings.length}><FindingList findings={ov.findings} openTask={openTask} /></Sec>
      <Sec title="Pontos cegos" n={blind.length}>
        {blind.length ? <div className="panel">{blind.map((i) => <div key={i.id} className="of-ind"><span>{i.name}<small className="of-needs">{i.needs}</small></span><Seal>Não conectado</Seal></div>)}</div> : <None>Todas as fontes previstas estão conectadas.</None>}
      </Sec>
      <div className="row-gap"><a className="btn" href="#reunioes"><Icon name="clock" /> Histórico de relatórios</a><a className="btn" href="#arquivo"><Icon name="folder" /> Arquivo Corporativo</a></div>
    </div>
  );
}

// ---------- 2ª onda: Centro Financeiro, Sala de Desenvolvimento e Centro de Segurança ----------
type Entry = { id: string; kind: "receita" | "despesa"; nature: "real" | "estimativa" | "hipotese"; category: string; description: string; amount: number; occurred_on: string; recurring: boolean; evidence: string | null; voided_at: string | null; void_reason: string | null };
type FinData = { month: string; current: string; categories: Record<"receita" | "despesa", string[]>; entries: Entry[]; months: { month: string; kind: string; nature: string; total: number }[]; dre: { kind: string; category: string; nature: string; total: number; n: number }[]; cash: { month: string; receita: number; despesa: number; acumulado: number }[] };
const NATURE: Record<string, [string, string]> = { real: ["Real", "good"], estimativa: ["Estimativa", "warn"], hipotese: ["Hipótese", ""] };
const monthName = (m: string) => fmtDate(`${m}-15T12:00:00Z`, { month: "short", year: "numeric" });
const dayOnly = (d: string) => fmtDate(`${d}T12:00:00Z`, { day: "2-digit", month: "short", year: "numeric" });
const Scroll = ({ children }: { children: ReactNode }) => <div className="panel" style={{ padding: 0, overflowX: "auto" }}>{children}</div>;
const money = (v: number) => (v ? brl(v) : "—");

function Finance({ rev, mutated }: Ctx) {
  const [month, setMonth] = useState("");
  const data = useLoad<FinData>(`office/finance${month ? `?month=${month}` : ""}`, rev);
  const [adding, setAdding] = useState(false);
  const [voiding, setVoiding] = useState<Entry | null>(null);
  if (!data) return <div className="skeleton" style={{ height: 120 }} />;
  const active = data.entries.filter((e) => !e.voided_at);
  const sum = (kind: string, nature: string, cat?: string) => data.dre.filter((r) => r.kind === kind && r.nature === nature && (!cat || r.category === cat)).reduce((a, r) => a + r.total, 0);
  const cats = (kind: string) => [...new Set(data.dre.filter((r) => r.kind === kind).map((r) => r.category))];
  const recurring = active.filter((e) => e.recurring && e.kind === "despesa" && e.nature === "real" && e.occurred_on.startsWith(data.month)).reduce((a, e) => a + e.amount, 0);
  const months = [...new Set(data.months.map((r) => r.month))];
  const at = (m: string, kind: string, nature: string) => data.months.find((r) => r.month === m && r.kind === kind && r.nature === nature)?.total ?? 0;
  const hasReal = active.some((e) => e.nature === "real");
  const NAT = ["real", "estimativa", "hipotese"];
  return (
    <div className="stack-l">
      <div className="page-head">
        <div><h1>Centro Financeiro</h1><p className="sub">Receitas, despesas e previsões lançadas por você. Valor real exige evidência; estimativa e hipótese ficam marcadas e nunca entram no resultado. O Office não projeta sozinho.</p></div>
        <div className="actions">
          <input id="office-fin-month" className="input" type="month" style={{ width: 170 }} value={data.month} onChange={(e) => setMonth(e.target.value)} aria-label="Mês de referência" />
          <button className="btn primary" onClick={() => setAdding(true)}><Icon name="plus" /> Novo lançamento</button>
        </div>
      </div>
      {!active.length ? <div className="notice"><Icon name="info" /><span><b>Sem dados.</b> Nenhum lançamento registrado. Sem integração de cobrança, receita e despesa só existem aqui quando você lança.</span></div> : (
        <>
          <div className="of-kpis" data-month={data.month}>
            <div className="of-kpi"><b>{hasReal ? brl(sum("receita", "real")) : "—"}</b>Receita real · {monthName(data.month)}</div>
            <div className="of-kpi"><b>{hasReal ? brl(sum("despesa", "real")) : "—"}</b>Despesa real</div>
            <div className={`of-kpi${sum("receita", "real") - sum("despesa", "real") < 0 ? " bad" : ""}`}><b>{hasReal ? brl(sum("receita", "real") - sum("despesa", "real")) : "—"}</b>Resultado real</div>
            <div className="of-kpi"><b>{hasReal ? brl(recurring) : "—"}</b>Despesas recorrentes</div>
          </div>
          <Sec title={`DRE simplificada · ${monthName(data.month)}`}>
            {data.dre.length ? <Scroll><table className="of-table of-money">
              <thead><tr><th>Conta</th><th>Real</th><th>Estimativa</th><th>Hipótese</th></tr></thead>
              <tbody>
                {(["receita", "despesa"] as const).map((k) => [
                  <tr key={k} className="total"><td>{k === "receita" ? "Receitas" : "Despesas"}</td>{NAT.map((nt) => <td key={nt}>{money(sum(k, nt))}</td>)}</tr>,
                  ...cats(k).map((c) => <tr key={k + c}><td className="sub">{c}</td>{NAT.map((nt) => <td key={nt}>{money(sum(k, nt, c))}</td>)}</tr>),
                ])}
                <tr className="total"><td>Resultado</td>{NAT.map((nt) => <td key={nt}>{sum("receita", nt) || sum("despesa", nt) ? brl(sum("receita", nt) - sum("despesa", nt)) : "—"}</td>)}</tr>
              </tbody>
            </table></Scroll> : <None>Nenhum lançamento em {monthName(data.month)}.</None>}
          </Sec>
          <Sec title="Fluxo de caixa" n={data.cash.length}>
            {data.cash.length ? <Scroll><table className="of-table of-money">
              <thead><tr><th>Mês</th><th>Entradas</th><th>Saídas</th><th>Saldo do mês</th><th>Acumulado</th></tr></thead>
              <tbody>{data.cash.map((c) => <tr key={c.month}><td>{monthName(c.month)}</td><td>{money(c.receita)}</td><td>{money(c.despesa)}</td><td>{brl(c.receita - c.despesa)}</td><td>{brl(c.acumulado)}</td></tr>)}</tbody>
            </table></Scroll> : <None>Sem valores reais lançados.</None>}
            <small className="of-needs" style={{ marginTop: 8 }}>Só valores reais, até hoje. O acumulado soma os lançamentos desde o primeiro; não é saldo bancário.</small>
          </Sec>
          <Sec title="Previsto e realizado">
            <Scroll><table className="of-table of-money">
              <thead><tr><th>Mês</th><th>Receita real</th><th>Receita prevista</th><th>Despesa real</th><th>Despesa prevista</th><th>Despesa em hipótese</th></tr></thead>
              <tbody>{months.map((m) => <tr key={m}><td>{monthName(m)}{m === data.current && <> <Seal tone="lime">Atual</Seal></>}</td><td>{money(at(m, "receita", "real"))}</td><td>{money(at(m, "receita", "estimativa"))}</td><td>{money(at(m, "despesa", "real"))}</td><td>{money(at(m, "despesa", "estimativa"))}</td><td>{money(at(m, "despesa", "hipotese"))}</td></tr>)}</tbody>
            </table></Scroll>
            <small className="of-needs" style={{ marginTop: 8 }}>Meses futuros mostram só o que você lançou como estimativa ou hipótese.</small>
          </Sec>
        </>
      )}
      <Sec title="Lançamentos" n={data.entries.length}>
        {data.entries.length ? <div className="panel">{data.entries.map((e) => (
          <div key={e.id} className="of-ind of-entry" style={e.voided_at ? { opacity: .55 } : undefined}>
            <span>{e.description}<small className="of-needs">{dayOnly(e.occurred_on)} · {e.category}{e.evidence ? ` · ${e.evidence}` : ""}{e.voided_at ? ` · anulado: ${e.void_reason}` : ""}</small></span>
            {e.recurring && <Seal>Recorrente</Seal>}
            <Seal tone={e.voided_at ? "" : NATURE[e.nature][1]}>{e.voided_at ? "Anulado" : NATURE[e.nature][0]}</Seal>
            <b className="num">{e.kind === "despesa" ? "− " : "+ "}{brl(e.amount)}</b>
            {!e.voided_at && <button className="btn ghost sm" onClick={() => setVoiding(e)} aria-label={`Anular ${e.description}`}>Anular</button>}
          </div>
        ))}</div> : <None>Nenhum lançamento.</None>}
      </Sec>
      {adding && <NewEntry categories={data.categories} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); mutated(); }} />}
      {voiding && <Reason title="Anular lançamento" label="Motivo da anulação" action="Anular" hint={`${voiding.description} · ${brl(voiding.amount)}. O lançamento continua visível como anulado; para corrigir, lance de novo.`} onClose={() => setVoiding(null)}
        onConfirm={(reason) => call(`office/finance/${voiding.id}/void`, { body: { reason } }).then(() => { toast("Lançamento anulado."); setVoiding(null); mutated(); })} />}
    </div>
  );
}

function Reason({ title, label, action, hint, onClose, onConfirm }: { title: string; label: string; action: string; hint: string; onClose: () => void; onConfirm: (text: string) => Promise<unknown> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const go = () => { setBusy(true); onConfirm(text.trim()).catch(fail).finally(() => setBusy(false)); };
  return (
    <Dialog title={title} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Desistir</button><button className="btn primary" disabled={busy || text.trim().length < 3} onClick={go}>{action}</button></>}>
      <div className="stack"><p className="muted" style={{ margin: 0, fontSize: 14 }}>{hint}</p><label className="field"><span>{label}</span><input id="office-reason" className="input" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} /></label></div>
    </Dialog>
  );
}

function NewEntry({ categories, onClose, onSaved }: { categories: FinData["categories"]; onClose: () => void; onSaved: () => void }) {
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const [f, setF] = useState({ kind: "despesa" as "receita" | "despesa", nature: "real", category: "", description: "", amount: "", occurred_on: today, evidence: "", recurring: false });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = () => { setBusy(true); call("office/finance", { body: f }).then(() => { toast("Lançamento registrado."); onSaved(); }, fail).finally(() => setBusy(false)); };
  const ok = f.category && f.description.trim() && f.amount.trim() && f.occurred_on && (f.nature !== "real" || f.evidence.trim());
  return (
    <Dialog title="Novo lançamento" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy || !ok} onClick={save}>Registrar</button></>}>
      <div className="stack">
        <div className="form-grid">
          <label className="field"><span>Tipo</span><select id="office-fin-kind" className="select" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as "receita" | "despesa", category: "" })}><option value="despesa">Despesa</option><option value="receita">Receita</option></select></label>
          <label className="field"><span>Natureza</span><select id="office-fin-nature" className="select" value={f.nature} onChange={set("nature")}><option value="real">Real (aconteceu, com evidência)</option><option value="estimativa">Estimativa (previsto)</option><option value="hipotese">Hipótese (cenário)</option></select></label>
          <label className="field"><span>Categoria</span><select id="office-fin-category" className="select" value={f.category} onChange={set("category")}><option value="">Escolha</option>{categories[f.kind].map((c) => <option key={c}>{c}</option>)}</select></label>
        </div>
        <label className="field"><span>Descrição</span><input id="office-fin-desc" className="input" value={f.description} onChange={set("description")} maxLength={200} /></label>
        <div className="form-grid">
          <label className="field"><span>Valor em reais</span><input id="office-fin-amount" className="input" inputMode="decimal" placeholder="1234,56" value={f.amount} onChange={set("amount")} /></label>
          <label className="field"><span>Data</span><input id="office-fin-date" className="input" type="date" value={f.occurred_on} onChange={set("occurred_on")} /></label>
        </div>
        <label className="field"><span>Evidência{f.nature === "real" ? " (obrigatória para valor real)" : " (opcional)"}</span><input id="office-fin-evidence" className="input" value={f.evidence} onChange={set("evidence")} maxLength={300} placeholder="Número da nota, fatura ou comprovante" /></label>
        <label className="row-gap" style={{ fontSize: 14 }}><input id="office-fin-recurring" type="checkbox" checked={f.recurring} onChange={(e) => setF({ ...f, recurring: e.target.checked })} /> Recorrente (repete todo mês)</label>
      </div>
    </Dialog>
  );
}

type RmItem = { id: string; kind: "funcionalidade" | "melhoria" | "bug" | "divida"; title: string; description: string | null; status: "planejada" | "em_desenvolvimento" | "concluida" | "existente" | "descartada"; target_on: string | null; task_id: string | null; task_code: string | null; task_status: St | null; evidence: string | null; updated_at: string; concluded_at: string | null };
const RM_KIND: Record<string, [string, string]> = { funcionalidade: ["Funcionalidade", "lime"], melhoria: ["Melhoria", ""], bug: ["Bug", "bad"], divida: ["Dívida técnica", "warn"] };
const RM_COLS: [RmItem["status"], string][] = [["planejada", "Planejadas"], ["em_desenvolvimento", "Em desenvolvimento"], ["concluida", "Concluídas"], ["existente", "Existentes"]];
const RM_STATUS: Record<string, string> = { planejada: "Planejada", em_desenvolvimento: "Em desenvolvimento", concluida: "Concluída", existente: "Existente", descartada: "Descartada" };

function Roadmap({ rev, mutated, openTask }: Ctx) {
  const data = useLoad<{ items: RmItem[]; releases: { commit: string; built_at: string }[] }>("office/roadmap", rev);
  const [kind, setKind] = useState("todos");
  const [edit, setEdit] = useState<RmItem | "novo" | null>(null);
  if (!data) return <div className="skeleton" style={{ height: 120 }} />;
  const items = data.items.filter((i) => kind === "todos" || i.kind === kind);
  const dropped = items.filter((i) => i.status === "descartada");
  return (
    <div className="stack-l">
      <div className="page-head">
        <div><h1>Sala de Desenvolvimento</h1><p className="sub">Roadmap do produto: o que existe, o que está planejado, o que está em desenvolvimento e o que foi concluído. Bugs e dívida técnica entram no mesmo quadro. Os itens são registrados por você.</p></div>
        <div className="actions"><a className="btn" href="#sala-engenharia"><Icon name="grid" /> Sala de Engenharia</a><button className="btn primary" onClick={() => setEdit("novo")}><Icon name="plus" /> Novo item</button></div>
      </div>
      <div style={{ overflowX: "auto" }}><Seg label="Tipo de item" value={kind} onChange={setKind} options={[{ value: "todos", label: "Tudo" }, { value: "funcionalidade", label: "Funcionalidades" }, { value: "melhoria", label: "Melhorias" }, { value: "bug", label: "Bugs" }, { value: "divida", label: "Dívida técnica" }]} /></div>
      {!data.items.length ? <div className="notice"><Icon name="info" /><span><b>Sem dados.</b> O roadmap começa vazio. Registre o que já existe no produto e o que está planejado; nada é preenchido automaticamente.</span></div> : (
        <div className="of-board">
          {RM_COLS.map(([st, label]) => {
            const col = items.filter((i) => i.status === st);
            return (
              <section key={st} className="of-col" data-col={st}>
                <div className="of-sec"><h2>{label}</h2><span className="count">{col.length}</span></div>
                {col.length ? col.map((i) => (
                  <button key={i.id} className="of-card" onClick={() => setEdit(i)}>
                    <span className="row-gap"><Seal tone={RM_KIND[i.kind][1]}>{RM_KIND[i.kind][0]}</Seal>{i.task_code && <Seal>{i.task_code}</Seal>}</span>
                    <b>{i.title}</b>
                    <small>{i.status === "concluida" && i.concluded_at ? `Concluída em ${fmtDate(i.concluded_at)} · ${i.evidence}` : i.target_on ? `Previsão: ${dayOnly(i.target_on)}` : "Sem previsão"}</small>
                  </button>
                )) : <None>Nenhum item.</None>}
              </section>
            );
          })}
        </div>
      )}
      {dropped.length > 0 && <Sec title="Descartados" n={dropped.length}><div className="panel">{dropped.map((i) => <div key={i.id} className="of-ind"><span>{i.title}</span><button className="btn ghost sm" onClick={() => setEdit(i)}>Abrir</button></div>)}</div></Sec>}
      <Sec title="Publicações registradas" n={data.releases.length}>
        {data.releases.length ? <div className="panel">{data.releases.map((r) => <div key={r.commit + r.built_at} className="of-ind"><span>Commit {r.commit.slice(0, 7)}<small className="of-needs">Construído em {fmtDate(r.built_at, WHEN)} · registrado pelo próprio servidor</small></span><Seal tone="good">Produção</Seal></div>)}</div>
          : <None>Nenhuma publicação registrada ainda. O servidor registra o build em execução a cada coleta.</None>}
      </Sec>
      {edit && <RoadmapDialog item={edit === "novo" ? null : edit} openTask={openTask} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); mutated(); }} />}
    </div>
  );
}

function RoadmapDialog({ item, openTask, onClose, onSaved }: { item: RmItem | null; openTask: (id: string) => void; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ kind: item?.kind ?? "funcionalidade", title: item?.title ?? "", description: item?.description ?? "", status: item?.status ?? "planejada", target_on: item?.target_on ?? "", task_code: item?.task_code ?? "", evidence: item?.evidence ?? "" });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = () => {
    setBusy(true);
    const body = item ? { title: f.title, description: f.description, status: f.status, target_on: f.target_on || null, task_code: f.task_code, evidence: f.evidence } : { kind: f.kind, title: f.title, description: f.description, status: f.status, target_on: f.target_on || null, task_code: f.task_code };
    call(item ? `office/roadmap/${item.id}` : "office/roadmap", { method: item ? "PATCH" : "POST", body }).then(() => { toast(item ? "Item atualizado." : "Item registrado."); onSaved(); }, fail).finally(() => setBusy(false));
  };
  const states = item ? Object.keys(RM_STATUS) : ["planejada", "em_desenvolvimento", "existente"];
  return (
    <Dialog title={item ? "Item do roadmap" : "Novo item do roadmap"} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy || !f.title.trim()} onClick={save}>{item ? "Salvar" : "Registrar"}</button></>}>
      <div className="stack">
        <label className="field"><span>Título</span><input id="office-rm-title" className="input" value={f.title} onChange={set("title")} maxLength={200} /></label>
        <div className="form-grid">
          {!item && <label className="field"><span>Tipo</span><select id="office-rm-kind" className="select" value={f.kind} onChange={set("kind")}>{Object.entries(RM_KIND).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></label>}
          <label className="field"><span>Estado</span><select id="office-rm-status" className="select" value={f.status} onChange={set("status")}>{states.map((k) => <option key={k} value={k}>{RM_STATUS[k]}</option>)}</select></label>
          <label className="field"><span>Previsão</span><input id="office-rm-target" className="input" type="date" value={f.target_on} onChange={set("target_on")} /></label>
        </div>
        <label className="field"><span>Descrição</span><textarea id="office-rm-desc" className="textarea" style={{ minHeight: 70 }} value={f.description} onChange={set("description")} maxLength={2000} /></label>
        <label className="field"><span>Tarefa vinculada (código, opcional)</span><input id="office-rm-task" className="input" value={f.task_code} onChange={set("task_code")} placeholder="LB-0001" maxLength={20} /></label>
        {item && f.status === "concluida" && <label className="field"><span>Evidência da conclusão</span><input id="office-rm-evidence" className="input" value={f.evidence} onChange={set("evidence")} maxLength={300} placeholder="Release, commit ou link. Dispensada se a tarefa vinculada estiver concluída." /></label>}
        {item?.task_id && <button className="btn sm" style={{ justifySelf: "start" }} onClick={() => { onClose(); openTask(item.task_id!); }}><Icon name="external" /> Abrir {item.task_code}</button>}
      </div>
    </Dialog>
  );
}

type Att = { id: string; posture: "adequada" | "atencao" | "critica"; summary: string; open_critical: number; open_high: number; open_other: number; last_audit_on: string | null; next_review_on: string | null; reference: string; created_at: string; expired: boolean };
const POSTURE: Record<string, [string, string]> = { adequada: ["Adequada", "good"], atencao: ["Atenção", "warn"], critica: ["Crítica", "bad"] };

function Security({ ov, rev, mutated, openTask, newTask }: { ov: Overview } & Ctx) {
  const data = useLoad<{ current: Att | null; history: Att[]; activity: { label: string; entradas: number; recusados: number; negados: number }[] }>("office/security", rev);
  const tasks = useLoad<{ tasks: Task[] }>("office/tasks?dept=seguranca", rev);
  const [attesting, setAttesting] = useState(false);
  if (!data || !tasks) return <div className="skeleton" style={{ height: 120 }} />;
  const a = data.current;
  const risks = ov.findings.filter((f) => f.department_id === "seguranca");
  return (
    <div className="stack-l">
      <div className="page-head">
        <div><h1>Centro de Segurança</h1><p className="sub">Postura atestada por você, riscos abertos e auditorias autorizadas. O Office não executa auditoria nem lê o registro isolado: mostra só o que você atesta e o que o próprio registro de atividades contém.</p></div>
        <div className="actions"><button className="btn" onClick={() => newTask("seguranca")}><Icon name="plus" /> Nova tarefa de segurança</button><button className="btn primary" onClick={() => setAttesting(true)}><Icon name="check" /> Registrar atestado</button></div>
      </div>
      <div className="notice"><Icon name="lock" /><span><b>Auditoria ativa só depois da sua autorização.</b> Registre a auditoria como tarefa de nível 3 nesta sala: ela só anda com o seu código. A execução acontece fora do Office, no mecanismo isolado, e os detalhes técnicos ficam lá.</span></div>
      <Sec title="Postura atestada">
        {a ? (
          <div className="panel stack" data-posture={a.posture}>
            <header><Seal tone={POSTURE[a.posture][1]}>{POSTURE[a.posture][0]}</Seal>{a.expired && <Seal tone="warn">Atestado vencido</Seal>}<span className="muted" style={{ fontSize: 13 }}>Atestado em {fmtDate(a.created_at, WHEN)}</span></header>
            <p className="of-lead" style={{ marginBottom: 0 }}>{a.summary}</p>
            <div className="of-metrics">
              <div className="of-metric"><span>Achados críticos abertos</span><b className="num">{a.open_critical}</b></div>
              <div className="of-metric"><span>Achados altos abertos</span><b className="num">{a.open_high}</b></div>
              <div className="of-metric"><span>Demais achados abertos</span><b className="num">{a.open_other}</b></div>
              <div className="of-metric"><span>Último ciclo de auditoria</span><b className="num">{a.last_audit_on ? dayOnly(a.last_audit_on) : "—"}</b></div>
              <div className="of-metric"><span>Próxima revisão</span><b className="num">{a.next_review_on ? dayOnly(a.next_review_on) : "—"}</b></div>
            </div>
            <small className="muted">Referência: {a.reference}. Números informados por você; o Office não confere com o registro isolado.</small>
          </div>
        ) : <div className="notice"><Icon name="info" /><span><b>Sem dados.</b> Nenhum atestado registrado. O Office não avalia a segurança sozinho.</span></div>}
      </Sec>
      <Sec title="Acesso ao Office">
        <Scroll><table className="of-table" style={{ minWidth: 520 }}>
          <thead><tr><th>Período</th><th>Entradas</th><th>Códigos recusados</th><th>Tentativas de outras contas</th></tr></thead>
          <tbody>{data.activity.map((r) => <tr key={r.label}><td>{r.label}</td><td>{r.entradas}</td><td>{r.recusados}</td><td>{r.negados}</td></tr>)}</tbody>
        </table></Scroll>
        <small className="of-needs" style={{ marginTop: 8 }}>Fonte: registro de atividades do próprio Office.</small>
      </Sec>
      <Sec title="Riscos abertos" n={risks.length}><FindingList findings={risks} openTask={openTask} /></Sec>
      <Sec title="Auditorias e ações de segurança" n={tasks.tasks.length}><TaskList tasks={tasks.tasks} openTask={openTask} empty="Nenhuma tarefa de segurança registrada." /></Sec>
      <Sec title="Histórico de atestados" n={data.history.length}>
        {data.history.length ? <div className="panel">{data.history.map((h) => <div key={h.id} className="of-ind"><span>{h.summary}<small className="of-needs">{fmtDate(h.created_at, WHEN)} · críticos {h.open_critical} · altos {h.open_high} · demais {h.open_other} · {h.reference}</small></span><Seal tone={POSTURE[h.posture][1]}>{POSTURE[h.posture][0]}</Seal></div>)}</div> : <None>Nenhum atestado.</None>}
      </Sec>
      {attesting && <Attest onClose={() => setAttesting(false)} onSaved={() => { setAttesting(false); mutated(); }} />}
    </div>
  );
}

function Attest({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ posture: "", summary: "", open_critical: "0", open_high: "0", open_other: "0", last_audit_on: "", next_review_on: "", reference: "" });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const num = (k: "open_critical" | "open_high" | "open_other") => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value.replace(/\D/g, "").slice(0, 4) });
  const save = () => { setBusy(true); call("office/security/attestations", { body: { ...f, open_critical: Number(f.open_critical || 0), open_high: Number(f.open_high || 0), open_other: Number(f.open_other || 0) } }).then(() => { toast("Atestado registrado."); onSaved(); }, fail).finally(() => setBusy(false)); };
  return (
    <Dialog title="Registrar atestado de segurança" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy || !f.posture || !f.summary.trim() || !f.reference.trim()} onClick={save}>Atestar</button></>}>
      <div className="stack">
        <p className="muted" style={{ margin: 0, fontSize: 14 }}>O atestado é executivo e não pode ser alterado depois. Não inclua endereços, rotas nem identificadores de falha: o detalhe fica no registro isolado.</p>
        <label className="field"><span>Postura</span><select id="office-att-posture" className="select" value={f.posture} onChange={set("posture")}><option value="">Escolha</option><option value="adequada">Adequada</option><option value="atencao">Atenção</option><option value="critica">Crítica</option></select></label>
        <label className="field"><span>Resumo executivo (até 280 caracteres)</span><textarea id="office-att-summary" className="textarea" style={{ minHeight: 70 }} value={f.summary} onChange={set("summary")} maxLength={280} /></label>
        <div className="form-grid">
          <label className="field"><span>Críticos abertos</span><input id="office-att-critical" className="input" inputMode="numeric" value={f.open_critical} onChange={num("open_critical")} /></label>
          <label className="field"><span>Altos abertos</span><input id="office-att-high" className="input" inputMode="numeric" value={f.open_high} onChange={num("open_high")} /></label>
          <label className="field"><span>Demais abertos</span><input id="office-att-other" className="input" inputMode="numeric" value={f.open_other} onChange={num("open_other")} /></label>
        </div>
        <div className="form-grid">
          <label className="field"><span>Último ciclo de auditoria</span><input id="office-att-last" className="input" type="date" value={f.last_audit_on} onChange={set("last_audit_on")} /></label>
          <label className="field"><span>Próxima revisão</span><input id="office-att-next" className="input" type="date" value={f.next_review_on} onChange={set("next_review_on")} /></label>
        </div>
        <label className="field"><span>Referência no registro isolado</span><input id="office-att-ref" className="input" value={f.reference} onChange={set("reference")} maxLength={200} placeholder="Ex.: ciclo de novembro, entrada 12" /></label>
      </div>
    </Dialog>
  );
}

function actionLabel(t: Task, to: St) {
  if (t.status === "bloqueada" && to === t.resume_status) return "Retomar";
  if (to === "planejada") return t.status === "falha" ? "Replanejar" : "Planejar";
  if (to === "autorizada") return t.level >= 2 ? "Autorizar" : "Autorizar (nível 1)";
  if (to === "backlog") return t.level >= 2 ? "Rejeitar" : "Voltar ao backlog";
  if (to === "em_execucao") return t.status === "em_validacao" ? "Devolver para execução" : "Iniciar execução";
  return { em_validacao: "Enviar para validação", concluida: "Concluir", bloqueada: "Bloquear", falha: "Registrar falha", cancelada: "Cancelar tarefa" }[to as string] || ST[to];
}

function TaskDialog({ id, rev, mutated, openTask, onClose }: { id: string; rev: number; mutated: () => void; openTask: (id: string) => void; onClose: () => void }) {
  const d = useLoad<Detail>(`office/tasks/${id}`, rev);
  const [to, setTo] = useState<St | null>(null);
  const [note, setNote] = useState("");
  const [code, setCode] = useState("");
  const [confirm, setConfirm] = useState("");
  const [dep, setDep] = useState("");
  const [ev, setEv] = useState({ kind: "link", ref: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<Record<string, string> | null>(null);
  const depts = useLoad<Overview>(edit ? "office/overview" : null, 0)?.departments;
  useEffect(() => { setTo(null); setNote(""); setCode(""); setConfirm(""); setEdit(null); }, [id, d?.task.status]);
  if (!d || d.task.id !== id) return <Dialog title="Tarefa" onClose={onClose}><div className="skeleton" style={{ height: 80 }} /></Dialog>;
  const t = d.task;
  const scopeOpen = t.status === "backlog" || t.status === "planejada";
  const closed = t.status === "concluida" || t.status === "cancelada";
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try { await fn(); if (ok) toast(ok); mutated(); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const needNote = !!to && (["bloqueada", "cancelada", "falha"].includes(to) || (to === "backlog" && t.level >= 2));
  const needCode = to === "autorizada" && t.level >= 2;
  const needConfirm = needCode && t.level === 3;
  const ready = !!to && (!needNote || note.trim()) && (!needCode || code.length === 6) && (!needConfirm || confirm.trim() === t.code);
  const move = () => run(() => call(`office/tasks/${t.id}/transition`, { body: { to, note, code, confirm } }), `${t.code}: ${ST[to as St]}.`);
  const startEdit = () => setEdit({ title: t.title, objective: t.objective || "", description: t.description || "", level: String(t.level), department_id: t.department_id, priority: t.priority, due: t.due_at ? new Date(t.due_at).toLocaleDateString("sv-SE") : "", next_action: t.next_action || "" });
  const ed = (k: string) => ({ value: edit?.[k] ?? "", onChange: (e: { target: { value: string } }) => setEdit({ ...edit, [k]: e.target.value }) });
  // Envia só o que mudou; campos de escopo ficam travados depois da autorização.
  const saveEdit = () => run(async () => {
    if (!edit) return;
    const body: Record<string, unknown> = {};
    if (scopeOpen) {
      if (edit.title !== t.title) body.title = edit.title;
      if (edit.objective !== (t.objective || "")) body.objective = edit.objective;
      if (edit.description !== (t.description || "")) body.description = edit.description;
      if (Number(edit.level) !== t.level) body.level = Number(edit.level);
      if (edit.department_id !== t.department_id) body.department_id = edit.department_id;
    }
    if (edit.priority !== t.priority) body.priority = edit.priority;
    const due = edit.due ? new Date(`${edit.due}T23:59:59`).toISOString() : null;
    if (edit.due !== (t.due_at ? new Date(t.due_at).toLocaleDateString("sv-SE") : "")) body.due_at = due;
    if (edit.next_action !== (t.next_action || "")) body.next_action = edit.next_action;
    if (Object.keys(body).length) await call(`office/tasks/${t.id}`, { method: "PATCH", body });
    setEdit(null);
  }, "Tarefa atualizada.");
  return (
    <Dialog wide onClose={onClose} label={`Tarefa ${t.code}`} title={<span className="row-gap"><span className="muted" style={{ font: "13px ui-monospace, Menlo, monospace" }}>{t.code}</span>{t.title}</span>}>
      <div className="stack-l">
        <div className="stack">
          <div className="row-gap">
            <Seal tone={ST_TONE[t.status]}>{ST[t.status]}</Seal><Seal tone={t.level === 3 ? "bad" : t.level === 2 ? "warn" : ""}>{LEVEL[t.level]}</Seal><Seal>Prioridade {PRIO[t.priority]}</Seal>
            <a className="seal" href={`#sala-${t.department_id}`} onClick={onClose}>{t.department}</a>
            {overdue(t) && <Seal tone="bad">Atrasada</Seal>}
          </div>
          <dl className="kv">
            {t.objective && <><dt>Objetivo</dt><dd>{t.objective}</dd></>}
            {t.description && <><dt>Descrição</dt><dd>{t.description}</dd></>}
            <dt>Prazo</dt><dd>{t.due_at ? fmtDate(t.due_at) : "Sem prazo"}</dd>
            <dt>Próxima ação</dt><dd>{t.next_action || "Não definida"}</dd>
          </dl>
          {!closed && !edit && <div><button className="btn sm" onClick={startEdit}><Icon name="edit" /> Editar</button></div>}
          {edit && (
            <div className="of-act">
              {!scopeOpen && <span className="notice"><Icon name="lock" />Título, objetivo, descrição, nível e departamento ficam travados depois da autorização.</span>}
              <label className="field"><span>Título</span><input id="office-edit-title" className="input" disabled={!scopeOpen} maxLength={200} {...ed("title")} /></label>
              <label className="field"><span>Objetivo</span><input id="office-edit-objective" className="input" disabled={!scopeOpen} {...ed("objective")} /></label>
              <label className="field"><span>Descrição</span><textarea id="office-edit-description" className="textarea" style={{ minHeight: 64 }} disabled={!scopeOpen} {...ed("description")} /></label>
              <div className="form-grid">
                <label className="field"><span>Departamento</span><select id="office-edit-dept" className="select" disabled={!scopeOpen} {...ed("department_id")}>{(depts || [{ id: t.department_id, name: t.department }]).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
                <label className="field"><span>Nível de autonomia</span><select id="office-edit-level" className="select" disabled={!scopeOpen} {...ed("level")}><option value="1">1 · baixo risco</option><option value="2">2 · aprovação</option><option value="3">3 · crítico</option></select></label>
                <label className="field"><span>Prioridade</span><select id="office-edit-priority" className="select" {...ed("priority")}>{Object.entries(PRIO).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
                <label className="field"><span>Prazo</span><input id="office-edit-due" className="input" type="date" {...ed("due")} /></label>
              </div>
              <label className="field"><span>Próxima ação</span><input id="office-edit-next" className="input" {...ed("next_action")} /></label>
              <div className="row-gap"><button className="btn primary" disabled={busy || !edit.title?.trim()} onClick={saveEdit}>Salvar</button><button className="btn ghost" onClick={() => setEdit(null)}>Desistir</button></div>
            </div>
          )}
        </div>

        {!closed && (
          <section>
            <div className="of-sec"><h2>Mover</h2></div>
            <div className="row-gap">{d.allowed.map((s) => <button key={s} className={`btn sm${to === s ? " primary" : ""}${s === "cancelada" ? " danger" : ""}`} onClick={() => setTo(to === s ? null : s)}>{actionLabel(t, s)}</button>)}</div>
            {to && (
              <div className="of-act" style={{ marginTop: 10 }}>
                <b>{ST[t.status]} → {ST[to]}</b>
                {to === "concluida" && t.evidence_count === 0 && <span className="notice warn"><Icon name="warning" />Anexe um link ou registro como evidência antes de concluir.</span>}
                {to === "em_execucao" && t.open_deps > 0 && <span className="notice warn"><Icon name="warning" />{t.open_deps} dependência(s) ainda não concluída(s).</span>}
                <label className="field"><span>{needNote ? "Motivo (obrigatório)" : "Observação (opcional)"}</span><textarea id="office-move-note" className="textarea" style={{ minHeight: 64 }} value={note} onChange={(e) => setNote(e.target.value)} /></label>
                {needCode && <label className="field"><span>Código novo do segundo fator</span><input id="office-move-code" className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /><span className="hint">Cada código vale uma vez. Se acabou de usar um, espere o próximo.</span></label>}
                {needConfirm && <label className="field"><span>Tarefa crítica: digite {t.code} para confirmar</span><input id="office-move-confirm" className="input" value={confirm} onChange={(e) => setConfirm(e.target.value.toUpperCase())} /></label>}
                <div className="row-gap"><button className="btn primary" disabled={busy || !ready} onClick={move}>Confirmar</button><button className="btn ghost" onClick={() => setTo(null)}>Desistir</button></div>
              </div>
            )}
          </section>
        )}

        <section>
          <div className="of-sec"><h2>Evidências</h2><span className="count">{d.evidence.length}</span></div>
          {d.evidence.length ? <div>{d.evidence.map((e) => (
            <div key={e.id} className="of-evi">
              <span><Seal>{e.kind}</Seal> {e.kind === "link" ? <a href={e.ref} target="_blank" rel="noreferrer noopener">{e.ref}</a> : e.ref}</span>
              <span className="muted" style={{ fontSize: 12.5 }}>{fmtDate(e.created_at, WHEN)}{e.note ? ` · ${e.note}` : ""}</span>
            </div>
          ))}</div> : <div className="of-none">Nenhuma evidência. Sem link ou registro, a tarefa não pode ser concluída.</div>}
          {!closed && (
            <div className="form-grid" style={{ marginTop: 10, alignItems: "end" }}>
              <label className="field"><span>Tipo</span><select id="office-ev-kind" className="select" value={ev.kind} onChange={(e) => setEv({ ...ev, kind: e.target.value })}><option value="link">Link</option><option value="registro">Registro (commit, deploy, documento)</option><option value="nota">Nota (não comprova sozinha)</option></select></label>
              <label className="field"><span>{ev.kind === "link" ? "Endereço" : ev.kind === "registro" ? "Identificador" : "Texto"}</span><input id="office-ev-ref" className="input" value={ev.ref} onChange={(e) => setEv({ ...ev, ref: e.target.value })} /></label>
              <button className="btn" disabled={busy || !ev.ref.trim()} onClick={() => run(async () => { await call(`office/tasks/${t.id}/evidence`, { body: ev }); setEv({ kind: ev.kind, ref: "", note: "" }); }, "Evidência anexada.")}><Icon name="plus" /> Anexar</button>
            </div>
          )}
        </section>

        <section>
          <div className="of-sec"><h2>Dependências</h2><span className="count">{d.deps.length}</span></div>
          {d.deps.length ? <div className="of-tasks">{d.deps.map((x) => (
            <div key={x.id} className="of-task" style={{ cursor: "default" }}>
              <span className="code">{x.code}</span><button className="btn ghost sm" style={{ justifyContent: "flex-start" }} onClick={() => openTask(x.id)}>{x.title}</button>
              <span className="meta"><Seal tone={ST_TONE[x.status]}>{ST[x.status]}</Seal>{scopeOpen && <button className="btn ghost icon sm" aria-label={`Remover dependência ${x.code}`} onClick={() => run(() => call(`office/tasks/${t.id}/deps/${x.id}`, { method: "DELETE" }))}><Icon name="x" /></button>}</span>
            </div>
          ))}</div> : <div className="of-none">Esta tarefa não depende de outra.</div>}
          {d.dependents.length > 0 && <p className="muted" style={{ fontSize: 13, marginTop: 8 }}>Aguardam esta tarefa: {d.dependents.map((x) => x.code).join(", ")}.</p>}
          {scopeOpen && (
            <div className="row-gap" style={{ marginTop: 10 }}>
              <input id="office-dep-code" className="input" style={{ maxWidth: 200 }} placeholder="LB-0001" aria-label="Código da tarefa de que esta depende" value={dep} onChange={(e) => setDep(e.target.value.toUpperCase())} />
              <button className="btn" disabled={busy || !dep.trim()} onClick={() => run(async () => { await call(`office/tasks/${t.id}/deps`, { body: { depends_on: dep.trim() } }); setDep(""); })}>Adicionar dependência</button>
            </div>
          )}
        </section>

        <section><div className="of-sec"><h2>Histórico</h2><span className="count">{d.history.length}</span></div><Timeline rows={d.history} empty="Sem histórico." /></section>
      </div>
    </Dialog>
  );
}

function NewTask({ depts, preset, onClose, onCreated }: { depts: Dept[]; preset: string; onClose: () => void; onCreated: (id: string) => void }) {
  const [f, setF] = useState({ department_id: preset, title: "", objective: "", description: "", priority: "media", level: "1", due: "", next_action: "" });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setBusy(true);
    try {
      const { task } = await call<{ task: Task }>("office/tasks", { body: { ...f, level: Number(f.level), due_at: f.due ? new Date(`${f.due}T23:59:59`).toISOString() : null } });
      toast(`${task.code} criada no backlog.`);
      onCreated(task.id);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <Dialog title="Nova tarefa" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy || !f.title.trim() || !f.department_id} onClick={save}>Criar no backlog</button></>}>
      <div className="stack">
        <label className="field"><span>Departamento</span><select id="office-new-dept" className="select" value={f.department_id} onChange={set("department_id")}><option value="">Escolha a sala</option>{depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <label className="field"><span>Título</span><input id="office-new-title" className="input" value={f.title} onChange={set("title")} maxLength={200} /></label>
        <label className="field"><span>Objetivo</span><input id="office-new-objective" className="input" value={f.objective} onChange={set("objective")} placeholder="O resultado esperado" /></label>
        <label className="field"><span>Descrição</span><textarea id="office-new-description" className="textarea" style={{ minHeight: 80 }} value={f.description} onChange={set("description")} /></label>
        <div className="form-grid">
          <label className="field"><span>Nível de autonomia</span><select id="office-new-level" className="select" value={f.level} onChange={set("level")}><option value="1">1 · baixo risco, sem aprovação</option><option value="2">2 · exige sua aprovação</option><option value="3">3 · crítico</option></select></label>
          <label className="field"><span>Prioridade</span><select id="office-new-priority" className="select" value={f.priority} onChange={set("priority")}>{Object.entries(PRIO).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="field"><span>Prazo</span><input id="office-new-due" className="input" type="date" value={f.due} onChange={set("due")} /></label>
        </div>
        <label className="field"><span>Próxima ação</span><input id="office-new-next" className="input" value={f.next_action} onChange={set("next_action")} /></label>
      </div>
    </Dialog>
  );
}
