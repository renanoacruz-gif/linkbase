// LinkBase Office — trilha de auditoria: só inserção, com hash encadeado (cada linha assina a anterior).
import { createHash } from "node:crypto";
import type postgres from "postgres";
import { sql } from "./db";

export type Q = postgres.TransactionSql;

export type AuditIn = { actorKind?: "ceo" | "agente" | "sistema"; actor: string; action: string; tool?: string | null; taskId?: string | null; target?: string | null; result?: "ok" | "negado" | "erro"; evidence?: string | null; detail?: Record<string, unknown> };
type AuditRow = { at: string; actor_kind: string; actor: string; action: string; tool: string | null; task_id: string | null; target: string | null; result: string; evidence: string | null; detail: unknown };

// JSON com chaves ordenadas: o jsonb do Postgres não preserva a ordem, e o hash precisa ser recalculável.
const stable = (x: unknown): string =>
  x === null || typeof x !== "object" ? JSON.stringify(x ?? null)
  : Array.isArray(x) ? `[${x.map(stable).join(",")}]`
  : `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${stable((x as Record<string, unknown>)[k])}`).join(",")}}`;

const auditHash = (prev: string | null, r: AuditRow) =>
  createHash("sha256").update(stable([prev, r.at, r.actor_kind, r.actor, r.action, r.tool, r.task_id, r.target, r.result, r.evidence, r.detail])).digest("hex");

export async function auditTx(tx: Q, a: AuditIn) {
  await tx`select pg_advisory_xact_lock(727275)`; // uma inserção por vez: cada linha assina a anterior
  const [last] = await tx`select hash from office.audit_log order by id desc limit 1`;
  const row: AuditRow = {
    at: new Date().toISOString(), actor_kind: a.actorKind || "ceo", actor: a.actor, action: a.action, tool: a.tool ?? null, task_id: a.taskId ?? null,
    target: a.target ?? null, result: a.result || "ok", evidence: a.evidence ?? null, detail: JSON.parse(JSON.stringify(a.detail || {})),
  };
  await tx`insert into office.audit_log (at, actor_kind, actor, action, tool, task_id, target, result, evidence, detail, prev_hash, hash)
           values (${row.at}, ${row.actor_kind}, ${row.actor}, ${row.action}, ${row.tool}, ${row.task_id}, ${row.target}, ${row.result}, ${row.evidence}, ${tx.json(row.detail as never)}, ${last?.hash ?? null}, ${auditHash(last?.hash ?? null, row)})`;
}
export const audit = (a: AuditIn) => sql.begin((tx) => auditTx(tx, a));

export async function verifyChain() {
  let prev: string | null = null, checked = 0, after = 0;
  for (;;) {
    const rows = await sql`select id, at, actor_kind, actor, action, tool, task_id, target, result, evidence, detail, prev_hash, hash from office.audit_log where id > ${after} order by id limit 1000`;
    if (!rows.length) return { ok: true, checked, broken_at: null };
    for (const r of rows) {
      const row: AuditRow = { at: new Date(r.at).toISOString(), actor_kind: r.actor_kind, actor: r.actor, action: r.action, tool: r.tool, task_id: r.task_id, target: r.target, result: r.result, evidence: r.evidence, detail: r.detail };
      if (r.prev_hash !== prev || r.hash !== auditHash(prev, row)) return { ok: false, checked, broken_at: Number(r.id) };
      prev = r.hash;
      after = Number(r.id);
      checked++;
    }
  }
}

