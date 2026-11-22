// Embute db/migrations/*.sql no bundle do servidor (independe de rastreamento de arquivos do host).
// As migrações do Office (db/office) vão em lista separada: são aplicadas só pelo próprio Office, e uma falha nelas não afeta o app.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
const load = (dir) => readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().map((name) => ({ name, sql: readFileSync(`${dir}/${name}`, "utf8") }));
const list = load("db/migrations"), office = load("db/office");
writeFileSync("src/server/migrations.gen.ts", `// Gerado por scripts/gen-migrations.mjs — não editar.\nexport const MIGRATIONS: { name: string; sql: string }[] = ${JSON.stringify(list)};\nexport const OFFICE_MIGRATIONS: { name: string; sql: string }[] = ${JSON.stringify(office)};\n`);
console.log("migrations", list.length, "office", office.length);
