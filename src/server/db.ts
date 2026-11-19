import postgres from "postgres";
import { MIGRATIONS } from "./migrations.gen";

declare global {
  // eslint-disable-next-line no-var
  var __lbSql: postgres.Sql | undefined;
  // eslint-disable-next-line no-var
  var __lbMigrated: Promise<void> | undefined;
}

function create() {
  const raw = process.env.DATABASE_URL;
  // postgres.js só conecta na 1ª consulta; sem URL (ex.: build) cria cliente inerte que falha ao consultar.
  if (!raw) {
    if (process.env.NEXT_PHASE !== "phase-production-build") console.error("[db] DATABASE_URL não configurado");
    return postgres("postgres://unconfigured@127.0.0.1:1/unconfigured", { max: 1, connect_timeout: 2 });
  }
  // postgres.js repassa parâmetros desconhecidos ao servidor; channel_binding (Neon) não é aceito assim
  const url = raw.replace(/([?&])channel_binding=[^&]*&?/, "$1").replace(/[?&]$/, "");
  const local = /@(localhost|127\.0\.0\.1|postgres|db)(:|\/)/.test(url);
  const serverless = !!process.env.VERCEL || !!process.env.NETLIFY || process.env.INPROCESS_WORKER === "false";
  return postgres(url, {
    max: Number(process.env.DB_POOL_MAX || (serverless ? 3 : 8)),
    idle_timeout: serverless ? 10 : 20,
    connect_timeout: 15,
    ssl: local || /sslmode=disable/.test(url) ? false : "require",
    prepare: !/pooler\.supabase|:6543|-pooler\./.test(url), // PgBouncer (modo transação) não aceita prepared statements
    onnotice: () => {},
    transform: { undefined: null },
  });
}

export const sql: postgres.Sql = globalThis.__lbSql ?? (globalThis.__lbSql = create());

// Migrações automáticas (desligue com AUTO_MIGRATE=false e use `npm run migrate`).
export function ensureMigrated(): Promise<void> {
  if (process.env.AUTO_MIGRATE === "false") return Promise.resolve();
  return (globalThis.__lbMigrated ??= (async () => {
    await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
    const done = new Set((await sql`select name from schema_migrations`).map((r) => r.name as string));
    for (const { name: f, sql: body } of MIGRATIONS) {
      if (done.has(f)) continue;
      await sql.begin(async (tx) => {
        // serializa instâncias concorrentes (várias funções serverless iniciando juntas)
        await tx`select pg_advisory_xact_lock(727274)`;
        const [again] = await tx`select 1 from schema_migrations where name = ${f}`;
        if (again) return;
        await tx.unsafe(body);
        await tx`insert into schema_migrations (name) values (${f}) on conflict do nothing`;
      });
    }
  })().catch((e) => {
    globalThis.__lbMigrated = undefined;
    throw e;
  }));
}
