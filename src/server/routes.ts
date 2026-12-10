import { randomUUID } from "node:crypto";
import { sql, ensureMigrated } from "./db";
import { appBaseUrl } from "../lib/app-url";
import { normalizeWhatsapp } from "../lib/phone";
import { sendInviteEmail } from "./invite-email";
import { sendInviteReminders } from "./invite-reminders";
import { sendProAviso } from "./pro-aviso";
import { clientIp } from "../lib/client-ip";
import { isPushEndpoint } from "../lib/push-endpoint";
import { ApiError, json, readJson, v } from "./http";
import { assertSafeUrl } from "./fetcher";
import { newToken, sha, isAdmin, ownerEmails, requireAdmin, emailEnabled, sendEmail, signupNeedsVerification } from "./access";
import { hashPassword, verifyPassword, createSession, sessionCookie, clearCookie, userFromToken, userFromApiToken, createApiToken, destroySession, rateLimit, encrypt, parseScopes, TOKEN_SCOPES, SESSION_COOKIE, type User, type TokenScope } from "./auth";
import { applyAnalysis, createWithAnalysis, readAnalysis, addImage, listImages, updateImage, readImage, removeImage, parseAnalysis, parseSubmitted, parseImageMeta, LIMITS as ANALYSIS_LIMITS } from "./analysis";
import { capture, lookup, undoCapture } from "./capture";
import { createEntries, getOwned, patchItem, writeSearchDoc, LIST_COLS, type Entry } from "./items";
import { enqueue, processQueue, scheduleChecks } from "./pipeline";
import { detectAndParse, parseFreeText, type Parsed } from "./importers";
import { receiveShare, SHARE_CHANNELS, type ShareChannel } from "./share";
import { listItems, search, type Filters } from "./search";
import { ask } from "./assistant";
import { getSettings, saveSettings } from "./settings";
import { providers as aiProviders, listModels, chat, PROVIDER_DEFAULTS, type Provider } from "./ai";
import { extractPdf } from "./extract";
import { searchRepos } from "./github";
import { pushEnabled, notifyUser } from "./push";
import { buildExport, restoreBackup } from "./backup";
import { listTrash, purgeTrash } from "./trash";
import { PLANS, UPGRADE_MSG, assertFeature, catalog, assertStorage, entitlementsOf, richLeft, richUsed, startTrial, usageOf, type Plan } from "./plans";
import { registerOffice } from "./office";
import { registerConnect, hasScope, needsPaidApi, errorBody } from "./connect";
import { isEnabled, REST_V1_ID } from "./connect/registry";
import { isCreatorEmail } from "./office-access";
import { officeCron } from "./office-engine";
import { fold, normalizeUrl } from "@/lib/text";
import { PURPOSES, PERSONAL_STATUS, PROJECT_STATUS, CONTENT_TYPES, PRICING, OPEN_SOURCE } from "@/lib/taxonomy";

export type Ctx = { req: Request; url: URL; params: Record<string, string>; user: User; defer: (fn: () => Promise<unknown>) => void };
type Handler = (ctx: Ctx) => Promise<Response>;
type Route = { method: string; parts: string[]; handler: Handler; public?: boolean; token?: boolean; scope?: TokenScope | "any" };

const routes: Route[] = [];
const on = (method: string, path: string, handler: Handler, opts: { public?: boolean; token?: boolean; scope?: TokenScope | "any" } = {}) => routes.push({ method, parts: path.split("/"), handler, ...opts });

const qs = (u: URL, k: string) => u.searchParams.get(k);
const qa = (u: URL, k: string) => (u.searchParams.get(k) || "").split(",").map((s) => s.trim()).filter(Boolean);

function filtersFrom(u: URL): Filters {
  return {
    categories: qa(u, "cat"), types: qa(u, "type"), pricing: qa(u, "pricing"), platforms: qa(u, "platform"), install: qa(u, "install"),
    personal: qa(u, "personal"), linkStatus: qa(u, "link"), completeness: qa(u, "complete"), favorite: qs(u, "fav") === "1",
    from: qs(u, "from"), to: qs(u, "to"), projectId: qs(u, "project"), collectionId: qs(u, "collection"),
  };
}

async function ingest(ctx: Ctx, entries: Entry[], source: string, batchId?: string | null) {
  const res = await createEntries(ctx.user.id, entries, { source, batchId });
  const s = await getSettings(ctx.user.id);
  const toAnalyze = res.created.filter((c) => c.complete).map((c) => c.id);
  if (s.processing.autoAnalyze) await enqueue(ctx.user.id, toAnalyze, "analyze");
  else for (const id of toAnalyze) await writeSearchDoc(id);
  for (const c of res.created.filter((c) => !c.complete)) await writeSearchDoc(c.id);
  ctx.defer(() => processQueue({ userId: ctx.user.id, budgetMs: 25000, maxJobs: 12 }));
  return res;
}

// ---------------- Autenticação ----------------

on("GET", "health", async () => {
  await sql`select 1`;
  return json({ ok: true, time: new Date().toISOString() });
}, { public: true });

on("GET", "auth/status", async (ctx) => {
  const [{ n }] = await sql`select count(*)::int as n from users`;
  return json({ hasUsers: n > 0, allowSignup: n === 0 || process.env.ALLOW_SIGNUP === "true", emailReset: emailEnabled(), emailVerification: signupNeedsVerification(), user: ctx.user || null });
}, { public: true });

on("POST", "auth/register", async (ctx) => {
  await rateLimit("register:" + ip(ctx.req), 5, 3600);
  const b = await readJson(ctx.req);
  if (v.str(b.website, 200)) return json({ pending_verification: true, email_sent: true }, 201); // isca: campo oculto preenchido por robô
  const [{ n }] = await sql`select count(*)::int as n from users`;
  const inviteTok = v.str(b.invite, 200);
  const closed = n > 0 && process.env.ALLOW_SIGNUP !== "true";
  if (closed && !inviteTok) throw new ApiError(403, "Cadastro fechado. Peça um convite ao administrador.");
  const email = v.req(b.email, 200, "E-mail").toLowerCase();
  // Com OWNER_EMAIL definido, somente esse e-mail cria a conta principal (protege a instância recém-publicada)
  const owners = (process.env.OWNER_EMAIL || "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
  if (n === 0 && owners.length && !owners.includes(email)) throw new ApiError(403, "Este endereço não está autorizado a criar a conta principal.");
  // Endereço de administrador/criador do Office: depois da conta principal só entra com convite emitido para este e-mail.
  // Cadastro aberto ou convite sem e-mail permitiriam registrar o endereço de outra pessoa antes dela.
  const reserved = n > 0 && owners.includes(email);
  if (reserved) {
    // Validado já aqui (sem consumir) para valer também no ramo de conta existente; o convite é consumido mais abaixo.
    const [rinv] = inviteTok ? await sql`select email from invites where token_hash = ${sha(inviteTok)} and used_at is null and revoked_at is null and expires_at > now()` : [];
    if (!rinv || rinv.email?.toLowerCase() !== email) throw new ApiError(403, "Este endereço é reservado ao administrador. Peça um convite emitido para ele.");
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ApiError(400, "E-mail inválido.");
  const pw = v.req(b.password, 200, "Senha");
  if (pw.length < 10) throw new ApiError(400, "Use uma senha com pelo menos 10 caracteres.");
  const needVerify = n > 0 && !closed && signupNeedsVerification();
  const [exists] = await sql`select id, email_verified_at from users where email = ${email}`;
  if (exists) {
    // conta ainda não confirmada: novo link, com a senha deste cadastro. A conta não é alterada: quem confirma o link recebido na
    // caixa de e-mail é o dono do endereço, e a senha que vale é a do link confirmado (cadastro prévio de invasor não sequestra).
    if (needVerify && !exists.email_verified_at) return json({ pending_verification: true, email_sent: await sendVerification(ctx, exists.id, email, await hashPassword(pw)) }, 201);
    throw new ApiError(409, "Já existe uma conta com este e-mail.");
  }
  let inviteId: string | null = null;
  if (closed || reserved) {
    const [inv] = await sql`select email from invites where token_hash = ${sha(inviteTok!)} and used_at is null and revoked_at is null and expires_at > now()`;
    if (!inv) throw new ApiError(403, "Convite inválido, expirado ou já usado.");
    if (inv.email && inv.email.toLowerCase() !== email) throw new ApiError(403, "Este convite foi emitido para outro e-mail.");
    if (reserved && inv.email?.toLowerCase() !== email) throw new ApiError(403, "O convite para este endereço precisa ser emitido para ele.");
    // uso único, mesmo com cadastros simultâneos
    const [claimed] = await sql`update invites set used_at = now() where token_hash = ${sha(inviteTok!)} and used_at is null and revoked_at is null and expires_at > now() returning id`;
    if (!claimed) throw new ApiError(403, "Convite inválido, expirado ou já usado.");
    inviteId = claimed.id;
    // Convite da lista de espera: os demais links do mesmo ciclo (convite-base e lembretes, ver invite-reminders.ts) perdem o sentido
    // com a conta criada; revoga os não usados. Mesmo critério de ciclo da rota admin/invites/:id/revoke; convite avulso fica fora.
    await sql`
      with t as (select id, email, expires_at, created_by from invites where id = ${inviteId}),
      b as (select x.id, x.email, x.expires_at, x.created_by, x.created_at from t
            join waitlist w on w.email = t.email join invites x on x.id = w.invite_id
            where x.id = t.id or (date_trunc('milliseconds', x.expires_at) = date_trunc('milliseconds', t.expires_at) and x.created_by is not distinct from t.created_by))
      update invites i set revoked_at = now()
      where i.used_at is null and i.revoked_at is null
        and exists (select 1 from b where i.id = b.id
          or (i.email = b.email and date_trunc('milliseconds', i.expires_at) = date_trunc('milliseconds', b.expires_at) and i.created_by is not distinct from b.created_by and i.created_at >= b.created_at))`;
  }
  const pwHash = await hashPassword(pw);
  // com verificação, a conta nasce com uma senha-isca; a do cadastro fica no link e só passa a valer quando ele é confirmado
  const [u] = await sql`insert into users (email, name, password_hash, email_verified_at) values (${email}, ${v.str(b.name, 100)}, ${needVerify ? await hashPassword(newToken()) : pwHash}, ${needVerify ? null : new Date()}) returning id, email, name`;
  if (inviteId) await sql`update invites set used_by = ${u.id} where id = ${inviteId}`;
  await saveSettings(u.id, {});
  if (!needVerify) await startTrial(u.id); // teste do Pro (TRIAL_DAYS); com verificação, vale só quando o e-mail é confirmado
  if (needVerify) return json({ pending_verification: true, email_sent: await sendVerification(ctx, u.id, email, pwHash) }, 201);
  const token = await createSession(u.id, ctx.req.headers.get("user-agent"));
  return json({ user: u }, 201, { "set-cookie": sessionCookie(token, isSecure(ctx)) });
}, { public: true });

// Confirmação de e-mail (cadastro aberto): o link prova a posse do endereço e já abre a sessão.
async function sendVerification(ctx: Ctx, userId: string, email: string, pendingHash: string | null = null): Promise<boolean> {
  if (!emailEnabled()) return false;
  const token = newToken();
  await sql`insert into email_verifications (user_id, token_hash, pending_hash, expires_at) values (${userId}, ${sha(token)}, ${pendingHash}, now() + interval '24 hours')`;
  const link = `${appBaseUrl(process.env, ctx.url.origin)}/login?verificar=${token}`;
  try {
    await sendEmail(email, "Confirme seu e-mail no LinkBase", `<p>Confirme seu endereço para ativar sua conta no LinkBase. O link vale por 24 horas e só funciona uma vez.</p><p><a href="${link}">${link}</a></p><p>Se você não criou esta conta, ignore este e-mail.</p>`);
    return true;
  } catch {
    return false;
  }
}
on("POST", "auth/verify", async (ctx) => {
  await rateLimit("verify:" + ip(ctx.req), 20, 3600);
  const b = await readJson(ctx.req);
  const t = v.req(b.token, 200, "Link");
  const [row] = await sql`select pending_hash from email_verifications where token_hash = ${sha(t)} and used_at is null and expires_at > now()`;
  if (!row) throw new ApiError(400, "Link inválido, expirado ou já usado. Peça um novo na tela de entrada.");
  if (row.pending_hash) {
    // O link prova a posse do e-mail; a senha do cadastro prova que este link é do cadastro de quem clicou. Um link criado por outra
    // pessoa para o seu endereço (cadastro com a senha dela) não confirma sem essa senha. A tentativa errada não consome o link.
    const pw = typeof b.password === "string" ? b.password : "";
    if (!pw) throw new ApiError(400, "Digite a senha que você escolheu no cadastro para confirmar.", { codigo: "SENHA_NECESSARIA" });
    await rateLimit("verify-pw:" + sha(t).slice(0, 32), 5, 3600);
    if (!(await verifyPassword(pw, row.pending_hash))) throw new ApiError(400, "Esta senha não é a do cadastro deste link. Se você não a lembra, volte e use “Esqueci minha senha”.", { codigo: "SENHA_NAO_CONFERE" });
  }
  const [r] = await sql`update email_verifications set used_at = now() where token_hash = ${sha(t)} and used_at is null and expires_at > now() returning user_id, pending_hash`;
  if (!r) throw new ApiError(400, "Link inválido, expirado ou já usado. Peça um novo na tela de entrada.");
  // a senha do cadastro só entra enquanto a conta ainda não foi confirmada; link antigo nunca troca a senha de conta confirmada
  const [prev] = await sql`select email_verified_at from users where id = ${r.user_id}`;
  const [u] = await sql`update users set password_hash = case when email_verified_at is null and ${r.pending_hash}::text is not null then ${r.pending_hash}::text else password_hash end,
                        email_verified_at = coalesce(email_verified_at, now()) where id = ${r.user_id} returning id, email, name`;
  await sql`update email_verifications set used_at = now() where user_id = ${u.id} and used_at is null`;
  if (prev && !prev.email_verified_at) await startTrial(u.id);
  const token = await createSession(u.id, ctx.req.headers.get("user-agent"));
  return json({ user: u }, 200, { "set-cookie": sessionCookie(token, isSecure(ctx)) });
}, { public: true });
// Resposta sempre igual: não revela se o e-mail tem conta.
on("POST", "auth/resend-verification", async (ctx) => {
  await rateLimit("resend-verify:" + ip(ctx.req), 5, 3600);
  const email = v.req((await readJson(ctx.req)).email, 200, "E-mail").toLowerCase();
  await rateLimit("resend-verify-email:" + email, 3, 3600);
  const [u] = await sql`select id from users where email = ${email} and email_verified_at is null`;
  if (u) {
    // o novo link mantém a senha do cadastro mais recente, para quem perdeu o e-mail original não ficar com uma senha-isca
    const [last] = await sql`select pending_hash from email_verifications where user_id = ${u.id} order by created_at desc limit 1`;
    await sendVerification(ctx, u.id, email, last?.pending_hash ?? null);
  }
  return json({ ok: true });
}, { public: true });

// Validação do convite para pré-preencher o cadastro (não revela nada além do e-mail reservado).
on("POST", "auth/invite", async (ctx) => {
  await rateLimit("invite-check:" + ip(ctx.req), 30, 3600);
  const t = v.str((await readJson(ctx.req)).invite, 200) || "";
  const [inv] = t ? await sql`select email from invites where token_hash = ${sha(t.slice(0, 200))} and used_at is null and revoked_at is null and expires_at > now()` : [];
  return json({ valid: !!inv, email: inv?.email || null });
}, { public: true });

// Esqueci a senha: só envia e-mail se o provedor estiver configurado; a resposta é sempre a mesma.
on("POST", "auth/forgot", async (ctx) => {
  await rateLimit("forgot:" + ip(ctx.req), 5, 3600);
  const b = await readJson(ctx.req);
  const email = v.req(b.email, 200, "E-mail").toLowerCase();
  await rateLimit("forgot-email:" + email, 3, 3600);
  if (!emailEnabled()) return json({ ok: true, emailEnabled: false });
  const [u] = await sql`select id from users where email = ${email}`;
  if (u) {
    const token = newToken();
    await sql`insert into password_resets (user_id, token_hash, expires_at) values (${u.id}, ${sha(token)}, now() + interval '1 hour')`;
    const link = `${appBaseUrl(process.env, ctx.url.origin)}/login?redefinir=${token}`;
    try {
      await sendEmail(email, "Redefinir sua senha do LinkBase", `<p>Use o link abaixo para criar uma nova senha. Ele vale por 1 hora e só funciona uma vez.</p><p><a href="${link}">${link}</a></p><p>Se você não pediu, ignore este e-mail.</p>`);
    } catch { /* resposta idêntica para não revelar contas */ }
  }
  return json({ ok: true, emailEnabled: true });
}, { public: true });

on("POST", "auth/reset", async (ctx) => {
  await rateLimit("reset:" + ip(ctx.req), 10, 3600);
  const b = await readJson(ctx.req);
  const pw = v.req(b.password, 200, "Senha");
  if (pw.length < 10) throw new ApiError(400, "Use uma senha com pelo menos 10 caracteres.");
  const [r] = await sql`update password_resets set used_at = now() where token_hash = ${sha(v.req(b.token, 200, "Link"))} and used_at is null and expires_at > now() returning user_id, created_by`;
  if (!r) throw new ApiError(400, "Link inválido, expirado ou já usado. Peça um novo.");
  await sql`update users set password_hash = ${await hashPassword(pw)}, email_verified_at = case when ${!r.created_by} then coalesce(email_verified_at, now()) else email_verified_at end where id = ${r.user_id}`;
  await sql`delete from sessions where user_id = ${r.user_id}`;
  const token = await createSession(r.user_id, ctx.req.headers.get("user-agent"));
  return json({ ok: true }, 200, { "set-cookie": sessionCookie(token, isSecure(ctx)) });
}, { public: true });

// ---------------- Administração (convites e usuários) ----------------

// Aviso único "o Pro abriu" a quem pediu "Avise-me". Sem { confirmar: true } só conta quem receberia; com confirmação envia até 20 por chamada.
on("POST", "admin/pro-aviso", async (ctx) => {
  await requireAdmin(ctx.user);
  const b = await readJson(ctx.req).catch(() => ({}) as Record<string, unknown>);
  return json(await sendProAviso(ctx.url.origin, b.confirmar === true));
});

// Uso dos planos, só números agregados (nada de conteúdo): onde o Grátis aperta, quem pediu o Pro e como vai o teste. Exclui a conta do administrador.
on("GET", "admin/plan-stats", async (ctx) => {
  await requireAdmin(ctx.user);
  const own = ownerEmails();
  const [first] = own.length ? [] : await sql`select id from users order by created_at asc limit 1`;
  const per = new Date().toISOString().slice(0, 7);
  const rows = await sql`select u.id, u.plan, u.plan_source, u.plan_expires_at,
      (select count(*)::int from items i where i.user_id = u.id and i.deleted_at is null) as items,
      (select coalesce(sum(size), 0)::bigint from files f where f.user_id = u.id) as bytes,
      (select coalesce(max(n), 0)::int from usage_counters c where c.user_id = u.id and c.key = 'rich_capture' and c.period = ${per}) as rich
    from users u where lower(u.email) <> all(${own}::text[])`;
  const now = Date.now();
  const users = rows.filter((r) => r.id !== first?.id);
  const free = users.filter((r) => r.plan === "gratis" || (r.plan === "pro" && r.plan_expires_at && new Date(r.plan_expires_at).getTime() < now));
  const cap = catalog().gratis;
  const q = (a: number[], p: number) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))] : null);
  const items = free.map((r) => r.items as number);
  const maxItems = cap.max_items ?? 0, maxBytes = cap.storage_bytes ?? 0;
  const interest = await sql`select p.origem, count(*)::int as n from pro_interest p join users u on u.id = p.user_id where lower(u.email) <> all(${own}::text[]) group by p.origem order by n desc`;
  return json({
    contas: users.length,
    gratis: {
      n: free.length, itens_p50: q(items, 0.5), itens_p90: q(items, 0.9), itens_max: items.length ? Math.max(...items) : null,
      teto_itens: cap.max_items, pct80: free.filter((r) => maxItems && r.items >= maxItems * 0.8).length, pct100: free.filter((r) => maxItems && r.items >= maxItems).length,
      teto_bytes: cap.storage_bytes, bytes80: free.filter((r) => maxBytes && Number(r.bytes) >= maxBytes * 0.8).length, bytes_p90: q(free.map((r) => Number(r.bytes)), 0.9),
      captura_cota: cap.rich_capture_quota, captura_na_cota: free.filter((r) => cap.rich_capture_quota > 0 && r.rich >= cap.rich_capture_quota).length, captura_usaram: free.filter((r) => r.rich > 0).length,
    },
    teste: {
      ativos: users.filter((r) => r.plan_source === "trial" && r.plan === "pro" && r.plan_expires_at && new Date(r.plan_expires_at).getTime() >= now).length,
      encerrados: users.filter((r) => r.plan_source === "trial" && (r.plan !== "pro" || (r.plan_expires_at && new Date(r.plan_expires_at).getTime() < now))).length,
    },
    interesse: { total: interest.reduce((a, r) => a + (r.n as number), 0), por_origem: interest },
  });
});

on("GET", "admin/overview", async (ctx) => {
  await requireAdmin(ctx.user);
  const [invites, users] = await Promise.all([
    sql`select i.id, i.email, i.created_at, i.expires_at, i.used_at, i.revoked_at, u.email as used_by_email from invites i left join users u on u.id = i.used_by order by i.created_at desc limit 100`,
    sql`select u.id, u.email, u.name, u.created_at, u.plan, u.plan_expires_at, u.plan_source, u.email_verified_at, (select count(*)::int from items i where i.user_id = u.id and i.deleted_at is null) as items from users u order by u.created_at`,
  ]);
  const waitlist = await sql`select w.id, w.email, case when w.whatsapp_consent_at is not null then w.whatsapp end as whatsapp, w.source, w.utm, w.created_at, w.invited_at, exists (select 1 from users u where u.email = w.email) as joined from waitlist w order by w.created_at desc limit 300`;
  return json({ invites, users, waitlist, emailReset: emailEnabled(), office: isCreatorEmail(ctx.user.email) });
});
on("PATCH", "admin/users/:id/plan", async (ctx) => {
  await requireAdmin(ctx.user);
  const b = await readJson(ctx.req);
  const plan = b.plan as Plan;
  if (!PLANS.includes(plan)) throw new ApiError(400, `plan: ${PLANS.join(", ")}.`);
  let exp: Date | null = null;
  if (b.expires_at) {
    exp = new Date(String(b.expires_at));
    if (Number.isNaN(exp.getTime())) throw new ApiError(400, "expires_at inválido.");
  }
  if (plan === "fundador") {
    const [{ n }] = await sql`select count(*)::int as n from users where plan = 'fundador' and id <> ${v.uuid(ctx.params.id)}`;
    if (n >= 100) throw new ApiError(409, "As 100 vagas Fundador já foram preenchidas.");
  }
  const [u] = await sql`update users set plan = ${plan}, plan_expires_at = ${plan === "pro" ? exp : null}, plan_source = ${plan === "fundador" ? "fundador" : "manual"},
                        plan_changed_at = now() where id = ${v.uuid(ctx.params.id)} returning id, email, plan, plan_expires_at, plan_source`;
  if (!u) throw new ApiError(404, "Usuário não encontrado.");
  return json({ user: u });
});
on("POST", "admin/invites", async (ctx) => {
  await requireAdmin(ctx.user);
  await rateLimit("invite-create:" + ctx.user.id, 30, 3600);
  const b = await readJson(ctx.req);
  const email = v.str(b.email, 200)?.toLowerCase() || null;
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ApiError(400, "E-mail inválido.");
  const days = Math.min(30, Math.max(1, Math.floor(Number(b.days)) || 7));
  const token = newToken();
  const [row] = await sql`insert into invites (token_hash, email, created_by, expires_at) values (${sha(token)}, ${email}, ${ctx.user.id}, now() + ${days + " days"}::interval) returning id, email, expires_at`;
  const emailSent = email ? await sendInviteEmail(email, token, days, false, ctx.url.origin) : false;
  return json({ invite: row, token, emailSent }, 201);
});
// Lista de espera (páginas públicas). Resposta idêntica para e-mail novo ou repetido, para não revelar quem já pediu.
on("POST", "waitlist", async (ctx) => {
  await rateLimit("waitlist:" + ip(ctx.req), 8, 3600);
  const b = await readJson(ctx.req);
  if (v.str(b.website, 200)) return json({ ok: true }, 201); // isca: campo oculto preenchido por robô
  const email = v.req(b.email, 200, "E-mail").toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ApiError(400, "Confira o e-mail: parece incompleto.");
  const utm: Record<string, string> = {};
  for (const [k, val] of Object.entries((b.utm as Record<string, unknown>) || {})) if (/^utm_[a-z]+$/.test(k) && typeof val === "string" && Object.keys(utm).length < 6) utm[k] = val.slice(0, 120);
  // WhatsApp é opcional e só vale com consentimento explícito. Pedido repetido não altera o número já guardado (ninguém troca o contato de outra pessoa).
  const rawWa = v.str(b.whatsapp, 40);
  const whatsapp = rawWa ? normalizeWhatsapp(rawWa) : null;
  if (rawWa && !whatsapp) throw new ApiError(400, "Confira o WhatsApp: use DDD e número com 9 dígitos, por exemplo (41) 99999-9999.");
  if (whatsapp && b.whatsapp_consent !== true) throw new ApiError(400, "Marque a autorização para receber o convite por WhatsApp ou apague o número.");
  await sql`insert into waitlist (email, source, utm, whatsapp, whatsapp_consent_at) values (${email}, ${v.str(b.source, 60) || null}, ${sql.json(utm as never)}, ${whatsapp}, ${whatsapp ? new Date() : null}) on conflict (email) do nothing`;
  return json({ ok: true }, 201);
}, { public: true });
on("POST", "admin/waitlist/:id/invite", async (ctx) => {
  await requireAdmin(ctx.user);
  await rateLimit("invite-create:" + ctx.user.id, 30, 3600);
  const [w] = await sql`select id, email from waitlist where id = ${v.uuid(ctx.params.id)}`;
  if (!w) throw new ApiError(404, "Pedido não encontrado.");
  const token = newToken();
  const [inv] = await sql`insert into invites (token_hash, email, created_by, expires_at) values (${sha(token)}, ${w.email}, ${ctx.user.id}, now() + interval '7 days') returning id`;
  await sql`update waitlist set invited_at = now(), invite_id = ${inv.id}, reminder_count = 0, reminded_at = null where id = ${w.id}`;
  const emailSent = await sendInviteEmail(w.email, token, 7, true, ctx.url.origin);
  return json({ token, email: w.email, emailSent }, 201);
});
on("DELETE", "admin/waitlist/:id", async (ctx) => {
  await requireAdmin(ctx.user);
  await sql`delete from waitlist where id = ${v.uuid(ctx.params.id)}`;
  return json({ ok: true });
});
on("POST", "admin/invites/:id/revoke", async (ctx) => {
  await requireAdmin(ctx.user);
  // Convite da lista de espera: os lembretes criam convites novos para o mesmo e-mail, com o mesmo autor e a mesma expiração
  // (ver invite-reminders.ts). Revogar qualquer um deles revoga o ciclo inteiro ainda não usado; revogar o convite-base encerra os lembretes.
  // A expiração é comparada até o milissegundo: lembretes antigos gravaram a cópia sem os microssegundos.
  await sql`
    with t as (select id, email, expires_at, created_by from invites where id = ${v.uuid(ctx.params.id)} and used_at is null and revoked_at is null),
    b as (select x.id, x.email, x.expires_at, x.created_by, x.created_at from t
          join waitlist w on w.email = t.email join invites x on x.id = w.invite_id
          where x.id = t.id or (date_trunc('milliseconds', x.expires_at) = date_trunc('milliseconds', t.expires_at) and x.created_by is not distinct from t.created_by))
    update invites i set revoked_at = now()
    where i.used_at is null and i.revoked_at is null
      and (i.id in (select id from t)
        or exists (select 1 from b where i.id = b.id
          or (i.email = b.email and date_trunc('milliseconds', i.expires_at) = date_trunc('milliseconds', b.expires_at) and i.created_by is not distinct from b.created_by and i.created_at >= b.created_at)))`;
  return json({ ok: true });
});
on("POST", "admin/users/:id/reset", async (ctx) => {
  await requireAdmin(ctx.user);
  const id = v.uuid(ctx.params.id);
  const [u] = await sql`select id from users where id = ${id}`;
  if (!u) throw new ApiError(404, "Usuário não encontrado.");
  await rateLimit("reset-create:" + ctx.user.id, 30, 3600);
  const token = newToken();
  await sql`insert into password_resets (user_id, token_hash, created_by, expires_at) values (${id}, ${sha(token)}, ${ctx.user.id}, now() + interval '24 hours')`;
  return json({ token, expires_in_hours: 24 }, 201);
});

on("POST", "auth/login", async (ctx) => {
  const b = await readJson(ctx.req);
  const email = v.req(b.email, 200, "E-mail").toLowerCase();
  await rateLimit("login:" + ip(ctx.req), 10, 600);
  await rateLimit("login-email:" + email, 8, 600);
  const [u] = await sql`select id, email, name, password_hash, email_verified_at from users where email = ${email}`;
  const pw = u ? v.req(b.password, 200, "Senha") : "";
  let ok = !!u && (await verifyPassword(pw, u.password_hash));
  if (u && !ok && !u.email_verified_at) {
    // conta ainda não confirmada: a senha do cadastro está no link pendente (a conta guarda uma senha-isca)
    for (const p of await sql`select pending_hash from email_verifications where user_id = ${u.id} and pending_hash is not null and used_at is null and expires_at > now() order by created_at desc limit 3`) {
      if (await verifyPassword(pw, p.pending_hash)) { ok = true; break; }
    }
  }
  if (!u || !ok) throw new ApiError(401, "E-mail ou senha incorretos.");
  if (!u.email_verified_at) throw new ApiError(403, "Confirme seu e-mail para entrar. Reenvie o link abaixo se precisar.", { codigo: "EMAIL_NAO_VERIFICADO" });
  const token = await createSession(u.id, ctx.req.headers.get("user-agent"));
  return json({ user: { id: u.id, email: u.email, name: u.name } }, 200, { "set-cookie": sessionCookie(token, isSecure(ctx)) });
}, { public: true });

on("POST", "auth/logout", async (ctx) => {
  await destroySession(cookie(ctx.req, SESSION_COOKIE));
  return json({ ok: true }, 200, { "set-cookie": clearCookie });
}, { public: true });

on("GET", "auth/me", async (ctx) => json({ user: ctx.user, admin: await isAdmin(ctx.user) }));

// Plano, limites e uso da conta (única leitura que a interface e a extensão precisam).
on("GET", "plan", async (ctx) => {
  const [entitlements, usage, rich_used] = await Promise.all([entitlementsOf(ctx.user.id), usageOf(ctx.user.id), richUsed(ctx.user.id)]);
  const [u] = await sql`select plan, plan_expires_at from users where id = ${ctx.user.id}`;
  const [pi] = await sql`select 1 as x from pro_interest where user_id = ${ctx.user.id}`;
  return json({ plan: entitlements.plan, expires_at: u?.plan_expires_at ?? null, entitlements, usage: { ...usage, rich_used }, pro_interest: !!pi, catalog: catalog() });
});

// "Avise-me quando o Pro abrir": o pedido é da própria pessoa, guarda só a conta e onde ela clicou. Serve para avisar e para medir demanda.
const INTEREST_FROM = ["banner", "plano", "itens", "armazenamento", "multi_tab", "api_token", "fim_teste"] as const;
on("POST", "plan/interest", async (ctx) => {
  const b = await readJson(ctx.req);
  const from = INTEREST_FROM.find((x) => x === b?.from) ?? "plano";
  await sql`insert into pro_interest (user_id, origem) values (${ctx.user.id}, ${from}) on conflict (user_id) do nothing`;
  return json({ ok: true });
});
on("DELETE", "plan/interest", async (ctx) => {
  await sql`delete from pro_interest where user_id = ${ctx.user.id}`;
  return json({ ok: true });
});

// "Meu uso": só números da própria conta (nada de conteúdo), para mostrar o que a pessoa usa e o que está parado.
on("GET", "usage", async (ctx) => {
  const uid = ctx.user.id;
  const [[t], weeks, sources, [f]] = await Promise.all([
    sql`select count(*)::int as items,
          count(*) filter (where added_at > now() - interval '30 days')::int as added_30,
          count(*) filter (where personal_status = 'salvo' and added_at < now() - interval '30 days' and (last_opened_at is null or last_opened_at < now() - interval '30 days')
                             and (rescued_at is null or rescued_at < now() - interval '60 days'))::int as idle,
          count(*) filter (where personal_status not in ('salvo','arquivado'))::int as acted,
          count(*) filter (where favorite)::int as favorites,
          count(*) filter (where last_opened_at > now() - interval '30 days')::int as reopened_30,
          count(*) filter (where coalesce(notes, '') <> '' or coalesce(decision, '') <> '')::int as annotated,
          count(*) filter (where details ? 'capture')::int as captured,
          count(*) filter (where completeness = 'incompleto' or analysis_status in ('erro','parcial') and link_status not in ('disponivel','redirecionado','arquivado'))::int as pending,
          count(*) filter (where link_status in ('removido','indisponivel_temporario','invalido'))::int as broken,
          count(*) filter (where not exists (select 1 from collection_items ci where ci.item_id = i.id)
                             and not exists (select 1 from project_items pi where pi.item_id = i.id and pi.status = 'aceita'))::int as loose,
          min(added_at) as since
        from items i where user_id = ${uid} and deleted_at is null`,
    sql`select to_char(w, 'YYYY-MM-DD') as week, (select count(*)::int from items where user_id = ${uid} and deleted_at is null and added_at >= w and added_at < w + interval '7 days') as n
        from generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '7 days') w order by w`,
    sql`select coalesce(source, 'manual') as source, count(*)::int as n from items where user_id = ${uid} and deleted_at is null group by 1 order by 2 desc`,
    sql`select
          (select count(*)::int from collections where user_id = ${uid} and deleted_at is null) as collections,
          (select count(*)::int from projects p where p.user_id = ${uid} and p.deleted_at is null and exists (select 1 from project_items pi where pi.project_id = p.id and pi.status = 'aceita')) as projects,
          (select count(*)::int from prompts where user_id = ${uid} and deleted_at is null) as prompts,
          (select count(*)::int from conversations where user_id = ${uid}) as conversations,
          (select count(*)::int from ai_providers where user_id = ${uid}) as ai,
          (select count(*)::int from import_batches where user_id = ${uid}) as imports,
          (select count(*)::int from api_tokens where user_id = ${uid} and revoked_at is null) as tokens,
          (select max(last_used_at) from api_tokens where user_id = ${uid} and revoked_at is null) as ext_last`,
  ]);
  return json({ totals: t, weeks, sources, features: f });
});

on("POST", "auth/password", async (ctx) => {
  const b = await readJson(ctx.req);
  const [u] = await sql`select password_hash from users where id = ${ctx.user.id}`;
  if (!(await verifyPassword(v.req(b.current, 200, "Senha atual"), u.password_hash))) throw new ApiError(401, "Senha atual incorreta.");
  const next = v.req(b.next, 200, "Nova senha");
  if (next.length < 10) throw new ApiError(400, "Use uma senha com pelo menos 10 caracteres.");
  await sql`update users set password_hash = ${await hashPassword(next)} where id = ${ctx.user.id}`;
  await sql`delete from sessions where user_id = ${ctx.user.id} and id <> encode(sha256(convert_to(${cookie(ctx.req, SESSION_COOKIE) || ""}, 'UTF8')), 'hex')`;
  return json({ ok: true });
});

// Exclusão da própria conta: apaga em cascata biblioteca, arquivos, projetos, coleções, prompts, chaves e tokens.
on("POST", "auth/delete-account", async (ctx) => {
  await rateLimit("delete-account:" + ctx.user.id, 5, 3600);
  const b = await readJson(ctx.req);
  if (b.confirm !== "EXCLUIR") throw new ApiError(400, "Digite EXCLUIR para confirmar.");
  if (await isAdmin(ctx.user)) throw new ApiError(403, "A conta do administrador não pode ser excluída por aqui.");
  const [u] = await sql`select password_hash from users where id = ${ctx.user.id}`;
  if (!(await verifyPassword(v.req(b.password, 200, "Senha"), u.password_hash))) throw new ApiError(401, "Senha incorreta.");
  await sql`delete from users where id = ${ctx.user.id}`;
  return json({ ok: true }, 200, { "set-cookie": clearCookie });
});

on("GET", "auth/sessions", async (ctx) => json({ sessions: await sql`select left(id, 8) as id, user_agent, created_at, last_seen_at from sessions where user_id = ${ctx.user.id} order by last_seen_at desc` }));
on("POST", "auth/logout-others", async (ctx) => {
  await sql`delete from sessions where user_id = ${ctx.user.id} and id <> encode(sha256(convert_to(${cookie(ctx.req, SESSION_COOKIE) || ""}, 'UTF8')), 'hex')`;
  return json({ ok: true });
});

// ---------------- Início ----------------

on("GET", "home", async (ctx) => {
  const uid = ctx.user.id;
  const [counts] = await sql`select count(*)::int as total,
      count(*) filter (where analysis_status in ('pendente','processando'))::int as processing,
      count(*) filter (where completeness = 'incompleto')::int as incomplete,
      count(*) filter (where favorite)::int as favorites,
      count(*) filter (where added_at > now() - interval '7 days')::int as week
    from items where user_id = ${uid} and deleted_at is null`;
  const [recent, favorites, unanalyzed, cats, projects, suggestions] = await Promise.all([
    sql`select ${LIST_COLS} from items i where i.user_id = ${uid} and i.deleted_at is null order by i.added_at desc, i.seq desc limit 8`,
    sql`select ${LIST_COLS} from items i where i.user_id = ${uid} and i.deleted_at is null and i.favorite order by i.updated_at desc limit 6`,
    sql`select ${LIST_COLS} from items i where i.user_id = ${uid} and i.deleted_at is null and (i.analysis_status in ('pendente','processando','erro','aguardando_identificacao')) order by i.added_at desc limit 6`,
    sql`select c as slug, count(*)::int as n from items, unnest(categories) c where user_id = ${uid} and deleted_at is null group by c order by n desc limit 8`,
    sql`select p.id, p.name, p.description, p.status, count(pi.item_id) filter (where pi.status = 'aceita')::int as items,
        count(pi.item_id) filter (where pi.status = 'sugerida')::int as suggested
        from projects p left join project_items pi on pi.project_id = p.id where p.user_id = ${uid} and p.deleted_at is null and p.status = 'ativo'
        group by p.id order by max(pi.updated_at) desc nulls last, p.name limit 8`,
    sql`select r.type, r.reason, r.score, a.id as a_id, a.seq as a_seq, a.title as a_title, b.id as b_id, b.seq as b_seq, b.title as b_title
        from relations r join items a on a.id = r.a join items b on b.id = r.b
        where r.user_id = ${uid} and r.status <> 'rejeitada' and r.type <> 'duplicata' and a.deleted_at is null and b.deleted_at is null
        order by r.created_at desc limit 6`,
  ]);
  return json({ counts, recent, favorites, unanalyzed, categories: cats, projects, suggestions });
});

on("GET", "counts", async (ctx) => {
  const uid = ctx.user.id;
  const [c] = await sql`select
      (select count(*)::int from items where user_id = ${uid} and deleted_at is null) as total,
      (select count(*)::int from items where user_id = ${uid} and deleted_at is null and (completeness = 'incompleto' or analysis_status = 'erro' or (details->>'needs_review')::boolean is true))
      + (select count(*)::int from relations r join items a on a.id = r.a join items b on b.id = r.b where r.user_id = ${uid} and r.status = 'sugerida' and r.type = 'duplicata' and a.deleted_at is null and b.deleted_at is null)
      + (select count(*)::int from sync_conflicts where user_id = ${uid} and resolved_at is null) as inbox`;
  return json(c);
});

// ---------------- Itens ----------------

// Teto de itens por página. A resposta informa o limite efetivo; quem precisa de mais pagina por cursor/offset.
const MAX_PAGE = 200;
on("GET", "items", async (ctx) => {
  const limit = Math.min(MAX_PAGE, Math.max(1, Math.floor(Number(qs(ctx.url, "limit"))) || 60));
  const offset = Math.max(0, Math.floor(Number(qs(ctx.url, "offset"))) || 0);
  const q = qs(ctx.url, "q");
  if (q && q.trim()) {
    const r = await search(ctx.user.id, q, filtersFrom(ctx.url), limit, { semantic: qs(ctx.url, "semantic") !== "0", offset });
    const next = offset + r.results.length;
    return json({ items: r.results, total: r.total, limit, offset, has_more: next < r.total, next_offset: next < r.total ? next : null, next_cursor: null, capped: r.capped, intent: r.intent, semantic: r.semantic });
  }
  const sort = qs(ctx.url, "sort") || "recent";
  const r = await listItems(ctx.user.id, filtersFrom(ctx.url), sort, limit, offset, qs(ctx.url, "cursor") || null);
  return json({ items: r.items, total: r.total, limit, offset, has_more: r.hasMore, next_offset: r.nextOffset, next_cursor: r.nextCursor });
}, { token: true });

on("POST", "items", async (ctx) => {
  await rateLimit("ingest:" + ctx.user.id, 60, 60);
  const b = await readJson(ctx.req, 3_000_000);
  const text = v.str(b.text, 2_000_000, "Texto");
  let entries: Entry[] = [];
  if (b.url) entries = [{ url: v.req(b.url, 4000, "URL"), title: v.str(b.title, 300), note: v.str(b.note, 20000), client_id: v.str(b.client_id, 80), tags: v.arr(b.tags) }];
  else if (b.kind === "note") entries = [{ kind: "note", title: v.str(b.title, 300) || (text || "").split("\n")[0].slice(0, 120), note: text, client_id: v.str(b.client_id, 80), tags: v.arr(b.tags) }];
  else if (text) entries = parseFreeText(text).entries.map((e) => ({ ...e, client_id: entriesClientId(b.client_id, e) }));
  else if (!b.title) throw new ApiError(400, "Cole um link, uma mensagem ou escreva uma nota.");
  if (!entries.length && b.title) entries = [{ title: v.req(b.title, 300, "Título"), domain: v.str(b.domain, 200) }];
  const intent = v.str(b.intent, 30);
  if (intent) {
    if (!INTENTS.includes(intent)) throw new ApiError(400, `intent: ${INTENTS.join(", ")}.`);
    entries = entries.map((e) => ({ ...e, personal_status: intent }));
  }
  const res = await ingest(ctx, entries, v.str(b.source, 40) || "manual");
  const ids = res.created.map((c) => c.id);
  if (b.collection_id && ids.length) await addToCollection(ctx.user.id, v.uuid(b.collection_id), ids);
  if (b.project_id && ids.length) for (const id of ids) await sql`insert into project_items (project_id, item_id, user_id, status, reason) select ${v.uuid(b.project_id)}, ${id}, ${ctx.user.id}, 'aceita', 'Adicionado manualmente' where exists (select 1 from projects where id = ${String(b.project_id)} and user_id = ${ctx.user.id}) on conflict do nothing`;
  return json(res, 201);
});
const entriesClientId = (cid: unknown, e: Entry) => (typeof cid === "string" && cid ? `${cid}:${normalizeUrl(e.url || "") || e.title}`.slice(0, 120) : null);

on("GET", "items/:id", async (ctx) => {
  const id = v.uuid(ctx.params.id);
  const item = await getOwned(ctx.user.id, id);
  const [extra] = await sql`select left(content_text, 2500) as excerpt, length(content_text) as content_len, details->'import_contexts' as import_contexts, details->'capture' as capture,
                            jsonb_array_length(coalesce(details->'links','[]'::jsonb)) as links_count from items where id = ${id}`;
  const [relations, projects, collections, history, prompts, images] = await Promise.all([
    sql`select r.id, r.type, r.score, r.reason, r.status, r.source, case when r.a = ${id} then 'out' else 'in' end as dir,
          o.id as other_id, o.seq as other_seq, o.title as other_title, o.url as other_url, o.domain as other_domain, o.content_type as other_type, o.pricing as other_pricing
        from relations r join items o on o.id = case when r.a = ${id} then r.b else r.a end
        where (r.a = ${id} or r.b = ${id}) and r.status <> 'rejeitada' and o.deleted_at is null order by r.score desc limit 40`,
    sql`select p.id, p.name, pi.purpose, pi.status, pi.reason from project_items pi join projects p on p.id = pi.project_id where pi.item_id = ${id} and pi.status <> 'rejeitada' and p.deleted_at is null`,
    sql`select c.id, c.name from collection_items ci join collections c on c.id = ci.collection_id where ci.item_id = ${id} and c.deleted_at is null`,
    sql`select id, reason, created_at, snapshot from item_history where item_id = ${id} order by created_at desc limit 20`,
    sql`select id, title from prompts where item_id = ${id} and deleted_at is null`,
    listImages(ctx.user.id, id),
  ]);
  const { capture: cap, ...rest } = extra;
  return json({ item: { ...item, ...rest, details: cap ? { ...(item.details as object), capture: cap } : item.details }, relations, projects, collections, history, prompts, images });
});

const INTENTS = ["quero_estudar", "quero_testar", "em_avaliacao"];

// Reabertura da ficha: marca o reuso sem mexer em versão/updated_at (não gera conflito de sincronização).
on("POST", "items/:id/open", async (ctx) => {
  await sql`update items set last_opened_at = now(), open_count = open_count + 1 where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id} and deleted_at is null`;
  return json({ ok: true });
});

// Resgate semanal: até 5 itens parados por semana (guardados há 30+ dias, ainda "Salvo", sem reabertura recente).
const RESCUE_PER_WEEK = 5;
on("GET", "rescue", async (ctx) => {
  const uid = ctx.user.id;
  const [c] = await sql`select count(*) filter (where rescued_at >= date_trunc('week', now()))::int as handled,
      count(*) filter (where personal_status = 'salvo' and added_at < now() - interval '30 days' and (last_opened_at is null or last_opened_at < now() - interval '30 days')
                         and (rescued_at is null or rescued_at < now() - interval '60 days'))::int as idle
    from items where user_id = ${uid} and deleted_at is null`;
  const left = Math.max(0, RESCUE_PER_WEEK - c.handled);
  const items = left === 0 ? [] : await sql`select ${LIST_COLS} from items i where i.user_id = ${uid} and i.deleted_at is null and i.personal_status = 'salvo'
      and i.added_at < now() - interval '30 days' and (i.last_opened_at is null or i.last_opened_at < now() - interval '30 days')
      and (i.rescued_at is null or i.rescued_at < now() - interval '60 days')
    order by md5(i.id::text || to_char(now(), 'IYYY-IW')) limit ${left}`;
  return json({ items, handled: c.handled, idle: c.idle, per_week: RESCUE_PER_WEEK });
});
on("POST", "rescue/:id", async (ctx) => {
  const id = v.uuid(ctx.params.id);
  const action = v.str((await readJson(ctx.req)).action, 20);
  const status = action === "using" ? "em_uso" : action === "done" ? "concluido" : action === "archive" ? "arquivado" : action === "keep" ? null : undefined;
  if (status === undefined) throw new ApiError(400, "action: using, done, keep, archive.");
  const item = status ? await patchItem(ctx.user.id, id, { personal_status: status }) : await getOwned(ctx.user.id, id);
  await sql`update items set rescued_at = now() where id = ${id} and user_id = ${ctx.user.id}`;
  return json({ item });
});

on("PATCH", "items/:id", async (ctx) => {
  const b = await readJson(ctx.req);
  validateItemPatch(b);
  const item = await patchItem(ctx.user.id, v.uuid(ctx.params.id), b, b.base_version as number | undefined);
  if ("url" in b && item.url && item.analysis_status === "pendente") {
    await enqueue(ctx.user.id, [item.id], "analyze");
    ctx.defer(() => processQueue({ userId: ctx.user.id }));
  }
  return json({ item });
});

function validateItemPatch(b: Record<string, unknown>) {
  if ("title" in b) v.str(b.title, 300, "Título");
  for (const k of ["summary", "what_it_does", "use_cases", "how_to_use", "requirements", "decision"]) if (k in b) v.str(b[k], 4000, k);
  if ("notes" in b) v.str(b.notes, 50000, "Anotações");
  for (const k of ["categories", "tags", "platforms", "install"]) if (k in b) b[k] = v.arr(b[k], 20, k).map((s) => (k === "tags" ? fold(s).trim() : s));
  if ("personal_status" in b) v.oneOf(b.personal_status, PERSONAL_STATUS, "Status");
  if ("content_type" in b) v.oneOf(b.content_type, CONTENT_TYPES, "Tipo");
  if ("pricing" in b) v.oneOf(b.pricing, PRICING, "Preço");
  if ("open_source" in b) v.oneOf(b.open_source, OPEN_SOURCE, "Open source");
  if ("favorite" in b) b.favorite = !!b.favorite;
  if ("is_private" in b) b.is_private = !!b.is_private;
  if ("priority" in b) b.priority = Math.max(0, Math.min(3, Number(b.priority) || 0));
}

on("DELETE", "items/:id", async (ctx) => {
  const [r] = await sql`update items set deleted_at = now(), version = version + 1, updated_at = now() where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id} returning id`;
  if (!r) throw new ApiError(404, "Referência não encontrada.");
  return json({ ok: true });
});

on("POST", "items/:id/restore", async (ctx) => {
  await sql`update items set deleted_at = null, version = version + 1, updated_at = now() where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id}`;
  return json({ ok: true });
});

// Lixeira: remoção definitiva só por pedido explícito da pessoa (sessão, não token) e com confirm: true.
on("GET", "trash", async (ctx) => json(await listTrash(ctx.user.id)));
on("POST", "trash/purge", async (ctx) => json(await purgeTrash(ctx.user.id, await readJson(ctx.req))));

on("POST", "items/:id/analyze", async (ctx) => {
  const id = v.uuid(ctx.params.id);
  const item = await getOwned(ctx.user.id, id);
  const b = await readJson(ctx.req);
  if (!item.url && item.kind === "link") throw new ApiError(400, "Informe o endereço antes de analisar.");
  await enqueue(ctx.user.id, [id], "analyze", { force: !!b.ai });
  ctx.defer(() => processQueue({ userId: ctx.user.id }));
  return json({ ok: true });
});

on("POST", "items/:id/check", async (ctx) => {
  await getOwned(ctx.user.id, v.uuid(ctx.params.id));
  await enqueue(ctx.user.id, [ctx.params.id], "check");
  ctx.defer(() => processQueue({ userId: ctx.user.id }));
  return json({ ok: true });
});

on("GET", "items/:id/candidates", async (ctx) => {
  const item = await getOwned(ctx.user.id, v.uuid(ctx.params.id));
  const out: { url: string; title: string; source: string; detail?: string }[] = [];
  if (item.domain) out.push({ url: `https://${item.domain}`, title: item.domain, source: "Domínio informado" });
  const t = fold(item.title).trim();
  if (t) {
    const lib = await sql`select seq, title, url from items where user_id = ${ctx.user.id} and deleted_at is null and url is not null and id <> ${item.id}
                          and (similarity(lower(coalesce(title,'')), ${t}) > 0.35 or search_doc @@ plainto_tsquery('simple', ${t})) limit 5`;
    for (const l of lib) out.push({ url: l.url, title: `#${l.seq} ${l.title || l.url}`, source: "Já existe na biblioteca" });
    if (/github|repo|skill|plugin|mcp|cli|sdk|cookbook/i.test(t) || item.content_type === "github") {
      try {
        for (const r of await searchRepos(item.title)) out.push({ url: r.url, title: r.title, source: "Busca no GitHub", detail: `${r.stars}★ · ${r.description || ""}`.slice(0, 160) });
      } catch {
        /* GitHub indisponível */
      }
    }
  }
  const uniq = [...new Map(out.map((o) => [normalizeUrl(o.url), o])).values()];
  return json({ candidates: uniq, note: uniq.length > 1 ? "Mais de uma possibilidade: confirme qual corresponde à referência." : uniq.length ? "Confirme antes de vincular." : "Nenhum candidato encontrado. Informe o endereço manualmente." });
});

on("POST", "items/bulk", async (ctx) => {
  const b = await readJson(ctx.req);
  const ids = v.arr(b.ids, 1000, "ids").map((x) => v.uuid(x));
  const owned = (await sql`select id from items where user_id = ${ctx.user.id} and id = any(${ids})`).map((r) => r.id as string);
  const data = (b.data || {}) as Record<string, unknown>;
  switch (b.action) {
    case "update": {
      validateItemPatch(data);
      for (const id of owned) {
        const cur = await getOwned(ctx.user.id, id);
        const patch: Record<string, unknown> = { ...data };
        if (data.add_tags) patch.tags = [...new Set([...(cur.tags || []), ...v.arr(data.add_tags).map(fold)])];
        if (data.add_categories) patch.categories = [...new Set([...(cur.categories || []), ...v.arr(data.add_categories)])];
        delete patch.add_tags;
        delete patch.add_categories;
        await patchItem(ctx.user.id, id, patch);
      }
      break;
    }
    case "delete":
      await sql`update items set deleted_at = now(), version = version + 1, updated_at = now() where id = any(${owned})`;
      break;
    case "analyze":
      await enqueue(ctx.user.id, owned, "analyze", { force: !!data.ai });
      ctx.defer(() => processQueue({ userId: ctx.user.id }));
      break;
    case "check":
      await enqueue(ctx.user.id, owned, "check");
      ctx.defer(() => processQueue({ userId: ctx.user.id }));
      break;
    case "collection_add":
      await addToCollection(ctx.user.id, v.uuid(data.collection_id), owned);
      break;
    case "collection_remove":
      await sql`delete from collection_items where collection_id = ${v.uuid(data.collection_id)} and item_id = any(${owned})`;
      break;
    case "project_add":
      for (const id of owned)
        await sql`insert into project_items (project_id, item_id, user_id, purpose, status, reason)
                  select ${v.uuid(data.project_id)}, ${id}, ${ctx.user.id}, ${v.oneOf(data.purpose, PURPOSES) || null}, 'aceita', 'Vinculado manualmente'
                  where exists (select 1 from projects where id = ${String(data.project_id)} and user_id = ${ctx.user.id})
                  on conflict (project_id, item_id) do update set status = 'aceita', purpose = coalesce(excluded.purpose, project_items.purpose)`;
      break;
    default:
      throw new ApiError(400, "Ação desconhecida.");
  }
  return json({ ok: true, affected: owned.length });
});

// ---------------- Importação e arquivos ----------------

async function runImport(ctx: Ctx, parsed: Parsed, source: string, label: string | null, declared: number | null, extra: Record<string, unknown> = {}) {
  const [batch] = await sql`insert into import_batches (user_id, source, label, declared_total) values (${ctx.user.id}, ${source}, ${label}, ${declared}) returning id`;
  const res = await ingest(ctx, parsed.entries, source, batch.id).catch(async (e) => {
    await sql`delete from import_batches where id = ${batch.id}`;
    throw e;
  });
  const byType: Record<string, number> = {};
  for (const e of parsed.entries) byType[e.type_hint || "nao_informado"] = (byType[e.type_hint || "nao_informado"] || 0) + 1;
  const report = {
    format: parsed.format,
    lines: parsed.lines,
    recognized: parsed.entries.length,
    created: res.created.length,
    complete: res.created.filter((c) => c.complete).length,
    incomplete: res.created.filter((c) => !c.complete).length,
    blocked: res.blocked?.length ?? 0,
    duplicates: res.duplicates.length,
    duplicateList: res.duplicates.slice(0, 200),
    invalid: res.invalid,
    skipped: parsed.skipped.slice(0, 200),
    byDeclaredType: byType,
    declared,
    difference: declared != null ? declared - parsed.entries.length : null,
    ...extra,
  };
  await sql`update import_batches set report = ${sql.json(report as never)} where id = ${batch.id}`;
  return { batchId: batch.id, report };
}

on("POST", "import", async (ctx) => {
  await rateLimit("import:" + ctx.user.id, 30, 600);
  const ct = ctx.req.headers.get("content-type") || "";
  let name = "colado.txt", text = "", hint: string | null = null, declared: number | null = null, label: string | null = null, declaredBreakdown: unknown = null;
  if (ct.includes("multipart/form-data")) {
    const fd = await ctx.req.formData();
    const f = fd.get("file");
    if (!(f instanceof File)) throw new ApiError(400, "Envie um arquivo.");
    if (f.size > 15_000_000) throw new ApiError(413, "Arquivo acima de 15 MB.");
    name = f.name;
    text = await f.text();
    hint = (fd.get("format") as string) || null;
    declared = fd.get("declared_total") ? Number(fd.get("declared_total")) : null;
    label = (fd.get("label") as string) || null;
  } else {
    const b = await readJson(ctx.req, 16_000_000);
    text = v.req(b.text, 15_000_000, "Conteúdo");
    hint = v.str(b.format, 30);
    declared = b.declared_total != null && b.declared_total !== "" ? Number(b.declared_total) : null;
    label = v.str(b.label, 120);
    declaredBreakdown = b.declared_breakdown || null;
  }
  let parsed: Parsed;
  try {
    parsed = detectAndParse(name, text, hint);
  } catch (e) {
    throw new ApiError(400, `Não foi possível interpretar o arquivo: ${(e as Error).message}`);
  }
  const source = hint === "base_inicial" ? "base_inicial" : parsed.format;
  return json(await runImport(ctx, parsed, source, label || name, declared, { declaredBreakdown }), 201);
});

on("GET", "import/batches", async (ctx) => json({ batches: await sql`select id, source, label, declared_total, report, created_at from import_batches where user_id = ${ctx.user.id} order by created_at desc limit 50` }));

on("GET", "import/batches/:id", async (ctx) => {
  const id = v.uuid(ctx.params.id);
  const [b] = await sql`select * from import_batches where id = ${id} and user_id = ${ctx.user.id}`;
  if (!b) throw new ApiError(404, "Importação não encontrada.");
  const [live] = await sql`select count(*)::int as total, count(*) filter (where analysis_status in ('concluido','parcial'))::int as analyzed,
      count(*) filter (where analysis_status in ('pendente','processando'))::int as processing, count(*) filter (where analysis_status = 'erro')::int as errors,
      count(*) filter (where completeness = 'incompleto')::int as incomplete, count(*) filter (where completeness = 'verificado')::int as verified,
      count(*) filter (where link_status in ('removido','indisponivel_temporario','privado','bloqueado'))::int as unavailable
    from items where import_batch_id = ${id} and deleted_at is null`;
  return json({ batch: b, live });
});

on("POST", "upload", async (ctx) => {
  const fd = await ctx.req.formData();
  const files = fd.getAll("file").filter((f): f is File => f instanceof File);
  if (!files.length) throw new ApiError(400, "Envie ao menos um arquivo.");
  const s = await getSettings(ctx.user.id);
  await assertStorage(ctx.user.id, await entitlementsOf(ctx.user.id), files.slice(0, 20).reduce((n, f) => n + f.size, 0));
  const entries: Entry[] = [];
  for (const f of files.slice(0, 20)) {
    if (f.size > 20_000_000) throw new ApiError(413, `${f.name}: acima de 20 MB.`);
    const buf = Buffer.from(await f.arrayBuffer());
    let text = "";
    let title = f.name.replace(/\.[^.]+$/, "");
    if (/pdf/.test(f.type) || /\.pdf$/i.test(f.name)) {
      const p = await extractPdf(buf).catch(() => null);
      text = p?.text || "";
      title = p?.title || title;
    } else if (/^text\/|json|markdown|csv/.test(f.type) || /\.(txt|md|csv|json|html?)$/i.test(f.name)) text = buf.toString("utf8").slice(0, 200000);
    const [file] = await sql`insert into files (user_id, name, mime, size, data, text_content) values (${ctx.user.id}, ${f.name.slice(0, 200)}, ${f.type || null}, ${f.size}, ${buf}, ${text || null}) returning id`;
    entries.push({ kind: "file", title, file_id: file.id, is_private: s.privacy.privateByDefaultForFiles, content_text: text.slice(0, 60000), type_hint: /\.pdf$/i.test(f.name) ? "pdf" : null });
  }
  return json(await ingest(ctx, entries, "arquivo"), 201);
});

on("GET", "files/:id", async (ctx) => {
  const [f] = await sql`select name, mime, data from files where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id}`;
  if (!f) throw new ApiError(404, "Arquivo não encontrado.");
  if (qs(ctx.url, "inline") === "1" && /^image\/(jpeg|webp|png)$/.test(f.mime || ""))
    return new Response(f.data, { headers: { "content-type": f.mime, "content-disposition": "inline", "x-content-type-options": "nosniff", "cache-control": "private, max-age=86400" } });
  return new Response(f.data, { headers: { "content-type": "application/octet-stream", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, "x-content-type-options": "nosniff", "cache-control": "private, no-store" } });
});

// ---------------- Fila ----------------

on("GET", "jobs/status", async (ctx) => {
  const [s] = await sql`select count(*) filter (where status = 'queued')::int as queued, count(*) filter (where status = 'running')::int as running,
      count(*) filter (where status = 'error' and updated_at > now() - interval '1 day')::int as errors,
      count(*) filter (where status = 'done' and updated_at > now() - interval '10 minutes')::int as done_recent,
      min(run_after) filter (where status = 'queued')::text as next_run
    from jobs where user_id = ${ctx.user.id}`;
  return json(s);
});

on("POST", "jobs/run", async (ctx) => json(await processQueue({ userId: ctx.user.id, budgetMs: 20000, maxJobs: 8 })));

// ---------------- Busca e assistente ----------------

on("GET", "search", async (ctx) => {
  const q = v.req(qs(ctx.url, "q"), 500, "Pesquisa");
  const limit = Math.min(60, Math.max(1, Math.floor(Number(qs(ctx.url, "limit"))) || 30));
  const offset = Math.max(0, Math.floor(Number(qs(ctx.url, "offset"))) || 0);
  const r = await search(ctx.user.id, q, filtersFrom(ctx.url), limit, { offset });
  const next = offset + r.results.length;
  return json({ ...r, limit, offset, has_more: next < r.total, next_offset: next < r.total ? next : null });
});

on("POST", "assistant", async (ctx) => {
  await rateLimit("assistant:" + ctx.user.id, 30, 300);
  const b = await readJson(ctx.req);
  return json(await ask(ctx.user.id, b.conversationId ? v.uuid(b.conversationId) : null, v.req(b.message, 4000, "Mensagem")));
});
on("GET", "assistant/conversations", async (ctx) => json({ conversations: await sql`select id, title, updated_at from conversations where user_id = ${ctx.user.id} order by updated_at desc limit 50` }));
on("GET", "assistant/conversations/:id", async (ctx) => {
  const [c] = await sql`select id, title from conversations where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id}`;
  if (!c) throw new ApiError(404, "Conversa não encontrada.");
  return json({ conversation: c, messages: await sql`select role, content, citations, meta, created_at from messages where conversation_id = ${c.id} order by id` });
});
on("DELETE", "assistant/conversations/:id", async (ctx) => {
  await sql`delete from conversations where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id}`;
  return json({ ok: true });
});

// ---------------- Coleções ----------------

async function addToCollection(userId: string, collectionId: string, ids: string[]) {
  const [c] = await sql`select id from collections where id = ${collectionId} and user_id = ${userId} and deleted_at is null`;
  if (!c) throw new ApiError(404, "Coleção não encontrada.");
  await sql`insert into collection_items (collection_id, item_id) select ${collectionId}, id from items where user_id = ${userId} and id = any(${ids}) on conflict do nothing`;
  await sql`update collections set updated_at = now(), version = version + 1 where id = ${collectionId}`;
}

on("GET", "collections", async (ctx) =>
  json({ collections: await sql`select c.*, count(ci.item_id) filter (where i.deleted_at is null)::int as items from collections c
        left join collection_items ci on ci.collection_id = c.id left join items i on i.id = ci.item_id
        where c.user_id = ${ctx.user.id} and c.deleted_at is null group by c.id order by c.updated_at desc` }), { token: true });
on("POST", "collections", async (ctx) => {
  const b = await readJson(ctx.req);
  const [c] = await sql`insert into collections (user_id, name, description, icon) values (${ctx.user.id}, ${v.req(b.name, 120, "Nome")}, ${v.str(b.description, 1000)}, ${v.str(b.icon, 20)}) returning *`;
  if (Array.isArray(b.item_ids) && b.item_ids.length) await addToCollection(ctx.user.id, c.id, v.arr(b.item_ids, 1000).map((x) => v.uuid(x)));
  return json({ collection: c }, 201);
});
on("PATCH", "collections/:id", async (ctx) => {
  const b = await readJson(ctx.req);
  const set: Record<string, unknown> = {};
  if ("name" in b) set.name = v.req(b.name, 120, "Nome");
  if ("description" in b) set.description = v.str(b.description, 1000);
  if ("icon" in b) set.icon = v.str(b.icon, 20);
  const [c] = await sql`update collections set ${sql(set as never)}, version = version + 1, updated_at = now() where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id} returning *`;
  if (!c) throw new ApiError(404, "Coleção não encontrada.");
  return json({ collection: c });
});
on("DELETE", "collections/:id", async (ctx) => {
  await sql`update collections set deleted_at = now(), version = version + 1, updated_at = now() where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id}`;
  return json({ ok: true });
});
on("POST", "collections/:id/items", async (ctx) => {
  const b = await readJson(ctx.req);
  await addToCollection(ctx.user.id, v.uuid(ctx.params.id), v.arr(b.ids, 1000).map((x) => v.uuid(x)));
  return json({ ok: true });
});
on("DELETE", "collections/:id/items/:itemId", async (ctx) => {
  await sql`delete from collection_items ci using collections c where ci.collection_id = c.id and c.user_id = ${ctx.user.id} and c.id = ${v.uuid(ctx.params.id)} and ci.item_id = ${v.uuid(ctx.params.itemId)}`;
  return json({ ok: true });
});

// ---------------- Projetos ----------------

on("GET", "projects", async (ctx) =>
  json({ projects: await sql`select p.*, count(pi.item_id) filter (where pi.status = 'aceita')::int as items, count(pi.item_id) filter (where pi.status = 'sugerida')::int as suggested
        from projects p left join project_items pi on pi.project_id = p.id where p.user_id = ${ctx.user.id} and p.deleted_at is null group by p.id
        order by (p.status = 'ativo') desc, p.name` }), { token: true });
on("POST", "projects", async (ctx) => {
  const b = await readJson(ctx.req);
  const [p] = await sql`insert into projects (user_id, name, description, status, stack, keywords) values (${ctx.user.id}, ${v.req(b.name, 120, "Nome")}, ${v.str(b.description, 3000)},
                        ${v.oneOf(b.status, PROJECT_STATUS) || "ativo"}, ${v.arr(b.stack, 30)}, ${v.arr(b.keywords, 40).map(fold)}) returning *`;
  await suggestForProject(ctx.user.id, p.id);
  return json({ project: p }, 201);
});
on("GET", "projects/:id", async (ctx) => {
  const id = v.uuid(ctx.params.id);
  const [p] = await sql`select * from projects where id = ${id} and user_id = ${ctx.user.id} and deleted_at is null`;
  if (!p) throw new ApiError(404, "Projeto não encontrado.");
  const items = await sql`select ${LIST_COLS}, pi.purpose, pi.status as link_state, pi.reason as link_reason, pi.score as link_score
                          from project_items pi join items i on i.id = pi.item_id where pi.project_id = ${id} and i.deleted_at is null and pi.status <> 'rejeitada'
                          order by pi.status, pi.score desc`;
  return json({ project: p, items });
});
on("PATCH", "projects/:id", async (ctx) => {
  const b = await readJson(ctx.req);
  const set: Record<string, unknown> = {};
  if ("name" in b) set.name = v.req(b.name, 120, "Nome");
  if ("description" in b) set.description = v.str(b.description, 3000);
  if ("status" in b) set.status = v.oneOf(b.status, PROJECT_STATUS);
  if ("stack" in b) set.stack = v.arr(b.stack, 30);
  if ("keywords" in b) set.keywords = v.arr(b.keywords, 40).map(fold);
  const [p] = await sql`update projects set ${sql(set as never)}, version = version + 1, updated_at = now() where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id} returning *`;
  if (!p) throw new ApiError(404, "Projeto não encontrado.");
  if ("description" in b || "keywords" in b || "stack" in b) await suggestForProject(ctx.user.id, p.id);
  return json({ project: p });
});
on("DELETE", "projects/:id", async (ctx) => {
  await sql`update projects set deleted_at = now(), version = version + 1, updated_at = now() where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id}`;
  return json({ ok: true });
});
on("POST", "projects/:id/items", async (ctx) => {
  const b = await readJson(ctx.req);
  const pid = v.uuid(ctx.params.id);
  const [p] = await sql`select id from projects where id = ${pid} and user_id = ${ctx.user.id}`;
  if (!p) throw new ApiError(404, "Projeto não encontrado.");
  for (const iid of v.arr(b.ids ?? [b.item_id], 500).map((x) => v.uuid(x)))
    await sql`insert into project_items (project_id, item_id, user_id, purpose, status, reason) select ${pid}, id, ${ctx.user.id}, ${v.oneOf(b.purpose, PURPOSES)}, 'aceita', 'Vinculado manualmente'
              from items where id = ${iid} and user_id = ${ctx.user.id}
              on conflict (project_id, item_id) do update set status = 'aceita', purpose = coalesce(excluded.purpose, project_items.purpose), updated_at = now()`;
  return json({ ok: true });
});
on("PATCH", "projects/:id/items/:itemId", async (ctx) => {
  const b = await readJson(ctx.req);
  const set: Record<string, unknown> = { updated_at: new Date() };
  if ("purpose" in b) set.purpose = v.oneOf(b.purpose, PURPOSES);
  if ("status" in b) set.status = v.oneOf(b.status, ["aceita", "rejeitada", "sugerida"]);
  await sql`update project_items set ${sql(set as never)} where project_id = ${v.uuid(ctx.params.id)} and item_id = ${v.uuid(ctx.params.itemId)} and user_id = ${ctx.user.id}`;
  return json({ ok: true });
});
on("POST", "projects/:id/prompt", async (ctx) => {
  const b = await readJson(ctx.req);
  const [p] = await sql`select * from projects where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id}`;
  if (!p) throw new ApiError(404, "Projeto não encontrado.");
  const ids = v.arr(b.ids, 60).map((x) => v.uuid(x));
  const items = await sql`select ${LIST_COLS}, pi.purpose from items i left join project_items pi on pi.item_id = i.id and pi.project_id = ${p.id}
                          where i.user_id = ${ctx.user.id} and i.id = any(${ids}) order by pi.purpose nulls last, i.seq`;
  const goal = v.str(b.goal, 2000) || "Implementar as melhorias descritas usando as referências abaixo.";
  const refs = items
    .map((i) => `### [#${i.seq}] ${i.title || i.url}${i.purpose ? ` — ${PURPOSES[i.purpose]}` : ""}\n- URL: ${i.url || "(sem endereço)"}\n${i.what_it_does ? `- O que faz: ${i.what_it_does}\n` : ""}${i.how_to_use ? `- Como usar: ${i.how_to_use}\n` : ""}${i.requirements ? `- Requisitos: ${i.requirements}\n` : ""}${i.install?.length ? `- Instalação: ${i.install.join(", ")}\n` : ""}${i.notes ? `- Minhas anotações: ${String(i.notes).slice(0, 400)}\n` : ""}`)
    .join("\n");
  let prompt = `# Projeto: ${p.name}\n${p.description ? `${p.description}\n` : ""}${p.stack?.length ? `Stack atual: ${p.stack.join(", ")}\n` : ""}\n## Objetivo\n${goal}\n\n## Referências selecionadas da minha biblioteca\n${refs}\n\n## Instruções\n1. Avalie cada referência antes de usar: confirme licença, manutenção, permissões e compatibilidade com a stack.\n2. Não execute comandos de instalação sem revisar a origem.\n3. Proponha a integração em etapas pequenas e verificáveis, com testes.\n4. Aponte o que não puder ser confirmado na documentação oficial.`;
  let mode = "modelo";
  if (b.refine) {
    const s = await getSettings(ctx.user.id);
    if (s.ai.enabled) {
      try {
        const r = await chat(ctx.user.id, "prompt", "Você melhora prompts de implementação de software em português do Brasil. Mantenha as referências [#n] e URLs, não invente características. Responda apenas com o prompt final em Markdown.", prompt, { maxTokens: 1800 });
        prompt = r.text.trim();
        mode = `ia:${r.provider.kind}`;
      } catch (e) {
        mode = `modelo (IA indisponível: ${(e as Error).message.slice(0, 80)})`;
      }
    }
  }
  return json({ prompt, mode });
});

async function suggestForProject(userId: string, projectId: string) {
  const { suggestProjects } = await import("./relations");
  const ids = await sql`select id from items where user_id = ${userId} and deleted_at is null and analysis_status in ('concluido','parcial') order by added_at desc limit 500`;
  for (const r of ids) await suggestProjects(userId, r.id);
  void projectId;
}

// ---------------- Prompts ----------------

on("GET", "prompts", async (ctx) =>
  json({ prompts: await sql`select p.*, (select body from prompt_versions v where v.prompt_id = p.id order by n desc limit 1) as body,
        (select count(*)::int from prompt_versions v where v.prompt_id = p.id) as versions
        from prompts p where p.user_id = ${ctx.user.id} and p.deleted_at is null order by p.favorite desc, p.updated_at desc` }));
on("POST", "prompts", async (ctx) => {
  const b = await readJson(ctx.req);
  const [p] = await sql`insert into prompts (user_id, title, objective, tool, context, applications, tags, item_id)
    values (${ctx.user.id}, ${v.req(b.title, 200, "Título")}, ${v.str(b.objective, 2000)}, ${v.str(b.tool, 100)}, ${v.str(b.context, 4000)}, ${v.str(b.applications, 4000)},
            ${v.arr(b.tags, 20).map(fold)}, ${b.item_id ? v.uuid(b.item_id) : null}) returning *`;
  await sql`insert into prompt_versions (prompt_id, user_id, n, body, note) values (${p.id}, ${ctx.user.id}, 1, ${v.req(b.body, 100000, "Prompt")}, 'Versão original')`;
  return json({ prompt: p }, 201);
});
on("GET", "prompts/:id", async (ctx) => {
  const [p] = await sql`select * from prompts where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id} and deleted_at is null`;
  if (!p) throw new ApiError(404, "Prompt não encontrado.");
  return json({ prompt: p, versions: await sql`select n, body, note, created_at from prompt_versions where prompt_id = ${p.id} order by n desc` });
});
on("PATCH", "prompts/:id", async (ctx) => {
  const b = await readJson(ctx.req);
  const set: Record<string, unknown> = {};
  for (const [k, n] of [["title", 200], ["objective", 2000], ["tool", 100], ["context", 4000], ["applications", 4000]] as const) if (k in b) set[k] = k === "title" ? v.req(b[k], n, "Título") : v.str(b[k], n);
  if ("tags" in b) set.tags = v.arr(b.tags, 20).map(fold);
  if ("favorite" in b) set.favorite = !!b.favorite;
  const [p] = await sql`update prompts set ${sql(set as never)}, version = version + 1, updated_at = now() where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id} returning *`;
  if (!p) throw new ApiError(404, "Prompt não encontrado.");
  return json({ prompt: p });
});
on("POST", "prompts/:id/versions", async (ctx) => {
  const b = await readJson(ctx.req);
  const [p] = await sql`select id from prompts where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id}`;
  if (!p) throw new ApiError(404, "Prompt não encontrado.");
  const [r] = await sql`insert into prompt_versions (prompt_id, user_id, n, body, note)
    select ${p.id}, ${ctx.user.id}, coalesce(max(n), 0) + 1, ${v.req(b.body, 100000, "Prompt")}, ${v.str(b.note, 300)} from prompt_versions where prompt_id = ${p.id} returning n`;
  await sql`update prompts set updated_at = now(), version = version + 1 where id = ${p.id}`;
  return json({ n: r.n }, 201);
});
on("DELETE", "prompts/:id", async (ctx) => {
  await sql`update prompts set deleted_at = now(), version = version + 1, updated_at = now() where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id}`;
  return json({ ok: true });
});

// ---------------- Caixa de entrada, relações e duplicidades ----------------

on("GET", "inbox", async (ctx) => {
  const uid = ctx.user.id;
  const [processing, identify, errors, review, unavailable, projectSug, relationSug, conflicts] = await Promise.all([
    sql`select ${LIST_COLS} from items i where i.user_id = ${uid} and i.deleted_at is null and i.analysis_status in ('pendente','processando') order by i.added_at desc limit 100`,
    sql`select ${LIST_COLS} from items i where i.user_id = ${uid} and i.deleted_at is null and i.completeness = 'incompleto' order by i.added_at desc limit 200`,
    sql`select ${LIST_COLS} from items i where i.user_id = ${uid} and i.deleted_at is null and i.analysis_status in ('erro','parcial') and i.link_status not in ('disponivel','redirecionado','arquivado') order by i.updated_at desc limit 100`,
    sql`select ${LIST_COLS} from items i where i.user_id = ${uid} and i.deleted_at is null and (i.details->>'needs_review')::boolean is true order by i.updated_at desc limit 100`,
    sql`select ${LIST_COLS} from items i where i.user_id = ${uid} and i.deleted_at is null and i.link_status in ('removido','privado','bloqueado','indisponivel_temporario') order by i.updated_at desc limit 100`,
    sql`select pi.project_id, p.name as project_name, pi.purpose, pi.reason, pi.score, i.id, i.seq, i.title, i.url, i.domain, i.content_type
        from project_items pi join projects p on p.id = pi.project_id join items i on i.id = pi.item_id
        where pi.user_id = ${uid} and pi.status = 'sugerida' and i.deleted_at is null and p.deleted_at is null order by pi.score desc limit 100`,
    sql`select r.id, r.type, r.reason, r.score, a.id as a_id, a.seq as a_seq, a.title as a_title, a.url as a_url, b.id as b_id, b.seq as b_seq, b.title as b_title, b.url as b_url
        from relations r join items a on a.id = r.a join items b on b.id = r.b
        where r.user_id = ${uid} and r.status = 'sugerida' and a.deleted_at is null and b.deleted_at is null order by (r.type = 'duplicata') desc, r.score desc limit 150`,
    sql`select id, entity, entity_id, local, remote, created_at from sync_conflicts where user_id = ${uid} and resolved_at is null order by created_at desc`,
  ]);
  return json({ processing, identify, errors, review, unavailable, projectSuggestions: projectSug, relationSuggestions: relationSug, conflicts });
});

on("PATCH", "relations/:id", async (ctx) => {
  const b = await readJson(ctx.req);
  await sql`update relations set status = ${v.oneOf(b.status, ["confirmada", "rejeitada", "sugerida"]) || "confirmada"} where id = ${Number(ctx.params.id)} and user_id = ${ctx.user.id}`;
  return json({ ok: true });
});

on("POST", "relations", async (ctx) => {
  const b = await readJson(ctx.req);
  const [a, bb] = [v.uuid(b.a), v.uuid(b.b)];
  const own = await sql`select id from items where user_id = ${ctx.user.id} and id in (${a}, ${bb})`;
  if (own.length !== 2) throw new ApiError(404, "Itens não encontrados.");
  await sql`insert into relations (user_id, a, b, type, score, reason, source, status) values (${ctx.user.id}, ${a}, ${bb}, ${v.oneOf(b.type, ["complementa", "alternativa", "alternativa_gratuita", "guia_de", "documentacao_de", "repositorio_de", "semelhante", "duplicata"]) || "complementa"}, 1, 'Relação criada manualmente', 'manual', 'confirmada')
            on conflict (user_id, a, b, type) do update set status = 'confirmada'`;
  return json({ ok: true }, 201);
});

on("POST", "duplicates/merge", async (ctx) => {
  const b = await readJson(ctx.req);
  const keep = await getOwned(ctx.user.id, v.uuid(b.keep));
  const drop = await getOwned(ctx.user.id, v.uuid(b.remove));
  await sql.begin(async (tx) => {
    await tx`insert into item_history (item_id, user_id, reason, snapshot) select id, user_id, 'mesclado_em:' || ${keep.id}, to_jsonb(items) - 'embedding' - 'search_doc' - 'content_text' from items where id = ${drop.id}`;
    const notes = [keep.notes, drop.notes && drop.notes !== keep.notes ? `[Mesclado de #${drop.seq}] ${drop.notes}` : null].filter(Boolean).join("\n\n") || null;
    await tx`update items set tags = ${[...new Set([...(keep.tags || []), ...(drop.tags || [])])]}, categories = ${[...new Set([...(keep.categories || []), ...(drop.categories || [])])]},
              notes = ${notes}, favorite = ${keep.favorite || drop.favorite}, added_at = least(added_at, ${drop.added_at}),
              url = coalesce(url, ${drop.url}), url_normalized = coalesce(url_normalized, ${drop.url ? normalizeUrl(drop.url) : null}), domain = coalesce(domain, ${drop.domain}),
              completeness = case when url is null and ${drop.url}::text is not null then 'completo' else completeness end,
              version = version + 1, updated_at = now() where id = ${keep.id}`;
    await tx`insert into collection_items (collection_id, item_id) select collection_id, ${keep.id} from collection_items where item_id = ${drop.id} on conflict do nothing`;
    await tx`insert into project_items (project_id, item_id, user_id, purpose, status, reason, score) select project_id, ${keep.id}, user_id, purpose, status, reason, score from project_items where item_id = ${drop.id} on conflict do nothing`;
    await tx`update relations set status = 'confirmada' where user_id = ${ctx.user.id} and type = 'duplicata' and ((a = ${keep.id} and b = ${drop.id}) or (a = ${drop.id} and b = ${keep.id}))`;
    await tx`update items set deleted_at = now(), version = version + 1, updated_at = now(), details = details || ${sql.json({ merged_into: keep.id } as never)} where id = ${drop.id}`;
  });
  await writeSearchDoc(keep.id);
  return json({ ok: true, kept: keep.id });
});

on("GET", "graph", async (ctx) => {
  const uid = ctx.user.id;
  const [items, rels, projLinks, projects] = await Promise.all([
    sql`select id, seq, title, url, domain, content_type, categories, favorite from items where user_id = ${uid} and deleted_at is null order by added_at desc limit 1500`,
    sql`select a, b, type, score, status from relations where user_id = ${uid} and status <> 'rejeitada'`,
    sql`select project_id, item_id, status from project_items where user_id = ${uid} and status <> 'rejeitada'`,
    sql`select id, name from projects where user_id = ${uid} and deleted_at is null`,
  ]);
  return json({ items, relations: rels, projectLinks: projLinks, projects });
});

on("GET", "conflicts", async (ctx) => json({ conflicts: await sql`select * from sync_conflicts where user_id = ${ctx.user.id} and resolved_at is null order by created_at desc` }));
on("POST", "conflicts/:id/resolve", async (ctx) => {
  const b = await readJson(ctx.req);
  const [c] = await sql`select * from sync_conflicts where id = ${Number(ctx.params.id)} and user_id = ${ctx.user.id} and resolved_at is null`;
  if (!c) throw new ApiError(404, "Conflito não encontrado.");
  if (b.choice === "local" && c.entity === "item") {
    const local = { ...(c.local as Record<string, unknown>) };
    delete local.base_version;
    validateItemPatch(local);
    await patchItem(ctx.user.id, c.entity_id, local);
  }
  await sql`update sync_conflicts set resolved_at = now() where id = ${c.id}`;
  return json({ ok: true });
});

// ---------------- Sincronização (PWA / offline) ----------------

// Sincronização para baixo, paginada por cursor. Cada entidade (itens, coleções, projetos, prompts) segue a ordem (updated_at, id):
// o id desempata linhas com o mesmo carimbo, então nenhuma linha é pulada nem repetida entre páginas. `has_more` avisa que há mais;
// o cliente repete com `cursor=next` até esgotar e só então avança o `since`. Sem `limit`, o teto antigo (5000) se mantém para clientes antigos.
const SYNC_MAX = 5000;
const TS_RE = /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(\.\d{1,6})?(Z|[+-]\d\d(:?\d\d)?)?$/;
type Cur = [string, string];
function lerCursor(raw: string | null): { i?: Cur; c?: Cur; p?: Cur; r?: Cur } {
  if (!raw) return {};
  try {
    const o = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    const out: Record<string, Cur> = {};
    for (const k of ["i", "c", "p", "r"]) if (o[k]) {
      if (!Array.isArray(o[k]) || !TS_RE.test(String(o[k][0])) || !UUID_RE.test(String(o[k][1]))) throw 0;
      out[k] = [String(o[k][0]), String(o[k][1])];
    }
    return out;
  } catch {
    throw new ApiError(400, "Cursor de sincronização inválido.");
  }
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

on("GET", "sync", async (ctx) => {
  const since = qs(ctx.url, "since") || "1970-01-01T00:00:00Z";
  const now = new Date().toISOString();
  const uid = ctx.user.id;
  const limit = Math.max(1, Math.min(SYNC_MAX, Math.floor(Number(qs(ctx.url, "limit"))) || SYNC_MAX));
  const cur = lerCursor(qs(ctx.url, "cursor"));
  const linksAfter = (qs(ctx.url, "links_after") || "").split("|");
  const la = linksAfter.length === 2 && UUID_RE.test(linksAfter[0]) && UUID_RE.test(linksAfter[1]) ? linksAfter : null;
  // (updated_at, id) > cursor, escrito de forma que o índice (user_id, updated_at) limite a varredura.
  const apos = (col: ReturnType<typeof sql>, idc: ReturnType<typeof sql>, c?: Cur) => (c ? sql`and ${col} >= ${c[0]}::timestamptz and (${col}, ${idc}) > (${c[0]}::timestamptz, ${c[1]}::uuid)` : sql``);
  const semLinks = qs(ctx.url, "links") === "none"; // o cliente já recebeu todos os vínculos nas páginas anteriores
  const [items, collections, links, projects, prompts] = await Promise.all([
    sql`select ${LIST_COLS}, i.updated_at::text as _u from items i where i.user_id = ${uid} and i.updated_at > ${since} ${apos(sql`i.updated_at`, sql`i.id`, cur.i)} order by i.updated_at, i.id limit ${limit + 1}`,
    sql`select c.*, c.updated_at::text as _u from collections c where c.user_id = ${uid} and c.updated_at > ${since} ${apos(sql`c.updated_at`, sql`c.id`, cur.c)} order by c.updated_at, c.id limit ${limit + 1}`,
    semLinks ? Promise.resolve([] as { collection_id: string; item_id: string }[]) : sql`select ci.collection_id, ci.item_id from collection_items ci join collections c on c.id = ci.collection_id where c.user_id = ${uid} and c.deleted_at is null
        ${la ? sql`and (ci.collection_id, ci.item_id) > (${la[0]}::uuid, ${la[1]}::uuid)` : sql``} order by ci.collection_id, ci.item_id limit ${limit * 5 + 1}`,
    sql`select pr.*, pr.updated_at::text as _u from projects pr where pr.user_id = ${uid} and pr.updated_at > ${since} ${apos(sql`pr.updated_at`, sql`pr.id`, cur.p)} order by pr.updated_at, pr.id limit ${limit + 1}`,
    sql`select p.*, p.updated_at::text as _u, (select body from prompt_versions v where v.prompt_id = p.id order by n desc limit 1) as body from prompts p where p.user_id = ${uid} and p.updated_at > ${since} ${apos(sql`p.updated_at`, sql`p.id`, cur.r)} order by p.updated_at, p.id limit ${limit + 1}`,
  ]);
  const next: Record<string, Cur> = { ...(cur as Record<string, Cur>) };
  const corta = (rows: Record<string, unknown>[], key: string, max: number) => {
    const mais = rows.length > max;
    const page = mais ? rows.slice(0, max) : rows;
    const last = page[page.length - 1];
    if (last) next[key] = [String(last._u), String(last.id)];
    for (const r of page) delete r._u;
    return { page, mais };
  };
  const I = corta(items, "i", limit), C = corta(collections, "c", limit), P = corta(projects, "p", limit), R = corta(prompts, "r", limit);
  const linksMais = links.length > limit * 5;
  const linksPage = linksMais ? links.slice(0, limit * 5) : links;
  const lastLink = linksPage[linksPage.length - 1];
  const has_more = I.mais || C.mais || P.mais || R.mais || linksMais;
  // `account` deixa o cliente amarrar a fila local à conta: operação pendente de
  // outra conta nunca é enviada por quem entrar depois no mesmo navegador.
  return json({
    account: uid, now, items: I.page, collections: C.page, collectionItems: linksPage, projects: P.page, prompts: R.page,
    has_more, next: has_more ? Buffer.from(JSON.stringify(next)).toString("base64url") : null,
    links_next: linksMais && lastLink ? `${lastLink.collection_id}|${lastLink.item_id}` : null,
  });
});

// Lote máximo por pedido. O cliente envia em lotes de até MAX_PUSH; o que passar disso NÃO é processado e volta em `remaining`
// (nunca um corte silencioso: o cliente mantém na fila tudo o que não recebeu resultado).
const MAX_PUSH = 500;
on("POST", "sync/push", async (ctx) => {
  const b = await readJson(ctx.req, 5_000_000);
  const all = Array.isArray(b.ops) ? b.ops : [];
  const ops = all.slice(0, MAX_PUSH);
  const results: unknown[] = [];
  // Edições offline do mesmo item feitas a partir da mesma versão-base são sequenciais (mesmo aparelho), não concorrentes:
  // depois de aplicar a primeira, as seguintes partem da versão que ela produziu. Edição de outro aparelho muda a versão e continua sendo conflito.
  const cadeia = new Map<string, { base: number; atual: number }>();
  for (const op of ops) {
    try {
      if (op.op === "create") {
        const text = v.str(op.text, 200000) || "";
        const entries: Entry[] = op.kind === "note" ? [{ kind: "note", title: text.split("\n")[0].slice(0, 120), note: text, client_id: v.str(op.client_id, 80) }] : parseFreeText(text).entries.map((e) => ({ ...e, client_id: entriesClientId(op.client_id, e) }));
        const r = await ingest(ctx, entries, "offline");
        results.push({ qid: op.qid, client_id: op.client_id, ok: true, created: r.created.length, duplicates: r.duplicates.length, blocked: r.blocked?.length ?? 0 });
      } else if (op.op === "patch") {
        const fields = { ...(op.fields || {}) };
        validateItemPatch(fields);
        const id = v.uuid(op.id);
        const c = cadeia.get(id);
        const base = op.base_version != null && c && Number(op.base_version) === c.base ? c.atual : op.base_version;
        const cur = await patchItem(ctx.user.id, id, fields, base);
        if (op.base_version != null) cadeia.set(id, { base: Number(op.base_version), atual: Number(cur.version) });
        results.push({ qid: op.qid, id: op.id, ok: true, version: cur.version });
      } else if (op.op === "delete") {
        await sql`update items set deleted_at = now(), version = version + 1, updated_at = now() where id = ${v.uuid(op.id)} and user_id = ${ctx.user.id} and deleted_at is null`;
        results.push({ qid: op.qid, id: op.id, ok: true });
      } else results.push({ qid: op.qid, ok: false, status: 400, error: "Operação desconhecida." });
    } catch (e) {
      // status: 4xx (exceto 408/429) = falha permanente, a edição precisa de decisão do usuário; sem status ou 5xx/429 = transitória, o cliente tenta de novo.
      const status = e instanceof ApiError ? e.status : 500;
      results.push({ qid: op.qid, id: op.id, client_id: op.client_id, ok: false, status, conflict: status === 409, limit: status === 402, error: e instanceof ApiError ? e.message : "Erro temporário no servidor." });
    }
  }
  return json({ results, remaining: all.length - ops.length });
});

// ---------------- Configurações e IA ----------------

on("GET", "settings", async (ctx) => json({ settings: await getSettings(ctx.user.id), push: { enabled: pushEnabled(), publicKey: process.env.VAPID_PUBLIC_KEY || null }, github: { token: !!process.env.GITHUB_TOKEN } }));
on("PATCH", "settings", async (ctx) => json({ settings: await saveSettings(ctx.user.id, await readJson(ctx.req)) }));

// Cada conta usa a própria chave de IA. Só o administrador pode apontar para servidor local/URL livre;
// as demais contas ficam restritas aos hosts oficiais ou a uma API compatível em https público.
async function providerBaseUrl(user: User, kind: Provider["kind"], baseUrl: string | null): Promise<string | null> {
  if (await isAdmin(user)) return baseUrl;
  if (kind === "ollama") throw new ApiError(403, "Servidor local (Ollama) é exclusivo do administrador. Use um provedor com a sua própria chave de API.");
  if (kind !== "compatible") return null;
  if (!baseUrl) return null;
  try {
    if (assertSafeUrl(baseUrl).protocol !== "https:") throw new Error("https");
  } catch {
    throw new ApiError(400, "URL base inválida: use um endereço https público.");
  }
  return baseUrl;
}
const maskProvider = (p: Provider & { api_key_enc: string | null }) => ({ ...p, api_key_enc: undefined, has_key: !!p.api_key_enc });

on("GET", "ai/providers", async (ctx) =>
  json({ providers: (await sql`select * from ai_providers where user_id = ${ctx.user.id} order by priority, created_at`).map((p) => maskProvider(p as never)), defaults: PROVIDER_DEFAULTS }));
on("POST", "ai/providers", async (ctx) => {
  const b = await readJson(ctx.req);
  const kind = v.oneOf<Provider["kind"]>(b.kind, PROVIDER_DEFAULTS, "Provedor");
  if (!kind) throw new ApiError(400, "Escolha o provedor.");
  const rawBase = v.str(b.base_url, 300);
  if (rawBase && !/^https?:\/\//.test(rawBase)) throw new ApiError(400, "URL base deve começar com http:// ou https://.");
  const baseUrl = await providerBaseUrl(ctx.user, kind, rawBase);
  if (kind === "compatible" && !baseUrl) throw new ApiError(400, "Informe a URL base da API compatível.");
  const key = v.str(b.api_key, 500, "Chave");
  if (PROVIDER_DEFAULTS[kind].needsKey && !key) throw new ApiError(400, "Informe a chave de API.");
  const [p] = await sql`insert into ai_providers (user_id, kind, label, base_url, model, embed_model, api_key_enc, priority)
    values (${ctx.user.id}, ${kind}, ${v.str(b.label, 60)}, ${baseUrl}, ${v.str(b.model, 120) || PROVIDER_DEFAULTS[kind].model || null}, ${v.str(b.embed_model, 120)}, ${key ? encrypt(key) : null}, ${Number(b.priority) || 0}) returning *`;
  return json({ provider: maskProvider(p as never) }, 201);
});
on("PATCH", "ai/providers/:id", async (ctx) => {
  const b = await readJson(ctx.req);
  const set: Record<string, unknown> = {};
  for (const k of ["label", "model", "embed_model"]) if (k in b) set[k] = v.str(b[k], 300);
  if ("base_url" in b) {
    const [cur] = await sql`select kind from ai_providers where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id}`;
    if (!cur) throw new ApiError(404, "Provedor não encontrado.");
    const raw = v.str(b.base_url, 300);
    if (raw && !/^https?:\/\//.test(raw)) throw new ApiError(400, "URL base deve começar com http:// ou https://.");
    set.base_url = await providerBaseUrl(ctx.user, cur.kind as Provider["kind"], raw);
  }
  if ("enabled" in b) set.enabled = !!b.enabled;
  if ("priority" in b) set.priority = Number(b.priority) || 0;
  if (b.api_key) set.api_key_enc = encrypt(v.req(b.api_key, 500, "Chave"));
  const [p] = await sql`update ai_providers set ${sql(set as never)} where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id} returning *`;
  if (!p) throw new ApiError(404, "Provedor não encontrado.");
  return json({ provider: maskProvider(p as never) });
});
on("DELETE", "ai/providers/:id", async (ctx) => {
  await sql`delete from ai_providers where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id}`;
  return json({ ok: true });
});
on("GET", "ai/providers/:id/models", async (ctx) => {
  const [p] = await sql`select * from ai_providers where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id}`;
  if (!p) throw new ApiError(404, "Provedor não encontrado.");
  try {
    return json({ models: (await listModels(p as unknown as Provider)).sort() });
  } catch (e) {
    throw new ApiError(502, `Não foi possível listar modelos: ${(e as Error).message.slice(0, 200)}`);
  }
});
on("POST", "ai/providers/:id/test", async (ctx) => {
  const [p] = await sql`select * from ai_providers where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id}`;
  if (!p) throw new ApiError(404, "Provedor não encontrado.");
  const t0 = Date.now();
  try {
    const r = await chat(ctx.user.id, "teste", "Responda apenas: ok", `Teste de conexão ${Date.now()}`, { provider: p as unknown as Provider, maxTokens: 10 });
    return json({ ok: true, reply: r.text.slice(0, 50), ms: Date.now() - t0 });
  } catch (e) {
    return json({ ok: false, error: (e as Error).message.slice(0, 300) });
  }
});
on("GET", "ai/usage", async (ctx) => {
  const [m] = await sql`select count(*) filter (where not cached)::int as calls, count(*) filter (where cached)::int as cached, coalesce(sum(input_tokens),0)::int as input_tokens,
      coalesce(sum(output_tokens),0)::int as output_tokens, coalesce(sum(est_cost_usd),0)::float as cost
    from ai_usage where user_id = ${ctx.user.id} and created_at > date_trunc('month', now())`;
  const [d] = await sql`select count(*)::int as calls from ai_usage where user_id = ${ctx.user.id} and created_at > now() - interval '1 day' and not cached`;
  return json({ month: m, today: d, providers: (await aiProviders(ctx.user.id)).length });
});

// ---------------- Exportação, backup e push ----------------

on("GET", "export", async (ctx) => {
  const format = qs(ctx.url, "format") || "json";
  const { body, type, ext } = await buildExport(ctx.user.id, format);
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(body, { headers: { "content-type": type, "content-disposition": `attachment; filename="linkbase-${stamp}.${ext}"`, "cache-control": "no-store" } });
});
on("POST", "backup/restore", async (ctx) => {
  const b = await readJson(ctx.req, 60_000_000);
  const r = await restoreBackup(ctx.user.id, (b.data ?? b) as never, b.mode === "replace" ? "replace" : "merge");
  for (const id of r.itemIds) await writeSearchDoc(id);
  return json(r);
});

on("POST", "push/subscribe", async (ctx) => {
  if (!pushEnabled()) throw new ApiError(400, "Notificações push não configuradas no servidor (VAPID).");
  const b = await readJson(ctx.req);
  const endpoint = v.req(b.endpoint, 1000, "endpoint");
  if (!isPushEndpoint(endpoint)) throw new ApiError(400, "Endpoint inválido.");
  await sql`insert into push_subscriptions (user_id, endpoint, keys) values (${ctx.user.id}, ${endpoint}, ${sql.json(b.keys || {})})
            on conflict (endpoint) do update set user_id = excluded.user_id, keys = excluded.keys`;
  return json({ ok: true });
});
on("POST", "push/unsubscribe", async (ctx) => {
  const b = await readJson(ctx.req);
  await sql`delete from push_subscriptions where user_id = ${ctx.user.id} and endpoint = ${String(b.endpoint || "")}`;
  return json({ ok: true });
});
on("POST", "push/test", async (ctx) => json({ sent: await notifyUser(ctx.user.id, { title: "LinkBase", body: "Notificações ativadas neste dispositivo.", url: "/" }) }));

// Agendador externo (Vercel Cron, cron do servidor): processa a fila e agenda verificações.
on("POST", "cron", async (ctx) => {
  const secret = process.env.CRON_SECRET;
  const given = ctx.req.headers.get("authorization")?.replace(/^Bearer /, "") || qs(ctx.url, "secret");
  if (!secret || given !== secret) throw new ApiError(401, "Não autorizado.");
  await sql`delete from users where email_verified_at is null and created_at < now() - interval '7 days'`; // cadastros nunca confirmados
  await sql`delete from rate_limits where window_start < now() - interval '1 day'`; // nenhuma janela de limite passa de 1 h
  await sql`delete from sessions where expires_at < now()`;
  await sql`update waitlist set whatsapp = null, whatsapp_consent_at = null where whatsapp is not null and exists (select 1 from users u where u.email = waitlist.email)`; // o número só serve para o convite: sai quando a conta existe
  await sendInviteReminders(ctx.url.origin).catch((e) => console.error("[convite] lembretes", e)); // convites da lista de espera ainda não usados: dia 3 e dia 6
  await officeCron().catch((e) => console.error("[office] ciclo do agendador", e)); // batimento, coleta e cobrança do Office; falha aqui não interrompe o agendador
  await scheduleChecks();
  return json(await processQueue({ budgetMs: 30000, maxJobs: 20 }));
}, { public: true });
routes.push({ ...routes[routes.length - 1], method: "GET" });

// ---------------- Extensão do navegador ----------------

const tokenView = (t: Record<string, unknown>) => ({ id: t.id, name: t.name, scopes: parseScopes(t.scope as string), created_at: t.created_at, last_used_at: t.last_used_at ?? null });
const ANALISE_MSG = UPGRADE_MSG.api_token;
const API_MSG = "As permissões de API (leitura, busca, escrita e exportação) são do plano Pro. Tokens de captura continuam livres no Grátis.";
const paidMsg = (scopes: readonly string[]) => (scopes.includes("analise") ? ANALISE_MSG : API_MSG);
const scopesFrom = (x: unknown): TokenScope[] => {
  if (x === undefined) return ["captura"];
  if (!Array.isArray(x) || !x.length || x.some((k) => !(TOKEN_SCOPES as readonly string[]).includes(k as string))) throw new ApiError(400, `scopes: lista com ${TOKEN_SCOPES.join(" e/ou ")}.`);
  const list = [...new Set(x as TokenScope[])];
  // Com a API v1 desligada no servidor, só as permissões que já existiam podem ser concedidas.
  if (list.some((k) => k !== "captura" && k !== "analise") && !isEnabled(REST_V1_ID)) throw new ApiError(400, "A API v1 está desativada neste servidor.");
  return list;
};
on("GET", "ext/tokens", async (ctx) =>
  json({ tokens: (await sql`select id, name, scope, created_at, last_used_at from api_tokens where user_id = ${ctx.user.id} and revoked_at is null order by created_at desc`).map(tokenView) }));
on("POST", "ext/tokens", async (ctx) => {
  await rateLimit("exttoken:" + ctx.user.id, 10, 3600);
  const b = await readJson(ctx.req);
  const scopes = scopesFrom(b.scopes);
  if (needsPaidApi(scopes)) await assertFeature(ctx.user.id, "api_token", paidMsg(scopes));
  const t = await createApiToken(ctx.user.id, v.str(b.name, 120) || "Navegador", scopes);
  return json(t, 201);
});
// Libera ou retira permissões de um token existente (só pela sessão do dono: o próprio token não se promove).
on("PATCH", "ext/tokens/:id", async (ctx) => {
  const b = await readJson(ctx.req);
  const scopes = scopesFrom(b.scopes);
  if (needsPaidApi(scopes)) await assertFeature(ctx.user.id, "api_token", paidMsg(scopes));
  const [t] = await sql`update api_tokens set scope = ${scopes.join(",")} where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id} and revoked_at is null returning id, name, scope, created_at, last_used_at`;
  if (!t) throw new ApiError(404, "Token não encontrado.");
  return json({ token: tokenView(t) });
});
on("DELETE", "ext/tokens/:id", async (ctx) => {
  await sql`update api_tokens set revoked_at = now() where id = ${v.uuid(ctx.params.id)} and user_id = ${ctx.user.id} and revoked_at is null`;
  return json({ ok: true });
});
on("GET", "ext/me", async (ctx) => {
  const [ent, use] = await Promise.all([entitlementsOf(ctx.user.id), usageOf(ctx.user.id)]);
  return json({ user: { email: ctx.user.email, name: ctx.user.name }, items: use.items, scopes: ctx.user.scopes ?? null, plan: ent.plan, entitlements: ent });
}, { token: true, scope: "any" });
on("GET", "capture/lookup", async (ctx) => {
  const [r, ent] = await Promise.all([lookup(ctx.user.id, v.req(qs(ctx.url, "url"), 2000, "URL")), entitlementsOf(ctx.user.id)]);
  const left = await richLeft(ctx.user.id, ent);
  return json({ ...r, plan: ent.plan, rich_capture: left === null || left > 0, rich_left: left });
}, { token: true });
on("POST", "capture", async (ctx) => {
  await rateLimit("capture:" + ctx.user.id, 120, 3600);
  return json(await capture(ctx.user.id, await readJson(ctx.req, 4_500_000)), 201);
}, { token: true });
on("POST", "capture/batch", async (ctx) => {
  await rateLimit("ingest:" + ctx.user.id, 60, 60);
  const b = await readJson(ctx.req);
  const tabs = Array.isArray(b.tabs) ? (b.tabs as Record<string, unknown>[]).slice(0, 100) : [];
  const entries: Entry[] = tabs.map((t) => ({ url: v.req(t.url, 4000, "URL"), title: v.str(t.title, 300) })).filter((e) => /^https?:\/\//i.test(e.url!));
  if (!entries.length) throw new ApiError(400, "Nenhuma aba com endereço válido.");
  if (entries.length > 1) await assertFeature(ctx.user.id, "multi_tab", UPGRADE_MSG.multi_tab);
  return json(await ingest(ctx, entries, "extensao"), 201);
}, { token: true });
on("POST", "capture/undo", async (ctx) => json(await undoCapture(ctx.user.id, v.uuid((await readJson(ctx.req)).id))), { token: true });

// ---------------- Captura por compartilhamento ----------------

// Rota fina: a regra toda está em `receiveShare` (src/server/share.ts), que também serve
// o endpoint do service worker. A identidade vem de `ctx.user`, resolvido pela sessão
// validada ou pelo token de captura — nunca de um campo do corpo.
on("POST", "capture/share", async (ctx) => {
  await rateLimit("share:" + ctx.user.id, 60, 300);
  const b = await readJson(ctx.req, 200_000);
  const recebido = typeof b.received_at === "string" ? new Date(b.received_at) : null;
  const out = await receiveShare(
    ctx.user.id,
    {
      url: b.url,
      text: b.text,
      title: b.title,
      note: b.note,
      collectionId: b.collection_id ? v.uuid(b.collection_id) : null,
      channel: SHARE_CHANNELS.includes(b.channel as ShareChannel) ? (b.channel as ShareChannel) : "compartilhar",
      idempotencyKey: ctx.req.headers.get("idempotency-key") || v.str(b.client_id, 80),
      receivedAt: recebido && !Number.isNaN(+recebido) ? recebido : null,
    },
    async (completos: string[], incompletos: string[]) => {
      if (completos.length) await enqueue(ctx.user.id, completos);
      for (const id of incompletos) await writeSearchDoc(id);
      ctx.defer(() => processQueue({ userId: ctx.user.id, budgetMs: 25_000, maxJobs: 12 }));
    },
  );
  if (b.collection_id && out.item && !out.item.duplicate) await addToCollection(ctx.user.id, v.uuid(b.collection_id), [out.item.id]);
  return json(out, out.saved ? 201 : 200);
}, { token: true });

// ---------------- Análise e imagens do assistente (permissão "analise") ----------------

const A = { token: true, scope: "analise" } as const;
const isDataUrl = /^data:image\/(png|jpeg|jpg);base64,/i;

// Cria o registro já com a análise; se a URL já existir, devolve o ID existente sem criar outro.
on("POST", "analysis/items", async (ctx) => {
  await rateLimit("analysis:" + ctx.user.id, 300, 3600);
  const r = await createWithAnalysis(ctx.user.id, await readJson(ctx.req, 200_000));
  return json(r.body, r.status);
}, A);

// Enriquece um registro existente pelo ID (mescla: o que não for enviado não muda).
on("PATCH", "items/:id/analysis", async (ctx) => {
  await rateLimit("analysis:" + ctx.user.id, 300, 3600);
  const b = await readJson(ctx.req, 200_000);
  const url = b.url === undefined || b.url === null ? null : String(b.url);
  return json(await applyAnalysis(ctx.user.id, v.uuid(ctx.params.id), parseAnalysis(b.analysis), parseSubmitted(b.submitted), url));
}, A);

on("GET", "items/:id/analysis", async (ctx) => json(await readAnalysis(ctx.user.id, v.uuid(ctx.params.id))), A);

on("GET", "items/:id/images", async (ctx) => {
  const id = v.uuid(ctx.params.id);
  await readAnalysis(ctx.user.id, id);
  return json({ images: await listImages(ctx.user.id, id), limits: { max_images: ANALYSIS_LIMITS.images, max_bytes: ANALYSIS_LIMITS.imageBytes, formats: ["image/png", "image/jpeg"] } });
}, A);

// Envio: multipart (campo "file") ou JSON {content_base64}. PNG/JPEG, até 3 MB, 12 por registro; o mesmo conteúdo não duplica.
on("POST", "items/:id/images", async (ctx) => {
  await rateLimit("images:" + ctx.user.id, 200, 3600);
  const id = v.uuid(ctx.params.id);
  const type = (ctx.req.headers.get("content-type") || "").toLowerCase();
  const declared = Number(ctx.req.headers.get("content-length") || 0);
  let buf: Buffer, meta;
  if (type.startsWith("multipart/form-data")) {
    if (declared > ANALYSIS_LIMITS.imageBytes + 200_000) throw new ApiError(413, `Imagem acima de ${ANALYSIS_LIMITS.imageBytes / 1_000_000} MB.`);
    const fd = await ctx.req.formData();
    const f = fd.get("file");
    if (!(f instanceof File)) throw new ApiError(400, 'Envie o arquivo no campo "file".');
    if (f.size > ANALYSIS_LIMITS.imageBytes) throw new ApiError(413, `Imagem acima de ${ANALYSIS_LIMITS.imageBytes / 1_000_000} MB.`);
    buf = Buffer.from(await f.arrayBuffer());
    const field = (k: string) => (typeof fd.get(k) === "string" ? (fd.get(k) as string) : undefined);
    meta = parseImageMeta({ caption: field("caption"), position: field("position"), kind: field("kind"), source_url: field("source_url"), filename: f.name });
  } else if (type.startsWith("application/json")) {
    const b = await readJson(ctx.req, ANALYSIS_LIMITS.imageJsonBody);
    let raw = typeof b.content_base64 === "string" ? b.content_base64.trim() : "";
    raw = raw.replace(isDataUrl, "");
    if (!raw || !/^[A-Za-z0-9+/=\r\n_-]+$/.test(raw)) throw new ApiError(400, "content_base64: conteúdo em base64 esperado.");
    buf = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64");
    meta = parseImageMeta(b);
  } else throw new ApiError(415, "Use multipart/form-data (campo file) ou application/json com content_base64.");
  const r = await addImage(ctx.user.id, id, buf, meta);
  return json(r, r.duplicate ? 200 : 201);
}, A);

on("GET", "items/:id/images/:imageId", async (ctx) => {
  const img = await readImage(ctx.user.id, v.uuid(ctx.params.id), v.uuid(ctx.params.imageId, "imageId"));
  return new Response(new Uint8Array(img.data), { headers: { "content-type": img.mime, "content-disposition": "inline", "x-content-type-options": "nosniff", "cache-control": "private, no-store" } });
}, A);

on("PATCH", "items/:id/images/:imageId", async (ctx) => {
  const b = await readJson(ctx.req);
  return json(await updateImage(ctx.user.id, v.uuid(ctx.params.id), v.uuid(ctx.params.imageId, "imageId"), parseImageMeta(b)));
}, A);

// Sem token: a exclusão é só da sua sessão.
on("DELETE", "items/:id/images/:imageId", async (ctx) => {
  await removeImage(ctx.user.id, v.uuid(ctx.params.id), v.uuid(ctx.params.imageId, "imageId"));
  return json({ ok: true });
});

// ---------------- Office (módulo administrativo; rotas em office.ts) ----------------

registerOffice(on);

// ---------------- LinkBase Connect (API v1; desligada por padrão, ver LB_CONNECT_ENABLED) ----------------

registerConnect(on);

// ---------------- Dispatcher ----------------

function cookie(req: Request, name: string) {
  const m = (req.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : undefined;
}
function ip(req: Request) {
  return clientIp(req.headers);
}
function isSecure(ctx: Ctx) {
  return ctx.url.protocol === "https:" || ctx.req.headers.get("x-forwarded-proto") === "https";
}

export async function dispatch(req: Request, path: string[], defer: (fn: () => Promise<unknown>) => void): Promise<Response> {
  let expired = false; // sessão por cookie ausente ou vencida (não confundir com outros 401, como senha incorreta)
  // LinkBase Connect (/api/v1): corpo de erro padronizado, x-request-id e uma linha de log por chamada (sem token, sem conteúdo).
  const isV1 = path[0] === "v1";
  const rid = isV1 ? randomUUID() : "";
  const t0 = Date.now();
  let matched = "";
  let who = "";
  const finish = (res: Response) => {
    if (!isV1) return res;
    try {
      res.headers.set("x-request-id", rid);
      res.headers.set("x-linkbase-api-version", "1");
    } catch {
      /* resposta com cabeçalhos imutáveis: segue sem eles */
    }
    console.log(JSON.stringify({ at: "connect", rid, method: req.method, route: matched || "(sem rota)", status: res.status, ms: Date.now() - t0, user: who || null, auth: /^Bearer /i.test(req.headers.get("authorization") || "") ? "token" : "sessao" }));
    return res;
  };
  try {
    await ensureMigrated();
    const url = new URL(req.url);
    const bearer = req.headers.get("authorization")?.match(/^Bearer (lbx_[A-Za-z0-9_-]+)$/)?.[1];
    // O token só vale no cabeçalho Authorization: na URL ele vazaria em históricos e logs de proxy.
    for (const [k, val] of url.searchParams) if (/^lbx_/.test(val) || /^(token|access_token|api_key|apikey|authorization)$/i.test(k)) throw new ApiError(400, "Nunca envie o token na URL. Use o cabeçalho Authorization: Bearer.");
    // Token da extensão não é enviado automaticamente pelo navegador, então dispensa a checagem de origem.
    if (!bearer && !["GET", "HEAD"].includes(req.method)) {
      const origin = req.headers.get("origin");
      const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
      if (origin && host && new URL(origin).host !== host) throw new ApiError(403, "Origem não permitida.");
    }
    for (const r of routes) {
      if (r.method !== req.method || r.parts.length !== path.length) continue;
      const params: Record<string, string> = {};
      if (!r.parts.every((p, i) => (p.startsWith(":") ? ((params[p.slice(1)] = decodeURIComponent(path[i])), true) : p === path[i]))) continue;
      matched = r.parts.join("/");
      if (bearer && !r.token && !r.public) throw new ApiError(403, "Este token só pode salvar e consultar páginas.");
      const user = bearer ? await userFromApiToken(bearer) : await userFromToken(cookie(req, SESSION_COOKIE));
      if (!r.public && !user) expired = !bearer;
      if (!r.public && !user) throw new ApiError(401, bearer ? "Extensão desconectada. Conecte de novo em Configurações." : "Sessão expirada. Entre novamente.");
      if (user) who = sha(user.id).slice(0, 8);
      const need = r.scope || "captura";
      if (bearer && user && need !== "any" && !hasScope(user.scopes, need)) throw new ApiError(403, `Este token não tem a permissão "${need}". Libere em Configurações → Integrações.`, { required_scope: need, scopes: user.scopes });
      // Qualquer permissão de API (todas menos a captura) segue o plano atual do dono, a cada chamada.
      if (bearer && user && need !== "any" && need !== "captura") await assertFeature(user.id, "api_token", need === "analise" ? ANALISE_MSG : API_MSG);
      return finish(await r.handler({ req, url, params, user: user as User, defer }));
    }
    throw new ApiError(404, "Rota não encontrada.");
  } catch (e) {
    const fail = (status: number, message: string, data?: unknown, headers?: Record<string, string>) => json(isV1 ? errorBody(status, message, data, rid) : { error: message, data }, status, headers);
    // Sessão vencida: apaga o cookie, para o visitante voltar a ver a página de apresentação.
    if (e instanceof ApiError && expired && cookie(req, SESSION_COOKIE)) return finish(fail(401, e.message, e.data, { "set-cookie": clearCookie }));
    if (e instanceof ApiError) return finish(fail(e.status, e.message, e.data));
    console.error("[api]", isV1 ? rid : "", e);
    return finish(fail(500, "Erro interno. Tente novamente."));
  }
}
