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
};
const VIEWS = [
  { id: "recepcao", label: "Recepção", long: "Recepção", icon: "home" },
  { id: "diretoria", label: "Diretoria", long: "Sala da Diretoria", icon: "star" },
  { id: "inteligencia", label: "Inteligência", long: "Inteligência", icon: "sparkles" },
  { id: "reunioes", label: "Reuniões", long: "Sala de Reuniões", icon: "clock" },
  { id: "salas", label: "Salas", long: "Departamentos", icon: "grid" },
  { id: "operacoes", label: "Operações", long: "Centro de Operações", icon: "list" },
  { id: "arquivo", label: "Arquivo", long: "Arquivo Corporativo", icon: "folder" },
];
// No celular a barra inferior tem cinco lugares: a Inteligência abre pela pergunta no topo da Recepção e o Arquivo fica no fim dela e da Sala de Reuniões.
const TABS = VIEWS.filter((x) => x.id !== "arquivo" && x.id !== "inteligencia");
const LATER = [["Centro Financeiro", "2ª onda"], ["Roadmap", "2ª onda"], ["Centro de Segurança", "2ª onda"]];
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
    call<T>(path).then((d) => live && setData(d), fail);
    return () => { live = false; };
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

function fmtVal(v: number | null, text: string | null, unit: string | null) {
  if (v === null || v === undefined) {
    if (!text) return "—";
    if (/^\d{4}-\d\d-\d\dT/.test(text)) return fmtDate(text, WHEN);
    return /^[0-9a-f]{40}$/.test(text) ? text.slice(0, 7) : text;
  }
  if (unit === "bytes" && v === 0) return "0 MB";
  if (unit === "bytes") return v >= 1024 ** 3 ? `${(v / 1024 ** 3).toFixed(2)} GB` : `${(v / 1024 ** 2).toFixed(1)} MB`;
  if (unit === "USD") return `US$ ${v.toFixed(2)}`;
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
            <a key={x.id} href={`#${x.id}`} aria-current={view === x.id ? "page" : undefined}>
              <Icon name={x.icon} /><span className="txt">{x.long}</span>
              {x.id === "diretoria" && ov && ov.desk.approvals.length + ov.desk.validations.length > 0 && <span className="count alert">{ov.desk.approvals.length + ov.desk.validations.length}</span>}
            </a>
          ))}
          <div className="nav-group later-h">Próximas fases</div>
          {LATER.map(([label, phase]) => <div key={label} className="later"><span>{label}</span><Seal>{phase}</Seal></div>)}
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
          {!ov ? <div className="skeleton" style={{ height: 120 }} /> : view === "recepcao" ? <Reception ov={ov} {...ctx} /> : view === "diretoria" ? <Board ov={ov} {...ctx} />
            : view === "salas" ? (hash.startsWith("sala-") ? <Room id={hash.slice(5)} {...ctx} /> : <Rooms ov={ov} />) : view === "operacoes" ? <Operations ov={ov} {...ctx} />
            : view === "inteligencia" ? <Intelligence ov={ov} {...ctx} />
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
      <a className="btn m-only" href="#arquivo"><Icon name="folder" /> Abrir o Arquivo Corporativo</a>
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
