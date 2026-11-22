// Migrações do Office (db/office), separadas das do app de propósito: são aplicadas só quando o criador abre o Office
// ou quando o agendador roda o ciclo, e uma falha aqui deixa o Office indisponível sem afetar o LinkBase.
import { sql } from "./db";
import { OFFICE_MIGRATIONS } from "./migrations.gen";

declare global {
  // eslint-disable-next-line no-var
  var __lbOfficeMigrated: Promise<void> | undefined;
}

export function ensureOfficeMigrated(): Promise<void> {
  if (process.env.AUTO_MIGRATE === "false") return Promise.resolve();
  return (globalThis.__lbOfficeMigrated ??= (async () => {
    const done = new Set((await sql`select name from schema_migrations`).map((r) => r.name as string));
    for (const { name, sql: body } of OFFICE_MIGRATIONS) {
      if (done.has(name)) continue;
      await sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(727277)`;
        const [again] = await tx`select 1 from schema_migrations where name = ${name}`;
        if (again) return;
        await tx.unsafe(body);
        await tx`insert into schema_migrations (name) values (${name}) on conflict do nothing`;
      });
    }
  })().catch((e) => {
    globalThis.__lbOfficeMigrated = undefined;
    throw e;
  }));
}
