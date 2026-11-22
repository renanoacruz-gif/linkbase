// Aplica as migrações SQL em ordem. Uso: DATABASE_URL=... node scripts/migrate.mjs
import postgres from "postgres";
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL não definido"); process.exit(1); }
const sql = postgres(url, { max: 1, onnotice: () => {} });
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "db");
await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
const done = new Set((await sql`select name from schema_migrations`).map((r) => r.name));
// db/migrations (app) e db/office (módulo administrativo), nessa ordem
for (const [dir, f] of ["migrations", "office"].flatMap((d) => readdirSync(join(root, d)).filter((f) => f.endsWith(".sql")).sort().map((f) => [join(root, d), f]))) {
  if (done.has(f)) continue;
  await sql.begin(async (tx) => {
    await tx.unsafe(readFileSync(join(dir, f), "utf8"));
    await tx`insert into schema_migrations (name) values (${f})`;
  });
  console.log("aplicada:", f);
}
await sql.end();
console.log("migrações em dia");
