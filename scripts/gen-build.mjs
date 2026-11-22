// Registra de qual commit e quando o servidor foi construído (o Office mostra a versão em produção sem depender de token externo).
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
let commit = process.env.COMMIT_REF || process.env.VERCEL_GIT_COMMIT_SHA || "";
if (!commit) try { commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch {}
const info = { commit: /^[0-9a-f]{7,40}$/.test(commit) ? commit : null, builtAt: new Date().toISOString(), context: process.env.CONTEXT || process.env.VERCEL_ENV || null };
writeFileSync("src/server/build.gen.ts", `// Gerado por scripts/gen-build.mjs — não editar.\nexport const BUILD: { commit: string | null; builtAt: string; context: string | null } = ${JSON.stringify(info)};\n`);
console.log("build", info.commit?.slice(0, 7) ?? "sem commit", info.context ?? "");
