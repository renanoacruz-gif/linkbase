// Embute db/migrations/*.sql no bundle do servidor (independe de rastreamento de arquivos do host).
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
const dir = "db/migrations";
const list = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().map((name) => ({ name, sql: readFileSync(`${dir}/${name}`, "utf8") }));
writeFileSync("src/server/migrations.gen.ts", `// Gerado por scripts/gen-migrations.mjs — não editar.\nexport const MIGRATIONS: { name: string; sql: string }[] = ${JSON.stringify(list)};\n`);
console.log("migrations", list.length);
